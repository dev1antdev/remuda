package server

import (
	"encoding/json"
	"github.com/dev1antdev/remuda/internal/checkout"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/core/coretest"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/repos"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/undo"
	"github.com/dev1antdev/remuda/internal/watch"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// coreSays asks a machine's snapshot until it says what want looks for: the adapter's mirror takes a write at once,
// and a fresh fill may land beside it a moment later.
func coreSays(t *testing.T, client coreapi.API, want func(*coreapi.Snapshot) bool) *coreapi.Snapshot {
	t.Helper()
	for start := time.Now(); ; time.Sleep(50 * time.Millisecond) {
		snap, err := client.SessionSnapshot()
		if err == nil && want(snap) {
			return snap
		}
		if time.Since(start) > 10*time.Second {
			t.Fatalf("the machine never said it: %+v %v", snap, err)
		}
	}
}

// worktreeServer is a throwaway core with a repository of one commit in its HOME, a workspace on its main checkout,
// and the server's worktree routes over them.
func worktreeServer(t *testing.T) (*Server, *http.ServeMux, coreapi.API, *machines.Machine, string, string) {
	t.Helper()
	coretest.Server(t).Use(t)
	home, err := os.UserHomeDir() // the throwaway core's own
	if err != nil {
		t.Fatal(err)
	}
	if real, err := filepath.EvalSymlinks(home); err == nil && real != home {
		home = real
		t.Setenv("HOME", home) // the core's terminals and git name the real folder, and a temp one may be behind a link
	}
	repo := filepath.Join(home, "code", "app")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"init", "-q", "-b", "main"}, {"commit", "-q", "--allow-empty", "-m", "one"}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@example.com", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@example.com")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	state := t.TempDir()
	fleet := machines.NewManager(state, nil, false)
	t.Cleanup(fleet.Close)
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	client, _, err := mc.Ready()
	if err != nil {
		t.Fatal(err)
	}
	main, err := client.WorkspaceCreate(repo, "app")
	if err != nil {
		t.Fatal(err)
	}
	workspace := main.Workspace.WorkspaceID
	coreSays(t, client, func(snap *coreapi.Snapshot) bool { return snap.Workspace(workspace) != nil })
	watcher := watch.New(fleet, events.NewBus())
	s := &Server{Machines: fleet, Watch: watcher, Input: sessions.NewInput(fleet, watcher), Repos: repos.Open(state), Creations: worktrees.NewCreations()}
	api := http.NewServeMux()
	s.worktreeRoutes(api)
	s.sessionRoutes(api)
	return s, api, client, mc, repo, workspace
}

// A branch checked out in a workspace the watcher has not read yet: the core's worktree.open answers that workspace
// (already open), the background create ends without starting anything in its pane, which the person uses, and the
// creation is forgotten.
func TestOpeningACheckoutTheCoreHasOpenAlreadyStartsNothingThere(t *testing.T) {
	s, api, client, mc, repo, mainWS := worktreeServer(t)
	made, err := client.WorktreeCreateAt(mainWS, "feat-x", "", "x", "")
	if err != nil {
		t.Fatal(err)
	}
	body := `{"machine":"local","workspace":"` + mainWS + `","root":"` + repo + `","branch":"feat-x","agent":"","pick":{"kind":"branch","branch":"feat-x"}}`
	rec := ask(api, "POST", "/api/worktrees", body)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("the create answered %d %s", rec.Code, rec.Body)
	}
	var answer struct {
		Creation string `json:"creation"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil || answer.Creation == "" {
		t.Fatalf("the accepted answer: %s", rec.Body)
	}
	deadline := time.Now().Add(10 * time.Second)
	for len(s.Creations.Of(mc.ID())) > 0 {
		if time.Now().After(deadline) {
			t.Fatalf("the creation never ended: %+v", s.Creations.Of(mc.ID()))
		}
		time.Sleep(20 * time.Millisecond)
	}
	snap, err := s.Watch.Snapshot(mc.ID())
	if err != nil {
		t.Fatal(err)
	}
	if snap.Workspace(made.Workspace.WorkspaceID) == nil {
		t.Fatalf("the workspace the core had open is gone")
	}
	for _, p := range snap.Panes {
		if p.PaneID == made.RootPane.PaneID && p.Agent != "" {
			t.Fatalf("an agent was started in the pane the person uses: %+v", p)
		}
	}
}

// A workspace whose worktree folder was deleted behind the core's back stays a linked worktree in its snapshot: the
// remove dialog cannot look at it, and its Close, keep the folder must still close the workspace — the page's close of
// such a workspace goes through that dialog alone.
func TestAWorkspaceWhoseWorktreeFolderIsGoneStillCloses(t *testing.T) {
	s, api, client, mc, _, mainWS := worktreeServer(t)
	s.prRoutes(api)
	made, err := client.WorktreeCreateAt(mainWS, "feat-x", "", "x", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(made.Worktree.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Watch.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	id := made.Workspace.WorkspaceID
	if rec := ask(api, "GET", "/api/worktrees/"+id+"/removal?machine=local", ""); rec.Code == 200 {
		t.Fatalf("a worktree whose folder is gone was looked at: %s", rec.Body)
	}
	if rec := ask(api, "DELETE", "/api/worktrees/"+id+"?machine=local", ""); rec.Code == 200 {
		t.Fatalf("a worktree went past the dialog's checks: %s", rec.Body)
	}
	rec := ask(api, "POST", "/api/worktrees/"+id+"/remove", `{"machine":"local","keep_folder":true}`)
	if rec.Code != 200 {
		t.Fatalf("Close, keep the folder answered %d %s", rec.Code, rec.Body)
	}
	var answer struct {
		Closed bool `json:"closed"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil || !answer.Closed {
		t.Errorf("the answer is %s", rec.Body)
	}
	snap, err := client.SessionSnapshot()
	if err != nil {
		t.Fatal(err)
	}
	if snap.Workspace(id) != nil {
		t.Errorf("the workspace %s is still open", id)
	}
}

