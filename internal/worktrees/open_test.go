package worktrees

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/push"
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
		Repos: repos.Open(dir), Watch: watcher, Input: sessions.NewInput(m, watcher), Creations: NewCreations(),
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

// detachedTree is a linked worktree of the repository standing on no branch, a checkout a create's fake can hand back.
func detachedTree(t *testing.T, root string) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "tree")
	gitIn(t, root, "worktree", "add", "-q", "--detach", dir)
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real
	}
	return dir
}

// waitFor waits until cond holds, failing the test after five seconds.
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// notifies records what a create told the person.
type notifies struct {
	mu   sync.Mutex
	list []push.Payload
}

func (n *notifies) add(p push.Payload) {
	n.mu.Lock()
	n.list = append(n.list, p)
	n.mu.Unlock()
}

func (n *notifies) all() []push.Payload {
	n.mu.Lock()
	defer n.mu.Unlock()
	return append([]push.Payload(nil), n.list...)
}

// created is the core's answer for a new worktree: workspace w9, its pane and the checkout at path.
func created(path, branch string) *coreapi.WorktreeCreateResult {
	var res coreapi.WorktreeCreateResult
	res.Workspace = coreapi.WorkspaceInfo{WorkspaceID: "w9", Label: branch, ActiveTabID: "w9:t1"}
	res.RootPane = coreapi.PaneInfo{PaneID: "w9:p1", WorkspaceID: "w9", TabID: "w9:t1"}
	res.Worktree.Path, res.Worktree.Branch = path, branch
	return &res
}

// shellAPI is a fake whose panes are shells at their prompt that read a setup's end line when it ended.
func shellAPI(path, branch string) *corefake.API {
	return &corefake.API{
		WorktreeCreateF: func(workspaceID, b, base, label string) (*coreapi.WorktreeCreateResult, error) {
			return created(path, branch), nil
		},
		PaneAtPromptF: func(string) (bool, error) { return true, nil },
		PaneReadF:     func(string) (string, error) { return "$ ", nil },
		PaneSendTextF: func(string, string) error { return nil },
		PaneSendKeysF: func(string, []string) error { return nil },
		PaneRecentF:   func(string, int) (string, bool, error) { return SetupFinished + "\n", true, nil },
		AgentStartF:   func(string, string) error { return nil },
	}
}

// The setup goes with an agent: first when the project waits for it, in a tab otherwise, nowhere without one.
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
func TestStartRefusals(t *testing.T) {
	svc, mc := service(t, &coreapi.Snapshot{}, &corefake.API{})
	for name, c := range map[string]struct {
		req  Request
		want error
	}{
		"unknown agent": {Request{Agent: "nope"}, ErrInvalid},
		"no workspace":  {Request{Agent: "claude"}, ErrInvalid},
		"no repository": {Request{Agent: "claude", Workspace: "w1", Root: filepath.Join(t.TempDir(), "nope")}, ErrUnreachable},
	} {
		if _, err := svc.Start(mc, nil, c.req); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", name, err, c.want)
		}
	}
	root := repo(t)
	if _, err := svc.Start(mc, nil, Request{Agent: "", Workspace: "w1", Root: root}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a create without a branch: %v", err)
	}
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi", SetupWhen: "ask"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Start(mc, nil, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("a setup left unchosen: %v", err)
	}
}

// A branch the checkout already stands on is answered as open, its pane the person's: nothing is created, nothing is
// started there, and no creation is kept.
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
	out, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "fix", Pick: Pick{Kind: "branch", Branch: "fix"}})
	if err != nil {
		t.Fatal(err)
	}
	if !out.Opened || out.ID != "w2" || out.Pane != "w2:p1" || out.Path != worktree || out.Branch != "fix" || out.Creation != "" {
		t.Fatalf("the open answer: %+v", out)
	}
	if got := svc.Creations.Of(mc.ID()); len(got) != 0 {
		t.Fatalf("an opened checkout kept a creation: %+v", got)
	}
}

