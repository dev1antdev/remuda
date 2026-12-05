package tasks

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/watch"
)

// TestTwoStartsMakeOneWorktreeAndOneAgent: a queue's start and a person's press of Start on one card are one after the
// other; the second sees the first's run and makes nothing of its own.
func TestTwoStartsMakeOneWorktreeAndOneAgent(t *testing.T) {
	st := open(t)
	project, _ := st.CreateProject("Work", 0)
	task, _ := st.Create(project.ID, Patch{Title: str("Fix it")})

	var creates, starts atomic.Int32
	dir := t.TempDir()
	fake := &corefake.API{
		WorktreeCreateF: func(workspaceID, branch, base, label string) (*coreapi.WorktreeCreateResult, error) {
			creates.Add(1)
			time.Sleep(50 * time.Millisecond) // the second start arrives while this one is inside
			res := &coreapi.WorktreeCreateResult{}
			res.Workspace.WorkspaceID = "ws-new"
			res.RootPane.PaneID = "pane-1"
			res.Worktree.Path = dir
			res.Worktree.Branch = "task-1-fix"
			return res, nil
		},
		AgentStartF: func(paneID, kind string) error {
			starts.Add(1)
			return nil
		},
		Snapshot: func() (*coreapi.Snapshot, error) { return &coreapi.Snapshot{}, nil },
	}
	fleet := machines.NewManagerWith(t.TempDir(), nil, false, fake, nil)
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	watcher := watch.New(fleet, nil)
	launcher := &Launcher{Store: st, Input: sessions.NewInput(fleet, watcher), Watch: watcher}
	req := StartRequest{Workspace: "ws", Branch: "task-1-fix", Agent: "claude"}

	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := launcher.Start(mc, fake, task, req)
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	var started, refused int
	for err := range results {
		switch {
		case err == nil:
			started++
		case errors.Is(err, ErrAlreadyStarted):
			refused++
		default:
			t.Fatalf("a start: %v", err)
		}
	}
	if started != 1 || refused != 1 {
		t.Fatalf("starts: %d started, %d refused", started, refused)
	}
	if creates.Load() != 1 || starts.Load() != 1 {
		t.Fatalf("worktrees %d, agents %d: want one of each", creates.Load(), starts.Load())
	}
	// the prompt's delivery runs in the background; let it finish before the store is closed
	time.Sleep(2200 * time.Millisecond)
}
