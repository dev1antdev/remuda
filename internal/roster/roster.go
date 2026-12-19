// Package roster is the model the sidebar draws: every machine with its hierarchy, workspace → tabs → panes, the
// review badges, the Jira issues, the notes and icons, the plan limits, the feed's newest entry — read from the caches
// alone, never asking a machine. The HTTP adapter keeps only the route and its headers.

package roster

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/awake"
	"github.com/dev1antdev/remuda/internal/budget"
	"github.com/dev1antdev/remuda/internal/collisions"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/feed"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/icons"
	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notes"
	"github.com/dev1antdev/remuda/internal/ports"
	"github.com/dev1antdev/remuda/internal/progress"
	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/retire"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/said"
	"github.com/dev1antdev/remuda/internal/scratch"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/sleep"
	"github.com/dev1antdev/remuda/internal/subagents"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/triggers"
	"github.com/dev1antdev/remuda/internal/tsnetx"
	"github.com/dev1antdev/remuda/internal/updates"
	"github.com/dev1antdev/remuda/internal/usage"
	buildversion "github.com/dev1antdev/remuda/internal/version"
	"github.com/dev1antdev/remuda/internal/watch"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// Sources is what the model reads: the same services the HTTP adapter holds, with the same nil semantics — a nil
// service leaves its fields out, exactly as before the move.
type Sources struct {
	Machines   *machines.Manager
	Watch      *watch.Watcher
	Radar      *radar.Tracker
	Said       *said.Tracker
	PRs        *prstatus.Tracker
	Usage      *usage.Tracker
	Limits     *limits.Service
	Subagents  *subagents.Tracker
	Triggers   *triggers.Service
	Review     *review.Store
	Icons      *icons.Store
	Push       *push.Service
	Notes      *notes.Store
	Progress   *progress.Store
	Jira       *jira.Service
	Ports      *ports.Tracker
	Collisions *collisions.Service
	Sleep      *sleep.Service
	Scratch    *scratch.Store
	Health     *health.Collector
	Awake      *awake.Service
	Updates    *updates.Service
	Retire     *retire.Service
	Feed       *feed.Service
	Budgets    *budget.Service
	Creations  *worktrees.Creations
	Tailscale  func() tsnetx.Status
	// Hidden says a workspace is remuda's own, which a viewer's roster leaves out (the server's viewerOwn)
	Hidden func(machineID, workspaceID string) bool
}

// seesPane says the pane is on the roster a viewer gets: one of remuda's own workspaces is not.
func (s Sources) seesPane(machineID, paneID string) bool {
	if s.Watch == nil {
		return false
	}
	pane, _ := s.Watch.Pane(machineID, paneID)
	return pane != nil && (s.Hidden == nil || !s.Hidden(machineID, pane.WorkspaceID))
}

type Pane struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Agent   string `json:"agent"`
	CWD     string `json:"cwd"`
	Focused bool   `json:"focused"`
	Status  string `json:"status"` // run | input | idle | done | shell
	Cols    int    `json:"cols"`
	Rows    int    `json:"rows"`
	// an agent's lifecycle as a person reads it (held done, held question, last activity); nil for a shell
	Radar *radar.Display `json:"radar,omitempty"`
	// Asleep is a bare shell an idle agent was put to sleep in: who slept there, since when, unread or not
	Asleep *sleep.PaneStatus `json:"asleep,omitempty"`
	Usage  *usage.Display    `json:"usage,omitempty"`
	Said   string            `json:"said,omitempty"` // the first line of the last answer, once the agent finished
	PR     *PR               `json:"pr,omitempty"`   // the last pull or merge request the agent named
	// a subscription limit the agent stopped on, and the person's booking to continue it after the reset
	Limit *limits.PaneLimit `json:"limit,omitempty"`
	// how many of its live conversation's subagents work and the first of them by name, for the sidebar; nil for none
	Subagents *subagents.Count `json:"subagents,omitempty"`
	// a dev server the pane announced and the previews found listening, offered as a preview
	Serves *triggers.Offer `json:"serves,omitempty"`
}

// PR is the request the agent named and, once gh on the machine read it, how it stands; whether a read is under
// way and why the last one failed, so a hover card says how fresh the status is.
type PR struct {
	transcript.Link
	Status  *prstatus.Status `json:"status,omitempty"`
	Reading bool             `json:"reading,omitempty"`
	Error   string           `json:"error,omitempty"`
}