// A create the machine does not have open is accepted at once, carried out in the background, and leaves no trace and
// no notice once it succeeds with nothing to warn of.
func TestBackgroundCreateRunsWithoutBlocking(t *testing.T) {
	root := repo(t)
	dir := detachedTree(t, root)
	var mu sync.Mutex
	var branches []string
	api := shellAPI(dir, "feature")
	api.WorktreeCreateF = func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
		mu.Lock()
		branches = append(branches, branch)
		mu.Unlock()
		return created(dir, branch), nil
	}
	svc, mc := service(t, paneSnapshot(root), api)
	notes := &notifies{}
	svc.Notify = notes.add
	out, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	if out.Creation == "" || out.Opened || out.Branch != "feature" {
		t.Fatalf("the accepted answer: %+v", out)
	}
	waitFor(t, "the creation to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	mu.Lock()
	defer mu.Unlock()
	if len(branches) != 1 || branches[0] != "feature" {
		t.Fatalf("the checkouts made: %v", branches)
	}
	if got := notes.all(); len(got) != 0 {
		t.Fatalf("a quiet create notified: %+v", got)
	}
}

// A checkout that fails stays as a failed creation on its step with git's words, notifies once, and refuses another
// create of the same branch until it is dismissed.
func TestAFailedCheckoutStaysWithItsReason(t *testing.T) {
	root := repo(t)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			return nil, errors.New("git worktree add: fatal: invalid reference: nope")
		},
	}
	svc, mc := service(t, paneSnapshot(root), api)
	notes := &notifies{}
	svc.Notify = notes.add
	req := Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Base: "no-such-base", Pick: Pick{Kind: "new"}}
	out, err := svc.Start(mc, api, req)
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the creation to fail", func() bool {
		got := svc.Creations.Of(mc.ID())
		return len(got) == 1 && got[0].Failed
	})
	got := svc.Creations.Of(mc.ID())[0]
	if got.Step != StepCheckout || !strings.Contains(got.Error, "invalid reference: nope") {
		t.Fatalf("the failed record: %+v", got)
	}
	all := notes.all()
	if len(all) != 1 || all[0].Tag != "worktree|"+out.Creation || !strings.Contains(all[0].Body, "checkout: git worktree add") || !strings.Contains(all[0].Title, "was not made") {
		t.Fatalf("the failure's notice: %+v", all)
	}
	if _, err := svc.Start(mc, api, req); !errors.Is(err, ErrBusy) {
		t.Fatalf("a second create of the failed branch: %v", err)
	}
}

// Retry is the create made again from a fresh read: a checkout of the branch already standing there — whoever made
// it — is opened as it stands, with no .worktreeinclude copy, no setup and a warning that says so, and no second
// worktree or branch is made.
func TestRetryOverACheckoutMadeOutsideOpensItAsItStands(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, ".gitignore"), ".env\n")
	write(t, filepath.Join(root, ".env"), "TOKEN=1\n")
	write(t, filepath.Join(root, ".worktreeinclude"), ".env\n")
	gitIn(t, root, "add", "-A")
	gitIn(t, root, "commit", "-qm", "include")

	dir := filepath.Join(t.TempDir(), "feature")
	var creates int
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			creates++
			if creates == 1 {
				return nil, errors.New("git worktree add: boom")
			}
			t.Error("Retry made a worktree again")
			return nil, errors.New("unexpected")
		},
		WorktreeOpenF: func(workspaceID, path, label string) (*coreapi.WorktreeCreateResult, error) {
			return created(path, "feature"), nil
		},
		PaneAtPromptF: func(string) (bool, error) { return true, nil },
		PaneReadF:     func(string) (string, error) { return "$ ", nil },
		PaneSendTextF: func(pane, text string) error { t.Errorf("a setup was typed into %s: %q", pane, text); return nil },
		PaneSendKeysF: func(string, []string) error { return nil },
		AgentStartF:   func(string, string) error { t.Error("an agent was started"); return nil },
		PaneRecentF:   func(string, int) (string, bool, error) { return SetupFinished + "\n", true, nil },
	}
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi"}); err != nil {
		t.Fatal(err)
	}
	notes := &notifies{}
	svc.Notify = notes.add
	out, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Setup: "run", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the first create to fail", func() bool {
		got := svc.Creations.Of(mc.ID())
		return len(got) == 1 && got[0].Failed
	})
	// the person makes the checkout by hand, outside remuda
	gitIn(t, root, "worktree", "add", "-q", "-b", "feature", dir)
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real
	}
	if err := svc.Retry(mc, api, out.Creation); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the retry to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	all := notes.all()
	if len(all) != 2 {
		t.Fatalf("the notices: %+v", all)
	}
	if !strings.Contains(all[1].Body, "was there already") || strings.Contains(all[1].Body, "did not start") {
		t.Fatalf("the retry's notice: %+v", all[1])
	}
	if _, err := os.Stat(filepath.Join(dir, ".env")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf(".worktreeinclude files were copied into a checkout Retry did not make: %v", err)
	}
	if creates != 1 {
		t.Errorf("the checkout was made %d times", creates)
	}
}

