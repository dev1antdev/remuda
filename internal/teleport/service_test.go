package teleport

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/jobs"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/watch"
)

// fleet is a manager over one machine whose snapshots are snap, and a watcher that has read it.
func fleet(t *testing.T, snap *coreapi.Snapshot, api *corefake.API) (*machines.Manager, *watch.Watcher, *machines.Machine) {
	t.Helper()
	if api.Snapshot == nil {
		api.Snapshot = func() (*coreapi.Snapshot, error) { return snap, nil }
	}
	m := machines.NewManagerWith(t.TempDir(), nil, false, api, &corefake.Terminals{})
	mc, err := m.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	watcher := watch.New(m, events.NewBus())
	if _, err := watcher.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	return m, watcher, mc
}

// paneSnapshot is one agent pane in a workspace, the source of a move.
func paneSnapshot(dir string) *coreapi.Snapshot {
	return &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "app", ActiveTabID: "w1:t1", Folder: dir}},
		Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Label: "1", Number: 1}},
		Panes: []coreapi.PaneInfo{{
			PaneID: "w1:p1", TabID: "w1:t1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusIdle, CWD: dir,
		}},
	}
}

// A move refuses what it cannot do, each refusal tagged with the code the API gives it.
func TestTeleportRefusals(t *testing.T) {
	m, watcher, mc := fleet(t, paneSnapshot(t.TempDir()), &corefake.API{})
	runner := jobs.New(events.NewBus())
	newService := func() *Service {
		return &Service{Machines: m, Watch: watcher, Jobs: runner,
			FirstPrompt: func(coreapi.API, events.PaneRef, string, string) error { return nil }}
	}
	for name, c := range map[string]struct {
		service *Service
		req     Request
		want    error
	}{
		"no job runner":   {&Service{Machines: m, Watch: watcher}, Request{Pane: "w1:p1", Target: machines.LocalID, Folder: "/w/app", Agent: "claude"}, ErrNoRunner},
		"relative folder": {newService(), Request{Pane: "w1:p1", Target: machines.LocalID, Folder: "w/app", Agent: "claude"}, ErrInvalid},
		"no such pane":    {newService(), Request{Pane: "w1:p9", Target: machines.LocalID, Folder: "/w/app", Agent: "claude"}, ErrNotFound},
		"no such target":  {newService(), Request{Pane: "w1:p1", Target: "nope", Folder: "/w/app", Agent: "claude"}, ErrNotFound},
	} {
		if _, err := c.service.Move(mc, c.req); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", name, err, c.want)
		}
	}
	held := newService()
	held.HerdrMayRun = func(string) string { return "herdr runs there" }
	if _, err := held.Move(mc, Request{Pane: "w1:p1", Target: machines.LocalID, Folder: "/w/app", Agent: "claude"}); !isHeld(err) {
		t.Errorf("herdr on the source: %v", err)
	}
	base := newService()
	if _, err := base.Targets(mc, "w1:p9"); !errors.Is(err, ErrNotFound) {
		t.Errorf("targets of no pane: %v", err)
	}
	if _, err := base.Targets(mc, "w1:p1"); !errors.Is(err, ErrInvalid) {
		t.Errorf("a folder outside git: %v", err)
	}
}

func isHeld(err error) bool {
	var held *HeldError
	return errors.As(err, &held)
}

// A finished result is kept Keep after its move ended and is gone after it.
func TestTeleportResultKeptForKeep(t *testing.T) {
	service := &Service{}
	now := time.Unix(1_800_000_000, 0)
	service.now = func() time.Time { return now }
	service.results.Store("done", &entry{result: Result{Machine: "gog", Pane: "w2:p2"}, ended: now})
	if _, ok := service.Result("nope"); ok {
		t.Fatal("an unknown job has a result")
	}
	if result, ok := service.Result("done"); !ok || result.Machine != "gog" || result.Pane != "w2:p2" {
		t.Fatalf("the result before Keep: %+v %v", result, ok)
	}
	now = now.Add(Keep)
	if _, ok := service.Result("done"); !ok {
		t.Fatal("a result at exactly Keep is gone")
	}
	now = now.Add(time.Second)
	if _, ok := service.Result("done"); ok {
		t.Fatal("a result past Keep is kept")
	}
}

// A move carries the work into a fresh worktree on the machine, starts the agent there and hands it the Preamble.
func TestMoveLandsTheWorkAndStartsTheAgent(t *testing.T) {
	needGit(t)
	_, source, target := clones(t)
	working(t, source)
	home := t.TempDir()
	t.Setenv("HOME", home)
	landed := filepath.Join(home, ".herdr", "worktrees", "app", "feature-x")

	snap := paneSnapshot(source)
	snap.Workspaces = append(snap.Workspaces, coreapi.WorkspaceInfo{WorkspaceID: "w2", Label: "feature/x", ActiveTabID: "w2:t1", Folder: landed})
	snap.Tabs = append(snap.Tabs, coreapi.TabInfo{TabID: "w2:t1", WorkspaceID: "w2", Label: "1", Number: 1})
	api := &corefake.API{
		TabCreateF: func(workspaceID, label string) (*coreapi.TabCreateResult, error) {
			return &coreapi.TabCreateResult{
				Tab:      coreapi.TabInfo{TabID: "w2:t2", WorkspaceID: workspaceID},
				RootPane: coreapi.PaneInfo{PaneID: "w2:p2", TabID: "w2:t2", WorkspaceID: workspaceID, Agent: "claude"},
			}, nil
		},
		AgentStartWithF: func(paneID, kind, name string, args []string, _ time.Duration) error { return nil },
	}
	m, watcher, mc := fleet(t, snap, api)
	runner := jobs.New(events.NewBus())
	prompts := make(chan string, 1)
	service := &Service{Machines: m, Watch: watcher, Jobs: runner,
		FirstPrompt: func(client coreapi.API, ref events.PaneRef, prompt, place string) error {
			prompts <- prompt
			return nil
		},
	}
	job, err := service.Move(mc, Request{Pane: "w1:p1", Target: machines.LocalID, Folder: target, Agent: "claude", Start: sessions.Start{}})
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Minute)
	for {
		done, ok := runner.Get(job)
		if !ok {
			t.Fatalf("the job %s is gone", job)
		}
		if done.Done {
			if !done.OK {
				t.Fatalf("the move failed: %s\n%s", done.Error, done.Output)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the move did not end: %s", done.Output)
		}
		time.Sleep(20 * time.Millisecond)
	}
	result, ok := service.Result(job)
	if !ok || result.Dir != landed || result.Branch != "feature/x" || result.Pane != "w2:p2" {
		t.Fatalf("the result: %+v %v, want %s on feature/x in w2:p2", result, ok, landed)
	}
	if _, err := os.Stat(filepath.Join(landed, "staged.txt")); err != nil {
		t.Errorf("the staged file did not land: %v", err)
	}
	select {
	case prompt := <-prompts:
		if !strings.HasPrefix(prompt, "# This work moved here from ") || !strings.Contains(prompt, "feature/x") {
			t.Errorf("the first prompt: %q", prompt)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("the first prompt never came")
	}
}