// TestCloseWorkspaceDoesNotBecomeARemovalWhenTheOthersLeave: the dialog said the folder stays.
func TestCloseWorkspaceDoesNotBecomeARemovalWhenTheOthersLeave(t *testing.T) {
	s, api, client, mc, _, mainWS := worktreeServer(t)
	home, err := filepath.EvalSymlinks(os.Getenv("HOME")) // panes report the real path, and a temp folder may be behind a link
	if err != nil {
		t.Fatal(err)
	}
	made, err := client.WorktreeCreateAt(mainWS, "feat-x", "", "x", filepath.Join(home, ".herdr", "worktrees", "app", "feat-x"))
	if err != nil {
		t.Fatal(err)
	}
	draft := filepath.Join(made.Worktree.Path, "draft.txt")
	if err := os.WriteFile(draft, []byte("work\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	other, err := client.WorkspaceCreate(made.Worktree.Path, "other")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Watch.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	id := made.Workspace.WorkspaceID
	rec := ask(api, "GET", "/api/worktrees/"+id+"/removal?machine=local", "")
	var shown Removal
	if err := json.Unmarshal(rec.Body.Bytes(), &shown); err != nil || len(shown.Shared) == 0 {
		t.Fatalf("the look is %d %s", rec.Code, rec.Body)
	}
	if err := client.WorkspaceClose(other.Workspace.WorkspaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Watch.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"machine": "local", "stamp": shown.Stamp})
	if rec := ask(api, "POST", "/api/worktrees/"+id+"/remove", string(body)); rec.Code != http.StatusConflict {
		t.Errorf("answered %d %s", rec.Code, rec.Body)
	}
	if _, err := os.Stat(draft); err != nil {
		t.Errorf("the uncommitted work is gone: %v", err)
	}
}

// TestClosingAWorkspaceLeavesTheWorktreeAnAgentWorksIn: the close takes the workspace, the folder stays for later.
func TestClosingAWorkspaceLeavesTheWorktreeAnAgentWorksIn(t *testing.T) {
	s, _, client, mc, _, mainWS := worktreeServer(t)
	home, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(home, ".herdr", "worktrees", "app", "feat-y")
	made, err := client.WorktreeCreateAt(mainWS, "feat-y", "", "y", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Watch.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	id := made.Workspace.WorkspaceID
	if tree, _ := s.madeWorktree(mc, id); tree == "" {
		t.Fatal("a made worktree nobody works in does not go with its workspace")
	}
	s.Undo = &undo.Service{Working: func(string, string) checkout.Holder {
		return checkout.Holder{Agent: "claude", Name: "Claude Code", Doing: checkout.Working}
	}}
	if tree, _ := s.madeWorktree(mc, id); tree != "" {
		t.Errorf("%s goes while an agent works there", tree)
	}
}

// TestAWorkspaceArrivingDuringTheRemovalKeepsTheFolder: the roster read before the close does not know of it.
func TestAWorkspaceArrivingDuringTheRemovalKeepsTheFolder(t *testing.T) {
	s, api, client, mc, _, mainWS := worktreeServer(t)
	home, err := filepath.EvalSymlinks(os.Getenv("HOME"))
	if err != nil {
		t.Fatal(err)
	}
	made, err := client.WorktreeCreateAt(mainWS, "feat-z", "", "z", filepath.Join(home, ".herdr", "worktrees", "app", "feat-z"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Watch.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	id := made.Workspace.WorkspaceID
	var shown Removal
	if rec := ask(api, "GET", "/api/worktrees/"+id+"/removal?machine=local", ""); json.Unmarshal(rec.Body.Bytes(), &shown) != nil {
		t.Fatalf("the look is %d %s", rec.Code, rec.Body)
	}
	if _, err := client.WorkspaceCreate(made.Worktree.Path, "arrived"); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"machine": "local", "stamp": shown.Stamp})
	rec := ask(api, "POST", "/api/worktrees/"+id+"/remove", string(body))
	var answer struct {
		Closed bool `json:"closed"`
		Kept   bool `json:"kept"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil || !answer.Closed || !answer.Kept {
		t.Errorf("answered %d %s", rec.Code, rec.Body)
	}
	if _, err := os.Stat(made.Worktree.Path); err != nil {
		t.Errorf("the checkout is gone: %v", err)
	}
}

// TestAMessageForAnAgentNeverRunsInAShell: the pane holds a shell at its prompt, and the words would be a command.
func TestAMessageForAnAgentNeverRunsInAShell(t *testing.T) {
	s, api, client, mc, repo, _ := worktreeServer(t)
	snap, err := s.Watch.Refresh(mc)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Panes) == 0 {
		t.Fatal("no pane")
	}
	pane := snap.Panes[0].PaneID
	marker := filepath.Join(repo, "ran")
	body, _ := json.Marshal(map[string]string{"machine": "local", "pane": pane, "text": "touch " + marker})
	if rec := ask(api, "POST", "/api/submit", string(body)); rec.Code != http.StatusConflict {
		t.Errorf("answered %d %s", rec.Code, rec.Body)
	}
	if err := client.PaneSendKeys(pane, []string{"enter"}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(500 * time.Millisecond)
	if _, err := os.Stat(marker); err == nil {
		t.Error("the shell ran the message")
	}
}