// Retry when the checkout never came is the create made again: the checkout is made, and the files and the setup run
// as a first create would.
func TestRetryRepeatsTheCreateWhenTheCheckoutNeverCame(t *testing.T) {
	root := repo(t)
	write(t, filepath.Join(root, ".gitignore"), ".env\n")
	write(t, filepath.Join(root, ".env"), "TOKEN=1\n")
	write(t, filepath.Join(root, ".worktreeinclude"), ".env\n")
	gitIn(t, root, "add", "-A")
	gitIn(t, root, "commit", "-qm", "include")
	dir := detachedTree(t, root)
	var creates int
	typed := make(chan string, 4)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			creates++
			if creates == 1 {
				return nil, errors.New("git worktree add: boom")
			}
			return created(dir, branch), nil
		},
		PaneAtPromptF: func(string) (bool, error) { return true, nil },
		PaneReadF:     func(string) (string, error) { return "$ ", nil },
		PaneSendTextF: func(pane, text string) error {
			typed <- pane
			return nil
		},
		PaneSendKeysF: func(string, []string) error { return nil },
		PaneRecentF:   func(string, int) (string, bool, error) { return SetupFinished + "\n", true, nil },
	}
	oldPoll := SetupPoll
	SetupPoll = time.Millisecond
	t.Cleanup(func() { SetupPoll = oldPoll })
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi"}); err != nil {
		t.Fatal(err)
	}
	notes := &notifies{}
	svc.Notify = notes.add
	out, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the first create to fail", func() bool {
		got := svc.Creations.Of(mc.ID())
		return len(got) == 1 && got[0].Failed
	})
	if err := svc.Retry(mc, api, out.Creation); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the retry to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	if creates != 2 {
		t.Errorf("WorktreeCreate called %d times, want 2", creates)
	}
	if _, err := os.Stat(filepath.Join(dir, ".env")); err != nil {
		t.Errorf(".worktreeinclude files were not copied on the retry: %v", err)
	}
	select {
	case pane := <-typed:
		if pane != "w9:p1" {
			t.Errorf("the setup was typed into %q", pane)
		}
	case <-time.After(5 * time.Second):
		t.Error("the setup was not typed on the retry")
	}
	if all := notes.all(); len(all) != 1 || strings.Contains(all[0].Body, "was there already") {
		t.Errorf("the notices: %+v", all)
	}
}

