package worktrees

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/repos"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/watch"
)

// service is a create over one machine with snap as its snapshot, and a watcher that has read it.
func service(t *testing.T, snap *coreapi.Snapshot, api *corefake.API) (*Service, *machines.Machine) {
	t.Helper()
	dir := t.TempDir()
	if api.Snapshot == nil {
		api.Snapshot = func() (*coreapi.Snapshot, error) { return snap, nil }
	}
	m := machines.NewManagerWith(dir, nil, false, api, &corefake.Terminals{})
	mc, err := m.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	watcher := watch.New(m, events.NewBus())
	if _, err := watcher.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	return &Service{
		Repos: repos.Open(dir), Watch: watcher, Input: sessions.NewInput(m, watcher),
		FirstPrompt: func(coreapi.API, events.PaneRef, string, string) error { return nil },
	}, mc
}

// repo is a git repository of one commit on main, its path as the machine spells it.
func repo(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "app")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	gitIn(t, real, "init", "-q", "-b", "main")
	write(t, filepath.Join(real, "app.txt"), "one\n")
	gitIn(t, real, "add", "-A")
	gitIn(t, real, "commit", "-qm", "one")
	return real
}

// Where a setup goes with an agent: first when the project waits for it, in a tab otherwise, nowhere without one.
func TestTheSetupAndAgentOrder(t *testing.T) {
	for _, c := range []struct {
		run, wait, agent, first, tab bool
	}{
		{false, false, false, false, false},
		{false, true, true, false, false},
		{true, false, false, true, false},
		{true, true, false, true, false},
		{true, true, true, true, false},
		{true, false, true, false, true},
	} {
		first, tab := order(c.run, c.wait, c.agent)
		if first != c.first || tab != c.tab {
			t.Errorf("order(%v, %v, %v) = %v, %v, want %v, %v", c.run, c.wait, c.agent, first, tab, c.first, c.tab)
		}
	}
}

// A create refuses what it cannot do before it reaches the machine.
func TestNewRefusals(t *testing.T) {
	svc, mc := service(t, &coreapi.Snapshot{}, &corefake.API{})
	for name, c := range map[string]struct {
		req  Request
		want error
	}{
		"unknown agent": {Request{Agent: "nope"}, ErrInvalid},
		"no workspace":  {Request{Agent: "claude"}, ErrInvalid},
		"no repository": {Request{Agent: "claude", Workspace: "w1", Root: filepath.Join(t.TempDir(), "nope")}, ErrUnreachable},
	} {
		if _, err := svc.New(mc, nil, c.req); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", name, err, c.want)
		}
	}
	root := repo(t)
	if _, err := svc.New(mc, nil, Request{Agent: "", Workspace: "w1", Root: root}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a create without a branch: %v", err)
	}
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi", SetupWhen: "ask"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.New(mc, nil, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a setup left unchosen: %v", err)
	}
}

// A branch the checkout already stands on is answered as open, its pane the person's: nothing is created and nothing
// is started there.
func TestAnOpenCheckoutIsAnsweredAsOpened(t *testing.T) {
	root := repo(t)
	worktree := filepath.Join(t.TempDir(), "fix")
	gitIn(t, root, "worktree", "add", "-q", "-b", "fix", worktree)
	if real, err := filepath.EvalSymlinks(worktree); err == nil {
		worktree = real
	}
	snap := &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{
			{WorkspaceID: "w1", Folder: root},
			{WorkspaceID: "w2", Label: "fix", ActiveTabID: "t1", Worktree: &coreapi.WorktreeInfo{CheckoutPath: worktree, IsLinkedWorktree: true}},
		},
		Panes: []coreapi.PaneInfo{{PaneID: "w2:p1", WorkspaceID: "w2", TabID: "t1", Focused: true}},
	}
	api := &corefake.API{WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
		t.Error("a checkout that stood open was created again")
		return nil, nil
	}}
	svc, mc := service(t, snap, api)
	out, err := svc.New(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "fix", Pick: Pick{Kind: "branch", Branch: "fix"}})
	if err != nil {
		t.Fatal(err)
	}
	if !out.Opened || out.ID != "w2" || out.Pane != "w2:p1" || out.Path != worktree || out.Branch != "fix" {
		t.Fatalf("the open answer: %+v", out)
	}
}

