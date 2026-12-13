package checkout

import (
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/rpath"
)

// What holds a checkout's writes: the values match gitsync's Doing*, so the JSON a machine's outcome carries does not
// change with the move here.
const (
	Working = "working" // a pane's agent works there
	Asking  = "asking"  // a pane's agent waits for the person there
	Ending  = "ending"  // a turn ended there and is not read to its end yet
	NotSaid = "unknown" // the machine has not said what its agents do yet
)

// NotSaidClause is the refusal before a machine has said what its agents do, as the start of a sentence; NotSaidWords
// is the whole of it.
const (
	NotSaidClause = "the machine has not said what its agents do yet"
	NotSaidWords  = NotSaidClause + ": try again in a moment"
)

// Holder is who holds a checkout: the agent kind, the name a person reads ("Claude Code", "an agent", or the reason no
// agent of this remuda's is seen), and what it is doing. The zero value is nobody.
type Holder struct {
	Agent string
	Name  string
	Doing string
}

// Held says whether anybody holds the checkout.
func (h Holder) Held() bool { return h.Doing != "" }

// BusyWords is the holder in the words a checkout's refusal uses, as the start of a sentence: who works or asks there,
// that a turn is still ending there, or the machine's not-said clause; "" for nobody.
func (h Holder) BusyWords() string {
	switch h.Doing {
	case "":
		return ""
	case Ending:
		return "an agent's turn is still ending there"
	case NotSaid:
		return NotSaidClause
	}
	return h.Name + " works or asks there"
}

// Place is the checkout a write is about: its top folder as git names it, the folder the write is asked on (Changes
// offers a subfolder), and the worktrees of its repository nested inside it, which are checkouts of their own.
type Place struct {
	Top       string
	Folder    string
	Worktrees []string
}

// HolderIn is who holds the checkout at Place in the snapshot, strictly: an agent working or asking in the checkout or
// in a folder inside it, or in a folder holding the checkout (an agent in ~/code holds ~/code/repo), counts; a turn
// still ending in a workspace folder of it, or in the folder itself, counts too; an agent in a nested worktree — one
// of Place.Worktrees or a workspace whose own CheckoutPath is elsewhere — does not hold the main checkout. real is a
// folder with the machine's links resolved (nil leaves them as they came), going says a turn is still ending in a
// folder, and a nil snapshot is NotSaid: the machine has not said what its agents do yet.
func HolderIn(snap *coreapi.Snapshot, style rpath.Style, at Place, real func(string) string, going func(string) bool) Holder {
	if snap == nil {
		return Holder{Agent: "the machine", Name: "the machine", Doing: NotSaid}
	}
	resolved := func(dir string) string {
		if dir == "" || real == nil {
			return dir
		}
		return real(dir)
	}
	top, folder := resolved(at.Top), resolved(at.Folder)
	// nested are the checkouts inside this one: the worktrees the caller lists, and the ones the snapshot's own
	// workspaces stand on, each a checkout of its own
	nested := make([]string, 0, len(at.Worktrees))
	for _, other := range at.Worktrees {
		nested = append(nested, resolved(other))
	}
	for i := range snap.Workspaces {
		if ws := &snap.Workspaces[i]; ws.Worktree != nil {
			if chain := resolved(ws.Worktree.CheckoutPath); chain != "" {
				nested = append(nested, chain)
			}
		}
	}
	// inTop is a folder in the checkout and in no worktree nested inside it
	inTop := func(dir string) bool {
		if dir == "" || !(style.Within(top, dir) || style.Equal(top, dir)) {
			return false
		}
		for _, other := range nested {
			if !style.Equal(other, top) && style.Within(top, other) && style.Within(other, dir) {
				return false
			}
		}
		return true
	}
	// holds is the strict union every writer agrees on: in the checkout, in the folder asked on, or above either
	holds := func(dir string) bool {
		if dir == "" {
			return false
		}
		if inTop(dir) || style.Within(dir, top) {
			return true
		}
		return folder != "" && (style.Within(folder, dir) || style.Within(dir, folder))
	}
	for i := range snap.Panes {
		pane := &snap.Panes[i]
		if pane.Agent == "" || (pane.AgentStatus != coreapi.StatusWorking && pane.AgentStatus != coreapi.StatusBlocked) {
			continue
		}
		// the workspace's folder and the pane's own are weighed apart: a pane whose workspace stands on a nested
		// worktree yet whose shell works in the main checkout holds it too
		ws := snap.Workspace(pane.WorkspaceID)
		workspaceDir := ""
		if ws != nil {
			workspaceDir = resolved(snap.WorkspaceDir(ws))
		}
		// the workspace, the shell and the agent's own foreground folder are weighed apart: an agent started in the
		// checkout from a shell elsewhere is there all the same
		if !holds(workspaceDir) && !holds(resolved(pane.CWD)) && !holds(resolved(pane.ForegroundCWD)) {
			continue
		}
		holder := Holder{Agent: pane.Agent, Name: pane.AgentName(), Doing: Working}
		if pane.AgentStatus == coreapi.StatusBlocked {
			holder.Doing = Asking
		}
		return holder
	}
	if going == nil {
		return Holder{}
	}
	ending := func(dir string) Holder {
		if !holds(dir) {
			return Holder{}
		}
		if pane := snap.AgentPaneIn(dir); pane != nil {
			return Holder{Agent: pane.Agent, Name: pane.AgentName(), Doing: Ending}
		}
		return Holder{Agent: "agent", Name: "an agent", Doing: Ending}
	}
	// going is asked in both spellings — the tracker keeps the folder as it was recorded, which may be the physical one
	// where the write names a link — and the links are resolved for the matching
	goingAny := func(dir, real string) bool { return going(dir) || (real != dir && going(real)) }
	for _, dir := range snap.WorkspaceDirs() {
		if holder := ending(resolved(dir)); holder.Held() && goingAny(dir, resolved(dir)) {
			return holder
		}
	}
	for _, dir := range []string{at.Top, at.Folder} {
		if dir == "" {
			continue
		}
		if holder := ending(resolved(dir)); holder.Held() && goingAny(dir, resolved(dir)) {
			return holder
		}
	}
	return Holder{}
}
