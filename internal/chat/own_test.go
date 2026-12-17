package chat

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/watch"
)

// ownFleet is a local machine whose one pane is the snapshot's pane, over a temp HOME holding a Claude Code session
// file for the folder dir.
func ownFleet(t *testing.T, dir, session string, pane coreapi.PaneInfo) (*Service, *machines.Machine) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	project := filepath.Join(home, ".claude", "projects", transcript.EncodePath(dir))
	if err := os.MkdirAll(project, 0o700); err != nil {
		t.Fatal(err)
	}
	record := `{"type":"user","uuid":"u1","sessionId":"` + session + `","timestamp":"2026-11-19T00:00:00Z","cwd":` + strconv.Quote(dir) + `,"message":{"role":"user","content":"hello"}}` + "\n"
	if err := os.WriteFile(filepath.Join(project, session+".jsonl"), []byte(record), 0o600); err != nil {
		t.Fatal(err)
	}
	snap := &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "app", ActiveTabID: "w1:t1", Folder: dir}},
		Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Label: "1", Number: 1}},
		Panes:      []coreapi.PaneInfo{pane},
	}
	api := &corefake.API{Snapshot: func() (*coreapi.Snapshot, error) { return snap, nil }}
	m := machines.NewManagerWith(t.TempDir(), nil, false, api, &corefake.Terminals{})
	mc, err := m.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	watcher := watch.New(m, events.NewBus())
	if _, err := watcher.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	return &Service{Machines: m, Watch: watcher}, mc
}

// A pane read's own says the conversation is the one asked for or the pane's own agent session, never the folder's
// newest session it fell back to.
func TestOwnIsThePanesOwnOrTheOneAskedFor(t *testing.T) {
	const session = "11111111-1111-4111-8111-111111111111"
	dir := t.TempDir()
	pane := coreapi.PaneInfo{PaneID: "w1:p1", TabID: "w1:t1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusIdle, CWD: dir}

	// a pane whose shell reported no session: the folder's newest, not own
	svc, mc := ownFleet(t, dir, session, pane)
	conv, err := svc.Open(mc, "w1:p1", "", "", true)
	if err != nil {
		t.Fatal(err)
	}
	if conv.Path == "" || conv.ID != session {
		t.Fatalf("the fallback found %q (%s)", conv.ID, conv.Path)
	}
	if conv.Own {
		t.Fatal("the folder's newest session read as the pane's own")
	}

	// the same session asked for by id: own
	conv, err = svc.Open(mc, "w1:p1", session, "", true)
	if err != nil {
		t.Fatal(err)
	}
	if conv.Path == "" || conv.ID != session || !conv.Own {
		t.Fatalf("a session asked for by id: own=%v path=%q", conv.Own, conv.Path)
	}

	// an id the folder has not got: nothing, and not own
	conv, err = svc.Open(mc, "w1:p1", "22222222-2222-4222-8222-222222222222", "", true)
	if err != nil {
		t.Fatal(err)
	}
	if conv.Path != "" || conv.Own {
		t.Fatalf("an unknown id fell back: path=%q own=%v", conv.Path, conv.Own)
	}

	// the pane's own agent session: own
	withSession := pane
	withSession.AgentSession = &coreapi.AgentSession{Agent: "claude", Kind: "id", Value: session}
	svc, mc = ownFleet(t, dir, session, withSession)
	conv, err = svc.Open(mc, "w1:p1", "", "", true)
	if err != nil {
		t.Fatal(err)
	}
	if conv.ID != session || !conv.Own {
		t.Fatalf("the pane's own agent session: id=%q own=%v", conv.ID, conv.Own)
	}
}
