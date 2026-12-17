package sleep

import (
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
)

func idleAgent(pane, kind, session string) Agent {
	a := sleeper(pane, "w1:t1", kind, session)
	a.Unseen = true
	return a
}

func TestPutIdleRecordsOneAgentAndLeavesTheWorkspaceAwake(t *testing.T) {
	dir := t.TempDir()
	store := Open(dir)
	at := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	a := idleAgent("w1:p1", "claude", sidA)
	if err := store.putIdle("local", "w1", "api", "/work/api", a, at); err != nil {
		t.Fatal(err)
	}
	if status := store.Status("local", "w1"); status != nil {
		t.Fatalf("a workspace whose only sleeper went by itself is awake: %+v", status)
	}
	if !store.Holds("local", "w1", "w1:p1") || !store.HoldsPane("local", "w1:p1") || store.HoldsPane("local", "w9:p9") {
		t.Fatal("Holds / HoldsPane")
	}
	ws, kept, ok := store.IdleAgent("local", "w1:p1")
	if !ok || ws != "w1" || kept.Kind != "claude" || !kept.Idle || !kept.Unseen || kept.Exit != "pending" || !kept.At.Equal(at) {
		t.Fatalf("the idle agent: %q %+v %v", ws, kept, ok)
	}
	if _, _, ok := store.IdleAgent("local", "w9:p9"); ok {
		t.Fatal("IdleAgent of another pane")
	}
	if st := store.PaneStatus("local", "w1", "w1:p1"); st == nil || st.Agent != "claude" || !st.At.Equal(at) || !st.Unseen || st.Title != kept.Title {
		t.Fatalf("PaneStatus: %+v", st)
	}
	if store.PaneStatus("local", "w2", "w1:p1") != nil {
		t.Fatal("PaneStatus under another workspace")
	}
	again, ok := Open(dir).Of("local", "w1")
	if !ok || len(again.Agents) != 1 || !again.Agents[0].Idle || again.Agents[0].Exit != "pending" {
		t.Fatalf("after a restart: %+v", again)
	}
}

func TestLeftIdleSettlesOnlyWhatIsKnown(t *testing.T) {
	store := Open("")
	at := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at)
	// typed, outcome unknown: the exit stays pending
	store.leftIdle("local", "w1", "w1:p1", true, false)
	if _, a, ok := store.IdleAgent("local", "w1:p1"); !ok || a.Exit != "pending" {
		t.Fatalf("a pending exit after an unknown outcome: %+v %v", a, ok)
	}
	// typed, a bare shell stood: confirmed asleep
	store.leftIdle("local", "w1", "w1:p1", true, true)
	if _, a, ok := store.IdleAgent("local", "w1:p1"); !ok || a.Exit != "" {
		t.Fatalf("a confirmed sleeper: %+v %v", a, ok)
	}
	// not typed (refused before any text went, or not there): off the record
	store.leftIdle("local", "w1", "w1:p1", false, false)
	if _, a, ok := store.IdleAgent("local", "w1:p1"); ok {
		t.Fatalf("an agent never asked stays on the record: %+v", a)
	}
	if _, ok := store.Of("local", "w1"); ok {
		t.Fatal("an empty record stays")
	}
}

func TestPutOfAWorkspaceSleepAbsorbsIdleAgents(t *testing.T) {
	store := Open("")
	t0 := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), t0)
	if err := store.put("local", "w1", Workspace{Name: "api", Dir: "/work/api", At: t0.Add(time.Hour), Agents: []Agent{sleeper("w1:p2", "w1:t1", "claude", sidB)}}); err != nil {
		t.Fatal(err)
	}
	w, _ := store.Of("local", "w1")
	if len(w.Agents) != 2 || !w.At.Equal(t0.Add(time.Hour)) {
		t.Fatalf("the workspace sleep starts its own record: %+v", w)
	}
	for _, a := range w.Agents {
		if a.Idle || a.Unseen {
			t.Fatalf("an absorbed idle agent is a sleeper of the workspace: %+v", a)
		}
	}
	if st := store.Status("local", "w1"); st == nil || st.Agents != 2 {
		t.Fatalf("status: %+v", st)
	}
	// a record with an ordinary sleeper keeps its first moment when the workspace sleeps again
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p3", "claude", sidC), t0.Add(2*time.Hour))
	if err := store.put("local", "w1", Workspace{Name: "api", Dir: "/work/api", At: t0.Add(3 * time.Hour), Agents: []Agent{sleeper("w1:p4", "w1:t1", "codex", sidB)}}); err != nil {
		t.Fatal(err)
	}
	w, _ = store.Of("local", "w1")
	if len(w.Agents) != 4 || !w.At.Equal(t0.Add(time.Hour)) {
		t.Fatalf("the second sleep: %+v", w)
	}
}

func idleSnap(panes ...coreapi.PaneInfo) *coreapi.Snapshot {
	return &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api"}}, Panes: panes}
}

func TestObserveSettlesAnIdleSleeperFromTheSnapshot(t *testing.T) {
	at := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	observe := func(store *Store, first bool, panes ...coreapi.PaneInfo) bool {
		return store.Observe(events.Snapshot{Machine: "local", Snap: idleSnap(panes...), First: first})
	}
	// a first snapshot decides nothing
	store := Open("")
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at)
	if observe(store, true) || !store.Holds("local", "w1", "w1:p1") {
		t.Fatal("a first snapshot settled an idle sleeper")
	}
	// the agent still at rest in its pending pane: left pending
	if observe(store, false, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api")) {
		t.Fatal("an idle agent settled a pending exit")
	}
	if _, a, _ := store.IdleAgent("local", "w1:p1"); a.Exit != "pending" {
		t.Fatalf("pending exit after an idle snapshot: %+v", a)
	}
	// the agent seen working: the exit was not taken, off the record
	store = Open("")
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at)
	if !observe(store, false, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusWorking, "/work/api")) || store.HoldsPane("local", "w1:p1") {
		t.Fatal("the agent working did not take the pending sleeper off the record")
	}
	// a bare shell confirms the exit
	store = Open("")
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at)
	if !observe(store, false, shellPane("w1:p1", "w1:t1", "/work/api")) {
		t.Fatal("a bare shell left the exit pending")
	}
	if _, a, ok := store.IdleAgent("local", "w1:p1"); !ok || a.Exit != "" {
		t.Fatalf("after the bare shell: %+v %v", a, ok)
	}
	// a confirmed sleeper is dropped when the pane runs an agent again; a pending one at rest is kept
	store = Open("")
	store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at)
	store.leftIdle("local", "w1", "w1:p1", true, true)
	if !observe(store, false, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api")) || store.HoldsPane("local", "w1:p1") {
		t.Fatal("a confirmed sleeper with its agent back stays on the record")
	}
	// a pane gone is dropped, pending or confirmed
	for _, typed := range []bool{false, true} {
		store = Open("")
		store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at)
		if typed {
			store.leftIdle("local", "w1", "w1:p1", true, true)
		}
		if !observe(store, false) || store.HoldsPane("local", "w1:p1") {
			t.Fatalf("a pane gone stayed on the record (confirmed %v)", typed)
		}
	}
}

func TestSettingsCheckRefusesOtherIdleTimeouts(t *testing.T) {
	for _, n := range IdleChoices {
		if err := (Settings{IdleMinutes: n}).Check(); err != nil {
			t.Fatalf("%d refused: %v", n, err)
		}
	}
	for _, bad := range []int{-1, 1, 7, 45, 180} {
		if err := (Settings{IdleMinutes: bad}).Check(); err == nil {
			t.Fatalf("%d accepted", bad)
		}
	}
}