// Retry of a failed create whose checkout turned out to be open as a workspace already starts nothing there.
func TestRetryWhenTheWorkspaceIsOpenAlreadyStartsNothing(t *testing.T) {
	root := repo(t)
	dir := filepath.Join(t.TempDir(), "feature")
	var creates int
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			creates++
			return nil, errors.New("git worktree add: boom")
		},
		WorktreeOpenF: func(workspaceID, path, label string) (*coreapi.WorktreeCreateResult, error) {
			res := created(path, "feature")
			res.AlreadyOpen = true
			return res, nil
		},
		PaneSendTextF: func(string, string) error { t.Error("a setup was typed"); return nil },
		PaneSendKeysF: func(string, []string) error { return nil },
		AgentStartF:   func(string, string) error { t.Error("an agent was started"); return nil },
	}
	svc, mc := service(t, paneSnapshot(root), api)
	notes := &notifies{}
	svc.Notify = notes.add
	out, err := svc.Start(mc, api, Request{Agent: "claude", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the first create to fail", func() bool {
		got := svc.Creations.Of(mc.ID())
		return len(got) == 1 && got[0].Failed
	})
	gitIn(t, root, "worktree", "add", "-q", "-b", "feature", dir)
	if err := svc.Retry(mc, api, out.Creation); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the retry to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	if got := notes.all(); len(got) != 1 {
		t.Errorf("an already-open checkout notified: %+v", got)
	}
	if creates != 1 {
		t.Errorf("WorktreeCreate called %d times, want 1", creates)
	}
}

// Retry answers for a failed record only, and one the repository cannot be read on keeps its record.
func TestRetryRefusals(t *testing.T) {
	root := repo(t)
	gate := make(chan struct{})
	blocked := make(chan struct{}, 1)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			blocked <- struct{}{}
			<-gate
			return created(root, branch), nil
		},
	}
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}}); err != nil {
		t.Fatal(err)
	}
	<-blocked
	id := svc.Creations.Of(mc.ID())[0].ID
	if err := svc.Retry(mc, api, id); !errors.Is(err, ErrBusy) {
		t.Errorf("Retry of a record still going: %v", err)
	}
	if err := svc.Retry(mc, api, "nope"); !errors.Is(err, ErrNotFound) {
		t.Errorf("Retry of an unknown record: %v", err)
	}
	close(gate)
	waitFor(t, "the create to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })

	// a repository that cannot be read refuses the Retry and leaves the failed record where it is
	gone := repo(t)
	api2 := &corefake.API{WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
		return nil, errors.New("git worktree add: boom")
	}}
	svc2, mc2 := service(t, paneSnapshot(gone), api2)
	out, err := svc2.Start(mc2, api2, Request{Agent: "", Workspace: "w1", Root: gone, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the create to fail", func() bool {
		got := svc2.Creations.Of(mc2.ID())
		return len(got) == 1 && got[0].Failed
	})
	if err := os.RemoveAll(gone); err != nil {
		t.Fatal(err)
	}
	if err := svc2.Retry(mc2, api2, out.Creation); !errors.Is(err, ErrUnreachable) {
		t.Fatalf("Retry on a repository that is gone: %v", err)
	}
	if got := svc2.Creations.Of(mc2.ID()); len(got) != 1 || !got[0].Failed {
		t.Fatalf("the record after a refused Retry: %+v", got)
	}
}