type Tab struct {
	ID     string `json:"id"`
	Label  string `json:"label"`
	Number int    `json:"number"`
	Named  bool   `json:"named"` // the user gave it a name (herdr labels unnamed tabs by number)
	Status string `json:"status"`
	Panes  []Pane `json:"panes"`
}

type Review struct {
	Changed int          `json:"changed"`         // uncommitted files in the folder: changed against HEAD, or untracked
	Fresh   int          `json:"fresh"`           // of those, moved since the reviewer looked
	Ready   bool         `json:"ready,omitempty"` // rejected at the last look, and the agent has said it is ready for another
	Risk    *review.Risk `json:"risk,omitempty"`  // how risky the review is, and why, for the Review mode's queue
}

type Worktree struct {
	RepoKey      string `json:"repo_key"`
	RepoName     string `json:"repo_name"`
	Linked       bool   `json:"linked"`
	CheckoutPath string `json:"checkout_path"`
}

type Session struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Status      string            `json:"status"`
	ActiveTabID string            `json:"active_tab_id"`
	Worktree    *Worktree         `json:"worktree,omitempty"`
	Dir         string            `json:"dir,omitempty"`
	Branch      string            `json:"branch,omitempty"`   // the branch the folder has checked out, read with the review badges
	Sync        *review.Sync      `json:"sync,omitempty"`     // that branch against its upstream as of the last fetch; none without an upstream
	Folder      string            `json:"folder,omitempty"`   // the folder the sidebar groups by: the repository's main checkout, else the workspace's own
	Icon        *icons.Icon       `json:"icon,omitempty"`     // the folder's icon, an emoji or a stored picture's hash
	Note        string            `json:"note,omitempty"`     // the person's note on this checkout, kept after the workspace closes
	Progress    []progress.Update `json:"progress,omitempty"` // the agents' own progress updates, current first, newest first
	Review      *Review           `json:"review,omitempty"`
	Jira        []jira.Issue      `json:"jira,omitempty"`        // the Jira issues its branch and its agents name, as last read from the person's site
	MutedUntil  *time.Time        `json:"muted_until,omitempty"` // the folder is silenced until then: no push, no webhook, no feed row
	Scratch     bool              `json:"scratch,omitempty"`     // the floating terminal's own shell: the drawer shows it, the sidebar does not
	// the other checkouts of its repository changing the same files against the main branch, the same lines first
	Collisions []collisions.Collision `json:"collisions,omitempty"`
	Ports      []ports.Port           `json:"ports,omitempty"`    // the ports its processes listen on, as last read while a page looks
	Asleep     *sleep.Status          `json:"asleep,omitempty"`   // put to sleep by the person: since when, and how many agents wait to be woken
	Creating   string                 `json:"creating,omitempty"` // the step of the background create that opened this workspace, until it ends
	Tabs       []Tab                  `json:"tabs"`
}

type Machine struct {
	ID       string               `json:"id"`
	Label    string               `json:"label"`
	Host     string               `json:"host,omitempty"`
	Source   string               `json:"source,omitempty"`
	OS       string               `json:"os"`             // darwin | linux | windows as its connection read it, "" before a remote's first
	Core     bool                 `json:"core,omitempty"` // always true: a tab of the release before Core 26g still reads it, and must not fall back to the screen terminal and `POST /api/input` or `POST /api/scroll` (gone now); the page stopped reading it in 26g
	State    string               `json:"state"`          // connected | connecting | error
	Error    string               `json:"error,omitempty"`
	Reached  bool                 `json:"reached,omitempty"` // its ssh master is up, though its herdr or remuda-core may not answer: nothing to wake
	Sessions []Session            `json:"sessions"`
	Health   *health.Report       `json:"health,omitempty"`
	Awake    *awake.Status        `json:"awake,omitempty"`    // the keep-awake switch and whether the hold stands
	Stopped  []restart.Stopped    `json:"stopped,omitempty"`  // the chats a reboot stopped: their panes are bare shells again, a Resume brings them back
	MAC      string               `json:"mac,omitempty"`      // the address a wake-up packet names, when the person set one
	Limits   *limits.Reading      `json:"limits,omitempty"`   // the agents' subscription windows as the machine last reported them
	Retiring []retire.Hit         `json:"retiring,omitempty"` // what starts or runs there on a model or mode being retired
	Resuming bool                 `json:"resuming,omitempty"` // a recovery of the stopped chats runs there now, pressed or by itself: no Resume offered meanwhile
	Creating []worktrees.Creation `json:"creating,omitempty"` // background creates whose workspace is not on the roster yet, and the ones that failed
}