// A create herdr makes answers with the workspace, the checkout and the action, and starts nothing without an agent.
func TestNewCreatesTheCheckout(t *testing.T) {
	root := repo(t)
	path := filepath.Join(t.TempDir(), "feature")
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	api := &corefake.API{WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
		if branch != "feature" || workspaceID != "w1" {
			t.Errorf("created %q in %q", branch, workspaceID)
		}
		var res coreapi.WorktreeCreateResult
		res.Workspace = coreapi.WorkspaceInfo{WorkspaceID: "w9", Label: "feature"}
		res.RootPane = coreapi.PaneInfo{PaneID: "w9:p1", WorkspaceID: "w9"}
		res.Worktree.Path, res.Worktree.Branch = path, "feature"
		return &res, nil
	}}
	svc, mc := service(t, paneSnapshot(root), api)
	out, err := svc.New(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	if out.Opened || out.ID != "w9" || out.Pane != "w9:p1" || out.Path != path || out.Branch != "feature" || out.Action != "new" {
		t.Fatalf("the created answer: %+v", out)
	}
	if out.Setup != "" || out.AgentError != "" || out.SetupError != "" {
		t.Fatalf("a create with no agent ran something: %+v", out)
	}
}

// With an agent and a setup that does not wait, the agent starts in the checkout while the setup runs in a Setup tab.
func TestASetupThatDoesNotWaitRunsInATab(t *testing.T) {
	root := repo(t)
	path := filepath.Join(t.TempDir(), "feature")
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	typed := make(chan string, 1)
	started := make(chan string, 1)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			var res coreapi.WorktreeCreateResult
			res.Workspace = coreapi.WorkspaceInfo{WorkspaceID: "w9", Label: "feature"}
			res.RootPane = coreapi.PaneInfo{PaneID: "w9:p1", WorkspaceID: "w9"}
			res.Worktree.Path, res.Worktree.Branch = path, "feature"
			return &res, nil
		},
		TabCreateInF: func(workspaceID, label, cwd string, env map[string]string) (*coreapi.TabCreateResult, error) {
			if workspaceID != "w9" || label != "Setup" || cwd != path {
				t.Errorf("the setup tab: %q %q %q", workspaceID, label, cwd)
			}
			return &coreapi.TabCreateResult{Tab: coreapi.TabInfo{TabID: "w9:t2", WorkspaceID: "w9"}, RootPane: coreapi.PaneInfo{PaneID: "w9:p2", WorkspaceID: "w9"}}, nil
		},
		AgentStartF: func(paneID, kind string) error {
			started <- paneID
			return nil
		},
		PaneAtPromptF: func(string) (bool, error) { return true, nil },
		PaneReadF:     func(string) (string, error) { return "$ ", nil },
		PaneSendTextF: func(paneID, text string) error {
			typed <- text
			return nil
		},
		PaneSendKeysF: func(string, []string) error { return nil },
	}
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi"}); err != nil {
		t.Fatal(err)
	}
	out, err := svc.New(mc, api, Request{Agent: "claude", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	if out.Setup != "tab" || out.AgentError != "" {
		t.Fatalf("the answer: %+v", out)
	}
	if pane := <-started; pane != "w9:p1" {
		t.Errorf("the agent started in %q", pane)
	}
	select {
	case line := <-typed:
		if line == "" {
			t.Error("the setup tab got an empty line")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the setup ran in no tab")
	}
}

// paneSnapshot is one workspace standing on the folder, as a create branches off it.
func paneSnapshot(dir string) *coreapi.Snapshot {
	return &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "app", ActiveTabID: "w1:t1", Folder: dir}},
		Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Label: "1", Number: 1}},
		Panes:      []coreapi.PaneInfo{{PaneID: "w1:p1", WorkspaceID: "w1", TabID: "w1:t1", CWD: dir}},
	}
}