// With an agent and a setup that does not wait, the agent starts in the checkout while the setup runs in a Setup tab;
// the creation keeps the setup step until its end line, and a setup that ends with a non-zero code is a warning.
func TestASetupThatDoesNotWaitRunsInATab(t *testing.T) {
	root := repo(t)
	dir := detachedTree(t, root)
	started := make(chan string, 1)
	typed := make(chan string, 4)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			return created(dir, branch), nil
		},
		TabCreateInF: func(workspaceID, label, cwd string, env map[string]string) (*coreapi.TabCreateResult, error) {
			if workspaceID != "w9" || label != "Setup" || cwd != dir {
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
			typed <- paneID
			return nil
		},
		PaneSendKeysF: func(string, []string) error { return nil },
		PaneRecentF: func(paneID string, n int) (string, bool, error) {
			if paneID == "w9:p2" {
				return "Setup failed (exit 2).\n", true, nil
			}
			return "running\n", true, nil
		},
	}
	oldPoll := SetupPoll
	SetupPoll = time.Millisecond
	t.Cleanup(func() { SetupPoll = oldPoll })
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi"}); err != nil {
		t.Fatal(err)
	}
	notes := &notifies{}
	svc.Notify = notes.add
	if _, err := svc.Start(mc, api, Request{Agent: "claude", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}}); err != nil {
		t.Fatal(err)
	}
	if pane := <-started; pane != "w9:p1" {
		t.Errorf("the agent started in %q", pane)
	}
	select {
	case pane := <-typed:
		if pane != "w9:p2" {
			t.Errorf("the setup line went to %q, want the Setup tab's pane", pane)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the setup ran in no tab")
	}
	waitFor(t, "the tab's setup to be seen to end", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	all := notes.all()
	if len(all) != 1 || !strings.Contains(all[0].Body, "The setup ended with exit 2") {
		t.Fatalf("the notices: %+v", all)
	}
}

// Setup first with no agent keeps the creation on its setup step until the setup's end line, and says nothing when it
// succeeds.
func TestAFirstSetupWithoutAnAgentKeepsItsStepUntilItEnds(t *testing.T) {
	root := repo(t)
	dir := detachedTree(t, root)
	var ended atomic.Bool
	typed := make(chan string, 2)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			return created(dir, branch), nil
		},
		PaneAtPromptF: func(string) (bool, error) { return true, nil },
		PaneReadF:     func(string) (string, error) { return "$ ", nil },
		PaneSendTextF: func(paneID, text string) error {
			typed <- paneID
			return nil
		},
		PaneSendKeysF: func(string, []string) error { return nil },
		PaneRecentF: func(string, int) (string, bool, error) {
			if ended.Load() {
				return SetupFinished + "\n", true, nil
			}
			return "running\n", true, nil
		},
	}
	oldPoll := SetupPoll
	SetupPoll = time.Millisecond
	t.Cleanup(func() { SetupPoll = oldPoll })
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Repos.Put(mc.ID(), root, repos.Settings{Setup: "echo hi"}); err != nil {
		t.Fatal(err)
	}
	notes := &notifies{}
	svc.Notify = notes.add
	if _, err := svc.Start(mc, api, Request{Agent: "shell", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}}); err != nil {
		t.Fatal(err)
	}
	select {
	case pane := <-typed:
		if pane != "w9:p1" {
			t.Errorf("the setup line went to %q", pane)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the setup was never typed")
	}
	waitFor(t, "the creation to be on its setup step with its workspace noted", func() bool {
		got := svc.Creations.Of(mc.ID())
		return len(got) == 1 && got[0].Step == StepSetup && got[0].Workspace == "w9"
	})
	ended.Store(true)
	waitFor(t, "the creation to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	if got := notes.all(); len(got) != 0 {
		t.Fatalf("a successful setup notified: %+v", got)
	}
}

// An agent that does not start is a warning, and the creation ends with the workspace it opened.
func TestAWarningWhenTheAgentDidNotStart(t *testing.T) {
	root := repo(t)
	dir := detachedTree(t, root)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			return created(dir, branch), nil
		},
		AgentStartF: func(string, string) error { return errors.New("boom") },
	}
	svc, mc := service(t, paneSnapshot(root), api)
	notes := &notifies{}
	svc.Notify = notes.add
	out, err := svc.Start(mc, api, Request{Agent: "claude", Workspace: "w1", Root: root, Branch: "feature", Pick: Pick{Kind: "new"}})
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the creation to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	all := notes.all()
	if len(all) != 1 || all[0].Tag != "worktree|"+out.Creation || !strings.Contains(all[0].Body, "The agent did not start: boom") || !strings.Contains(all[0].Title, "not everything went through") {
		t.Fatalf("the warning: %+v", all)
	}
}

