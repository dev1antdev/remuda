package checkout

import (
	"testing"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/rpath"
)

// workspace is a workspace of the snapshot: its folder, and the checkout herdr names for it.
func workspace(id, folder, checkoutPath string) coreapi.WorkspaceInfo {
	ws := coreapi.WorkspaceInfo{WorkspaceID: id, Folder: folder}
	if checkoutPath != "" {
		ws.Worktree = &coreapi.WorktreeInfo{CheckoutPath: checkoutPath, RepoRoot: checkoutPath}
	}
	return ws
}

func pane(id, ws, agent, status, cwd string) coreapi.PaneInfo {
	return coreapi.PaneInfo{PaneID: id, WorkspaceID: ws, Agent: agent, AgentStatus: status, CWD: cwd}
}

func TestWhoHoldsACheckout(t *testing.T) {
	const top = "/code/app"
	style := rpath.Style{}
	never := func(string) bool { return false }
	same := func(dir string) string { return dir }
	at := Place{Top: top, Worktrees: []string{top}}

	// one pane per case: the first holder in snapshot order is the answer
	cases := []struct {
		name   string
		snap   *coreapi.Snapshot
		place  Place
		going  func(string) bool
		real   func(string) string
		want   Holder
		absent bool
	}{
		{name: "a machine that has not said", snap: nil, place: at, want: Holder{Agent: "the machine", Name: "the machine", Doing: NotSaid}},
		{
			name:  "a pane at work in the checkout",
			snap:  &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "", top)}, Panes: []coreapi.PaneInfo{pane("w1:p1", "w1", "claude", coreapi.StatusWorking, top)}},
			place: at, want: Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
		{
			name:  "a pane waiting for the person",
			snap:  &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "", top)}, Panes: []coreapi.PaneInfo{pane("w1:p1", "w1", "codex", coreapi.StatusBlocked, top)}},
			place: at, want: Holder{Agent: "codex", Name: "codex", Doing: Asking},
		},
		{
			name: "an idle pane, and a shell, hold nothing",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "", top)}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusIdle, top),
				pane("w1:p2", "w1", "", coreapi.StatusWorking, top),
			}},
			place: at, absent: true,
		},
		{
			name: "a pane inside the checkout, its workspace's folder elsewhere",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "/home/me", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, top+"/web"),
			}},
			place: at, want: Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
		{
			name: "an agent above the checkout: ~/code holds ~/code/app",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "/code", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, "/code"),
			}},
			place: at, want: Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
		{
			name: "an agent in another checkout holds nothing",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "/code/web", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, "/code/web"),
			}},
			place: at, absent: true,
		},
		{
			name: "the prefix trap: /code/application is not in /code/app",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "/code/application", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, "/code/application"),
			}},
			place: at, absent: true,
		},
		{
			name: "a linked worktree of the snapshot does not hold the main checkout",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{
				workspace("w1", "", top),
				workspace("w2", "", top+"/.claude/worktrees/x"),
			}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusIdle, top),
				pane("w2:p1", "w2", "codex", coreapi.StatusWorking, top+"/.claude/worktrees/x"),
			}},
			place: at, absent: true,
		},
		{
			name: "the agent's foreground folder is in the checkout, its shell and workspace in a nested worktree",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{
				workspace("w1", "", top+"/.claude/worktrees/x"),
			}, Panes: []coreapi.PaneInfo{{
				PaneID: "w1:p1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusWorking,
				CWD: top + "/.claude/worktrees/x", ForegroundCWD: top + "/src",
			}}},
			place: at, want: Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
		{
			name: "a pane whose workspace stands on a nested worktree, its shell working in the main checkout",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{
				workspace("w1", "", top+"/.claude/worktrees/x"),
			}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, top+"/src"),
			}},
			place: at, want: Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
		{
			name: "a worktree nested under the top, as the Git lens lists it, is a checkout of its own",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", top+"/.worktrees/y", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, top+"/.worktrees/y"),
			}},
			place: Place{Top: top, Worktrees: []string{top, top + "/.worktrees/y"}}, absent: true,
		},
		{
			name:  "the worktree held by the one asked for it",
			snap:  &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", top+"/.worktrees/y", "")}, Panes: []coreapi.PaneInfo{pane("w1:p1", "w1", "claude", coreapi.StatusWorking, top+"/.worktrees/y")}},
			place: Place{Top: top + "/.worktrees/y", Worktrees: []string{top, top + "/.worktrees/y"}},
			want:  Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
		{
			name: "a turn still ending in a workspace of the checkout names its agent",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", top+"/web", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "gemini", coreapi.StatusIdle, top+"/web"),
			}},
			place: at, going: func(dir string) bool { return dir == top+"/web" },
			want: Holder{Agent: "gemini", Name: "gemini", Doing: Ending},
		},
		{
			name:  "a turn still ending in the folder itself, no workspace there, is an agent",
			snap:  &coreapi.Snapshot{},
			place: at, going: func(dir string) bool { return dir == top },
			want: Holder{Agent: "agent", Name: "an agent", Doing: Ending},
		},
		{
			name:  "a turn ending in a folder the write is not about holds nothing",
			snap:  &coreapi.Snapshot{},
			place: at, going: func(dir string) bool { return dir == "/code/other" },
			absent: true,
		},
		{
			name: "a symlink resolved: the snapshot's real folder holds the checkout asked by its link",
			snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", "/real/app", "")}, Panes: []coreapi.PaneInfo{
				pane("w1:p1", "w1", "claude", coreapi.StatusWorking, "/real/app"),
			}},
			place: Place{Top: "/link/app"},
			real: func(dir string) string {
				if dir == "/link/app" {
					return "/real/app"
				}
				return dir
			},
			want: Holder{Agent: "claude", Name: "claude", Doing: Working},
		},
	}
	for _, c := range cases {
		going := c.going
		if going == nil {
			going = never
		}
		real := c.real
		if real == nil {
			real = same
		}
		got := HolderIn(c.snap, style, c.place, real, going)
		if c.absent {
			if got.Held() {
				t.Errorf("%s: %+v", c.name, got)
			}
			continue
		}
		if got.Agent != c.want.Agent || got.Doing != c.want.Doing {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
		if c.name != "a machine that has not said" && got.Name != c.want.Name {
			t.Errorf("%s: name %q, want %q", c.name, got.Name, c.want.Name)
		}
	}
}

func TestAWindowsFolderIsReadAsTheMachineSpellsIt(t *testing.T) {
	snap := &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{workspace("w1", `C:\Users\me\app`, "")}, Panes: []coreapi.PaneInfo{
		pane("w1:p1", "w1", "claude", coreapi.StatusWorking, `C:\Users\me\app\src`),
	}}
	got := HolderIn(snap, rpath.Style{Windows: true}, Place{Top: "C:/Users/me/app"}, nil, nil)
	if got.Doing != Working {
		t.Fatalf("a Windows folder under its checkout's top, spelt with backslashes: %+v", got)
	}
}

// A turn is found by its own spelling: a leftover named through a link still holds the worktree.
func TestAnEndingTurnIsFoundThroughALink(t *testing.T) {
	got := HolderIn(&coreapi.Snapshot{}, rpath.Style{}, Place{Top: "/link/app"}, func(dir string) string {
		if dir == "/link/app" {
			return "/real/app"
		}
		return dir
	}, func(dir string) bool { return dir == "/real/app" })
	if got.Doing != Ending {
		t.Fatalf("a turn recorded under the real path, the write naming its link: %+v", got)
	}
}
