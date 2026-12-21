package core

import (
	"cmp"
	"slices"
	"strings"
	"unicode"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/rpath"
)

// mirror is what the adapter knows of a machine: its live terminals by address and the `remuda` document.
type mirror struct {
	terminals map[string]*Terminal
	doc       Document
	version   string
	// gone are the terminals the core said went since the mirror was filled, so a reply to their start that comes
	// after the news puts none of them back.
	gone map[string]bool
}

// placedTab and placedSpace are a tab and a workspace as the snapshot shows them, their terminals found.
type placedTab struct {
	id, label string
	terminals []*Terminal
}

type placedSpace struct {
	id, label, folder, active string
	worktree                  *coreapi.WorktreeInfo
	tabs                      []placedTab
}

// snapshot lays the mirror out as herdr's model. The document's workspaces and tabs come first in its order, each
// tab's terminals from its tree, then the ones labelled for it; a terminal labelled for a tab or workspace the
// document lacks gets one of its own, an unlabelled terminal a workspace of its own; a tab with no live terminal and
// a workspace with no tab are left out.
func (m *mirror) snapshot(sessionOf SessionLookup) *coreapi.Snapshot {
	live := m.ordered()
	placed := make(map[string]bool, len(live))
	claim := func(t *Terminal) bool {
		if t == nil || placed[t.Address] {
			return false
		}
		placed[t.Address] = true
		return true
	}
	var spaces []placedSpace
	for _, ws := range m.doc.Workspaces {
		space := placedSpace{id: ws.ID, label: ws.Label, folder: ws.Folder, active: ws.ActiveTab, worktree: ws.Worktree}
		for _, tab := range ws.Tabs {
			shown := placedTab{id: tab.ID, label: tab.Label}
			for _, leaf := range tab.Layout.Panes() {
				if t := m.terminals[leaf.PaneID]; claim(t) {
					shown.terminals = append(shown.terminals, t)
				}
			}
			for _, t := range live {
				if t.Labels[LabelTab] == tab.ID && t.Labels[LabelSpace] == ws.ID && claim(t) {
					shown.terminals = append(shown.terminals, t)
				}
			}
			space.tabs = append(space.tabs, shown)
		}
		for _, t := range live {
			if t.Labels[LabelSpace] == ws.ID && claim(t) {
				space.tabs = addToTab(space.tabs, t.Labels[LabelTab], ws.ID, t)
			}
		}
		spaces = append(spaces, space)
	}
	for _, t := range live {
		if !claim(t) {
			continue
		}
		id := t.Labels[LabelSpace]
		if id == "" {
			id = "core-" + t.Address
		}
		i := slices.IndexFunc(spaces, func(s placedSpace) bool { return s.id == id })
		if i < 0 {
			spaces = append(spaces, placedSpace{id: id, label: folderName(t)})
			i = len(spaces) - 1
		}
		spaces[i].tabs = addToTab(spaces[i].tabs, t.Labels[LabelTab], id, t)
	}

	snap := &coreapi.Snapshot{Version: "remuda-core " + m.version}
	for _, space := range spaces {
		var tabs []coreapi.TabInfo
		for _, tab := range space.tabs {
			if len(tab.terminals) == 0 {
				continue
			}
			info := coreapi.TabInfo{TabID: tab.id, WorkspaceID: space.id, Number: len(tabs) + 1, Label: tab.label}
			layout := coreapi.Layout{}
			for _, t := range tab.terminals {
				pane := paneOf(t, tab.id, space.id, sessionOf)
				info.AgentStatus = graver(info.AgentStatus, pane.AgentStatus)
				snap.Panes = append(snap.Panes, pane)
				layout.Panes = append(layout.Panes, coreapi.LayoutPane{PaneID: t.Address, Rect: coreapi.Rect{Width: int(t.Cols), Height: int(t.Rows)}})
			}
			tabs = append(tabs, info)
			snap.Layouts = append(snap.Layouts, layout)
		}
		if len(tabs) == 0 {
			continue
		}
		ws := coreapi.WorkspaceInfo{WorkspaceID: space.id, Label: space.label, Folder: space.folder, ActiveTabID: tabs[0].TabID, Worktree: space.worktree}
		for _, tab := range tabs {
			ws.AgentStatus = graver(ws.AgentStatus, tab.AgentStatus)
			if tab.TabID == space.active {
				ws.ActiveTabID = tab.TabID
			}
		}
		snap.Workspaces = append(snap.Workspaces, ws)
		snap.Tabs = append(snap.Tabs, tabs...)
	}
	return snap
}

// ordered is the live terminals oldest first, so a layout's strays and the workspaces made of them keep their places.
func (m *mirror) ordered() []*Terminal {
	live := make([]*Terminal, 0, len(m.terminals))
	for _, t := range m.terminals {
		live = append(live, t)
	}
	slices.SortFunc(live, func(a, b *Terminal) int {
		return cmp.Or(cmp.Compare(a.CreatedMs, b.CreatedMs), strings.Compare(a.Address, b.Address))
	})
	return live
}

// addToTab puts a terminal in the tab its label names, one made for it when the workspace has none of that id.
func addToTab(tabs []placedTab, id, space string, t *Terminal) []placedTab {
	if id == "" {
		id = space + "-" + t.Address
	}
	if i := slices.IndexFunc(tabs, func(tab placedTab) bool { return tab.id == id }); i >= 0 {
		tabs[i].terminals = append(tabs[i].terminals, t)
		return tabs
	}
	return append(tabs, placedTab{id: id, terminals: []*Terminal{t}})
}