// Two creates in one repository do not fetch or check out side by side: the second waits on its queue until the
// first's checkout is done.
func TestARepositorysCreatesRunOneAtATime(t *testing.T) {
	root := repo(t)
	dirs := map[string]string{"a": detachedTree(t, root), "b": detachedTree(t, root)}
	gate := make(chan struct{})
	entered := make(chan string, 2)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			entered <- branch
			if branch == "a" {
				<-gate
			}
			return created(dirs[branch], branch), nil
		},
	}
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "a", Pick: Pick{Kind: "new"}}); err != nil {
		t.Fatal(err)
	}
	select {
	case branch := <-entered:
		if branch != "a" {
			t.Fatalf("the first checkout was %q", branch)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the first create never reached its checkout")
	}
	if _, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "b", Pick: Pick{Kind: "new"}}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the second create to wait in the queue", func() bool {
		for _, c := range svc.Creations.Of(mc.ID()) {
			if c.Branch == "b" && c.Step == StepQueued {
				return true
			}
		}
		return false
	})
	select {
	case branch := <-entered:
		t.Fatalf("the checkout of %q ran beside the first", branch)
	case <-time.After(50 * time.Millisecond):
	}
	close(gate)
	waitFor(t, "both creates to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
}

// A create that waited in the queue works out its plan again under the repository's lock: a branch no longer checked
// out in the place the queued plan saw is checked out anew, and the old path is never opened.
func TestAPlanIsWorkedOutAgainUnderTheLock(t *testing.T) {
	root := repo(t)
	dirP := filepath.Join(t.TempDir(), "p")
	gitIn(t, root, "worktree", "add", "-q", "-b", "b", dirP)
	dirA, dirB := detachedTree(t, root), detachedTree(t, root)
	gate := make(chan struct{})
	entered := make(chan struct{}, 1)
	var mu sync.Mutex
	type makeCall struct{ branch, base string }
	var made []makeCall
	var opened []string
	started := make(chan string, 2)
	api := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			if branch == "a" {
				entered <- struct{}{}
				<-gate
				return created(dirA, branch), nil
			}
			mu.Lock()
			made = append(made, makeCall{branch, base})
			mu.Unlock()
			return created(dirB, branch), nil
		},
		WorktreeOpenF: func(workspaceID, path, label string) (*coreapi.WorktreeCreateResult, error) {
			mu.Lock()
			opened = append(opened, path)
			mu.Unlock()
			return created(dirP, "b"), nil
		},
		AgentStartF: func(paneID, kind string) error {
			started <- paneID
			return nil
		},
	}
	svc, mc := service(t, paneSnapshot(root), api)
	if _, err := svc.Start(mc, api, Request{Agent: "", Workspace: "w1", Root: root, Branch: "a", Pick: Pick{Kind: "new"}}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the first create never reached its checkout")
	}
	// b is checked out in dirP when the second create starts: its plan is open, and it waits in the queue
	if _, err := svc.Start(mc, api, Request{Agent: "claude", Workspace: "w1", Root: root, Branch: "b", Pick: Pick{Kind: "branch", Branch: "b"}}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the second create to wait in the queue", func() bool {
		for _, c := range svc.Creations.Of(mc.ID()) {
			if c.Branch == "b" && c.Step == StepQueued {
				return true
			}
		}
		return false
	})
	// meanwhile the branch is no longer checked out anywhere
	gitIn(t, dirP, "checkout", "-q", "--detach")
	close(gate)
	waitFor(t, "both creates to finish", func() bool { return len(svc.Creations.Of(mc.ID())) == 0 })
	mu.Lock()
	defer mu.Unlock()
	if len(opened) != 0 {
		t.Fatalf("WorktreeOpen opened a stale path: %v", opened)
	}
	found := false
	for _, c := range made {
		if c.branch == "b" {
			found = true
			if c.base != "" {
				t.Errorf("b was checked out with base %q, want a local branch as it is", c.base)
			}
		}
	}
	if !found {
		t.Fatalf("b was not checked out anew: %v", made)
	}
	select {
	case pane := <-started:
		if pane != "w9:p1" {
			t.Errorf("the agent started in %q", pane)
		}
	case <-time.After(5 * time.Second):
		t.Error("the agent did not start")
	}
	if extra := len(started); extra != 0 {
		t.Errorf("%d agents started, want one", extra)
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