// Server is the host of a remuda serving the page only: its name and vitals, for the Server place, never a machine of the fleet.
type Server struct {
	ID     string         `json:"id"`
	Label  string         `json:"label"`
	Health *health.Report `json:"health,omitempty"`
}

// FolderOf is the folder a workspace belongs to in the sidebar: its repository's main checkout — herdr's repo_root,
// else the folder holding the shared .git, else the root the review sweep read with git (a worktree made outside
// herdr) — or, outside a repository, the workspace's own folder. A timelapse keeps it, for the screen-sharing mode.
func FolderOf(worktree *coreapi.WorktreeInfo, root, dir string) string {
	if worktree != nil {
		if worktree.RepoRoot != "" {
			return worktree.RepoRoot
		}
		for _, sep := range []string{"/", `\`} { // a Windows machine's herdr names it C:\Users\me\app\.git
			if folder, ok := strings.CutSuffix(worktree.RepoKey, sep+".git"); ok && folder != "" {
				return folder
			}
		}
	}
	if root != "" {
		return root
	}
	return dir
}

// sessionsFromSnapshot keeps herdr's own hierarchy, workspace → tabs → panes, in herdr's order.
func (s Sources) Sessions(machineID string, snap *coreapi.Snapshot) []Session {
	panesByTab := map[string][]Pane{}
	agentInTab := map[string]bool{}
	for i := range snap.Panes {
		pane := &snap.Panes[i]
		cols, rows := snap.PaneSize(pane.PaneID)
		entry := Pane{
			ID:      pane.PaneID,
			Title:   pane.DisplayTitle(),
			Agent:   pane.AgentName(),
			CWD:     pane.Dir(),
			Focused: pane.Focused || pane.PaneID == snap.FocusedPaneID,
			Status:  coreapi.UIStatus(pane.AgentStatus, pane.Agent != ""),
			Cols:    cols,
			Rows:    rows,
		}
		if s.Triggers != nil {
			entry.Serves = s.Triggers.OfferOf(machineID, pane.PaneID)
		}
		if pane.Agent == "" && s.Sleep != nil {
			entry.Asleep = s.Sleep.Store.PaneStatus(machineID, pane.WorkspaceID, pane.PaneID)
		}
		if pane.Agent != "" {
			display := s.Radar.Display(machineID, pane)
			entry.Radar = &display
			entry.Said = s.Said.Line(machineID, pane.PaneID)
			if link, ok := s.Said.Link(machineID, pane.PaneID); ok {
				entry.PR = &PR{Link: link}
				if seen, ok := s.PRs.Seen(machineID, pane.PaneID); ok {
					entry.PR.Status, entry.PR.Reading, entry.PR.Error = seen.Status, seen.Reading, seen.Reason
				}
			}
			if meter, ok := s.Usage.Display(machineID, pane.PaneID); ok {
				entry.Usage = &meter
			}
			if s.Limits != nil {
				entry.Limit = s.Limits.PaneOf(machineID, pane.PaneID)
			}
			entry.Subagents = s.Subagents.Count(machineID, pane.PaneID)
		}
		panesByTab[pane.TabID] = append(panesByTab[pane.TabID], entry)
		if pane.Agent != "" {
			agentInTab[pane.TabID] = true
		}
	}
	tabsByWS := map[string][]Tab{}
	agentInWS := map[string]bool{}
	for _, tab := range snap.Tabs {
		panes := panesByTab[tab.TabID]
		if panes == nil {
			panes = []Pane{}
		}
		tabsByWS[tab.WorkspaceID] = append(tabsByWS[tab.WorkspaceID], Tab{
			ID: tab.TabID, Label: tab.Label, Number: tab.Number,
			Named:  tabNamed(tab.Label),
			Status: coreapi.UIStatus(tab.AgentStatus, agentInTab[tab.TabID]), Panes: panes,
		})
		if agentInTab[tab.TabID] {
			agentInWS[tab.WorkspaceID] = true
		}
	}
	out := make([]Session, 0, len(snap.Workspaces))
	for _, ws := range snap.Workspaces {
		tabs := tabsByWS[ws.WorkspaceID]
		if tabs == nil {
			tabs = []Tab{}
		}
		session := Session{
			ID:          ws.WorkspaceID,
			Name:        ws.Label,
			Status:      coreapi.UIStatus(ws.AgentStatus, agentInWS[ws.WorkspaceID]),
			ActiveTabID: ws.ActiveTabID,
			Tabs:        tabs,
			Scratch:     s.Scratch != nil && s.Scratch.Is(machineID, ws.WorkspaceID),
		}
		if s.Sleep != nil {
			session.Asleep = s.Sleep.Store.Status(machineID, ws.WorkspaceID)
		}
		if ws.Worktree != nil {
			session.Worktree = &Worktree{
				RepoKey: ws.Worktree.RepoKey, RepoName: ws.Worktree.RepoName,
				Linked: ws.Worktree.IsLinkedWorktree, CheckoutPath: ws.Worktree.CheckoutPath,
			}
		}
		session.Dir = snap.WorkspaceDir(&ws)
		session.Folder = FolderOf(ws.Worktree, s.Review.Root(machineID, session.Dir), session.Dir)
		if s.Icons != nil {
			if icon, ok := s.Icons.Of(machineID, session.Folder); ok {
				session.Icon = &icon
			}
		}
		if session.Dir != "" && s.Push != nil {
			if until, muted := s.Push.Mutes.Until(machineID, session.Dir); muted {
				session.MutedUntil = &until
			}
		}
		if session.Dir != "" {
			session.Branch = s.Review.Branch(machineID, session.Dir)
			if sync, ok := s.Review.Sync(machineID, session.Dir); ok {
				session.Sync = &sync
			}
			session.Note = s.Notes.Of(machineID, session.Dir)
		}
		session.Progress = s.Progress.Of(machineID, snap, ws.WorkspaceID)
		session.Jira = s.Issues(machineID, session)
		session.Ports = s.Ports.For(machineID, ws.WorkspaceID)
		if session.Dir != "" {
			session.Collisions = s.Collisions.For(machineID, session.Dir)
			badge, ok := s.Review.Badge(machineID, session.Dir)
			ready := s.Review.Ready(machineID, session.Dir)
			if (ok && badge.Changed > 0) || ready {
				profile, _ := s.Review.Profile(machineID, session.Dir)
				risk := review.RiskOf(profile, s.riskSignals(machineID, session))
				session.Review = &Review{Changed: badge.Changed, Fresh: badge.Fresh, Ready: ready, Risk: &risk}
			}
		}
		out = append(out, session)
	}
	return out
}

// riskSignals are what the roster knows of a workspace's work beside its profile: the last secret check of this very
// work, the open pull request its agents named, and the collision the radar read — the same lines first.
func (s Sources) riskSignals(machineID string, session Session) review.Signals {
	signals := review.Signals{Secrets: s.Review.Secrets(machineID, session.Dir)}
	for _, tab := range session.Tabs {
		for _, pane := range tab.Panes {
			if pane.PR == nil || pane.PR.Status == nil || pane.PR.Status.State != "OPEN" {
				continue
			}
			status := pane.PR.Status
			signals.ChecksFailed = max(signals.ChecksFailed, status.Checks.Fail)
			signals.Conflicts = signals.Conflicts || status.Mergeable == "CONFLICTING"
			signals.Changes = signals.Changes || status.Review == "CHANGES_REQUESTED"
		}
	}
	if len(session.Collisions) > 0 {
		first := session.Collisions[0]
		signals.Collision, signals.CollidesWith = "file", first.With.Name
		if first.Lines {
			signals.Collision = "lines"
		}
	}
	return signals
}

// issuesOf is the Jira issues a workspace is about — its branch's keys first, then its agents' — as last read; none
// until the person set a site.
func (s Sources) Issues(machineID string, session Session) []jira.Issue {
	if !s.Jira.Configured() {
		return nil
	}
	lists := [][]string{jira.BranchKeys(session.Branch)}
	for _, tab := range session.Tabs {
		for _, pane := range tab.Panes {
			if pane.Agent != "" {
				lists = append(lists, s.Said.Keys(machineID, pane.ID))
			}
		}
	}
	return s.Jira.Issues(jira.Merge(lists...))
}

// Body is the roster as served: a viewer's leaves out the workspaces remuda keeps for itself, under an ETag of its own,
// and a restricted caller — a viewer or an agent key — is told the tailnet's state without the login URL that would
// join it to their own.
func (s Sources) Body(viewer, restricted bool) ([]byte, string) {
	list := s.Machines.List()
	out := make([]Machine, 0, len(list))
	for _, mc := range list {
		state, errMsg := mc.State()
		entry := Machine{
			ID: mc.ID(), Label: mc.Label(), Host: mc.Cfg.Host, Source: mc.Cfg.Source, OS: mc.OS(), Core: mc.OnCore(),
			State: state, Error: errMsg, Reached: state == machines.StateConnected, Sessions: []Session{},
		}
		if state == machines.StateConnected {
			snap, err := s.Watch.Snapshot(mc.ID())
			if snap != nil {
				entry.Sessions = s.Sessions(mc.ID(), snap)
				if viewer {
					entry.Sessions = slices.DeleteFunc(entry.Sessions, func(x Session) bool { return s.Hidden(mc.ID(), x.ID) })
				}
			}
			if err != nil {
				entry.State, entry.Error = machines.StateError, err.Error()
			}
		}
		entry.Health = s.Health.Report(mc.ID())
		if s.Awake != nil {
			status := s.Awake.Status(mc.ID())
			entry.Awake = &status
		}
		if s.Updates != nil && s.Updates.Restart != nil {
			entry.Stopped = s.Updates.Restart.Stopped(mc.ID())
			entry.Resuming = s.Updates.Restart.Recovering(mc.ID())
		}
		entry.MAC = s.Machines.MAC(mc.ID())
		if s.Retire != nil {
			entry.Retiring = s.Retire.On(mc.ID())
		}
		if s.Limits != nil {
			if reading := s.Limits.Of(mc.ID()); len(reading.Windows) > 0 || len(reading.Accounts) > 0 {
				entry.Limits = &reading
			}
		}
		if viewer {
			entry.Stopped = slices.DeleteFunc(entry.Stopped, func(x restart.Stopped) bool { return !s.seesPane(mc.ID(), x.Pane) })
			entry.Retiring = slices.DeleteFunc(entry.Retiring, func(x retire.Hit) bool { return x.Kind == "pane" && !s.seesPane(mc.ID(), x.ID) })
		}
		if restricted {
			for i := range entry.Stopped {
				entry.Stopped[i].Command = entry.Stopped[i].Bare // restricted callers never get arguments
			}
		}
		if s.Creations != nil {
			for _, c := range s.Creations.Of(mc.ID()) {
				onSession := false
				if !c.Failed && c.Workspace != "" {
					for i := range entry.Sessions {
						if entry.Sessions[i].ID == c.Workspace {
							entry.Sessions[i].Creating = c.Step
							onSession = true
							break
						}
					}
				}
				if !onSession {
					entry.Creating = append(entry.Creating, c)
				}
			}
		}
		out = append(out, entry)
	}
	roster := map[string]any{"machines": out, "agents": sessions.Agents, "version": buildversion.Build, "latest": s.Health.Latest(), "retirements": retire.Table}
	if s.Machines.Server() {
		if host, err := s.Machines.Get(machines.LocalID); err == nil {
			roster["server"] = Server{ID: host.ID(), Label: host.Label(), Health: s.Health.Report(host.ID())} // the Server place: no machine of the fleet, only its vitals
		}
	}
	if s.Limits != nil {
		if ids := s.Limits.OfferIDs(); len(ids) > 0 {
			roster["offers"] = ids // the plan limits' open offers, by id alone: the person's page reads them, a viewer's never
		}
	}
	if s.Feed != nil {
		roster["feed"] = s.Feed.LastID()  // the newest activity entry: the bell knows there is news without asking
		roster["feed_rev"] = s.Feed.Rev() // moves with every change of the activity: an open panel reads it again
		if !viewer {
			roster["unread"] = s.Feed.Unread() // how many entries no device has read: the bell's dot; a viewer's page has none
		}
	}
	if s.Push != nil {
		if tags := s.Push.Withdrawn(); len(tags) > 0 {
			roster["withdrawn"] = tags // the notifications taken back within a day: every page closes them in its browser
		}
	}
	if s.Tailscale != nil {
		tailnet := s.Tailscale()
		if restricted {
			tailnet.LoginURL = ""
		}
		roster["tailscale"] = tailnet
	}
	if s.Budgets != nil {
		roster["budgets"] = s.Budgets.Status() // from the cache: the pill and the rows know the limits without another poll
	}
	if site := s.Jira.Site(); site != "" {
		roster["jira"] = site // the page offers a task from a Jira issue only with a site set
	}
	body, _ := json.Marshal(roster)
	sum := sha256.Sum256(body)
	return body, `"` + hex.EncodeToString(sum[:12]) + `"`
}

// tabNamed says whether the person named a tab: herdr labels an unnamed one by a number, and after a close it may
// label a tab by its place rather than its own number, so any label of digits alone is herdr's
func tabNamed(label string) bool {
	label = strings.TrimSpace(label)
	if label == "" {
		return false
	}
	for _, r := range label {
		if r < '0' || r > '9' {
			return true
		}
	}
	return false
}