func paneOf(t *Terminal, tab, space string, sessionOf SessionLookup) coreapi.PaneInfo {
	pane := coreapi.PaneInfo{
		PaneID: t.Address, TabID: tab, WorkspaceID: space, TerminalID: t.Address, CreatedMs: t.CreatedMs,
		Agent: agentOf(t), AgentStatus: statusOf(t), CWD: t.Cwd,
		Title: t.Title, TitleStripped: strings.TrimLeftFunc(t.Title, notWordStart), Restored: t.restored,
	}
	if t.Foreground != nil {
		pane.ForegroundCWD = t.Foreground.Cwd
		if pane.Agent != "" && coreapi.AgentProgram(t.Foreground.Argv) == pane.Agent {
			pane.AgentArgs = coreapi.AgentArgs(t.Foreground.Argv)
		}
	}
	if pane.Agent != "" && sessionOf != nil {
		asked := AgentProcess{
			Agent: pane.Agent, PID: t.Pid, Cwd: cmp.Or(pane.ForegroundCWD, pane.CWD), Terminal: t.Address, Held: t.held, Seen: t.heldAt,
		}
		if t.Foreground != nil {
			asked.PID, asked.Started = t.Foreground.Pid, t.Foreground.StartedMS
			if since := t.Foreground.SinceBoot; since != nil {
				asked.SinceBoot = *since
			}
		}
		pane.AgentSession = sessionOf(asked)
	}
	return pane
}

// notWordStart is a title's leading spinner and spaces, which herdr strips from a title too.
func notWordStart(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }

// folderName names a workspace made for a terminal no document places: its folder's name.
func folderName(t *Terminal) string {
	if name := rpath.For(t.Cwd).Base(t.Cwd); name != "" && name != "." && name != "/" && name != `\` {
		return name
	}
	return t.Name
}

var shells = map[string]bool{
	"sh": true, "bash": true, "zsh": true, "fish": true, "dash": true, "ksh": true, "tcsh": true, "csh": true,
	"nu": true, "pwsh": true, "powershell": true, "cmd": true,
}

// agentOf is the agent a terminal runs: the process in its foreground when it is one, nothing when its shell holds
// it, else the app it reported through OSC 7501 (an agent run in a way its process does not say).
func agentOf(t *Terminal) string {
	if fg := t.Foreground; fg != nil {
		if agent := coreapi.AgentProgram(append([]string{fg.Name}, fg.Argv...)); agent != "" {
			return agent
		}
		if atPrompt(t) {
			return ""
		}
	}
	status := activeStatus(t)
	if status == nil {
		return ""
	}
	return appAgent(status.App)
}

// appAgent is the agent an OSC 7501 report names as its app, "" for none.
func appAgent(app string) string {
	if agent := coreapi.AgentProgram([]string{app}); agent != "" || app == "" {
		return agent
	}
	return strings.ToLower(app)
}

// atPrompt says whether the terminal's own shell holds it: nothing started from it runs in its foreground, and it does
// not run a scene pane's own command, whose `sh -c '…'` keeps itself in front all along (runsCommand).
func atPrompt(t *Terminal) bool {
	fg := t.Foreground
	return fg != nil && fg.Pid == t.Pid && shells[programName(fg.Name)] && !runsCommand(t)
}

// runsCommand says whether the terminal runs a scene pane's own command: its record's word, else, from a core whose
// record has none, the label remuda gave it, so a running command is never taken for an idle shell — at worst a shell
// such a core gave the pane after a reboot is taken for the command.
func runsCommand(t *Terminal) bool {
	if t.Literal != nil {
		return *t.Literal
	}
	return t.Labels[LabelCommand] != ""
}

// programName is a process's name without its folder or Windows' .exe.
func programName(name string) string {
	return strings.TrimSuffix(strings.ToLower(rpath.Style{Windows: strings.Contains(name, `\`)}.Base(name)), ".exe")
}

// activeStatus is the program's word as remuda-core reads it (its status::active, REM-95): the root record, else,
// before the root reports, a blocked child record — Codex reports its startup dialogs only so — the first by key, as
// the core's ordered records give it; nil for none.
func activeStatus(t *Terminal) *Status {
	if t.Status != nil {
		return t.Status
	}
	var first *Status
	key := ""
	for id, record := range t.Records {
		if record.State != coreapi.StatusBlocked {
			continue
		}
		if first == nil || id < key {
			first, key = &record, id
		}
	}
	return first
}

// statusOf is the active record's OSC 7501 word in herdr's: an error ends a turn as done does.
func statusOf(t *Terminal) string {
	status := activeStatus(t)
	if status == nil {
		return coreapi.StatusUnknown
	}
	switch status.State {
	case coreapi.StatusWorking, coreapi.StatusBlocked, coreapi.StatusDone, coreapi.StatusIdle:
		return status.State
	case "error":
		return coreapi.StatusDone
	}
	return coreapi.StatusUnknown
}

var pressing = map[string]int{coreapi.StatusBlocked: 5, coreapi.StatusWorking: 4, coreapi.StatusDone: 3, coreapi.StatusIdle: 2, coreapi.StatusUnknown: 1}

// graver is the status a tab or workspace shows: its most pressing pane's.
func graver(a, b string) string {
	if pressing[b] > pressing[a] {
		return b
	}
	return a
}
