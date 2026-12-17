package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/core/coretest"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/sleep"
	"github.com/dev1antdev/remuda/internal/usage"
	"github.com/dev1antdev/remuda/internal/watch"
)

// TestSleepRefusesWhatHasNothingToSleep runs the routes against a throwaway core: a workspace of shells has nothing
// to put to sleep, an awake one nothing to wake, and the switches are kept. No agent is started: the sleep and the
// wake themselves are tested on fakes.
func TestSleepRefusesWhatHasNothingToSleep(t *testing.T) {
	coretest.Server(t).Use(t)
	dir, err := filepath.EvalSymlinks(os.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	fleet := machines.NewManager(t.TempDir(), nil, false)
	t.Cleanup(fleet.Close)
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	client, _, err := mc.Ready()
	if err != nil {
		t.Fatal(err)
	}
	made, err := client.WorkspaceCreate(dir, "shells only")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { client.WorkspaceClose(made.Workspace.WorkspaceID) })
	workspace := made.Workspace.WorkspaceID
	coreSays(t, client, func(snap *coreapi.Snapshot) bool { return snap.Workspace(workspace) != nil })

	watcher := watch.New(fleet, events.NewBus())
	s := &Server{Machines: fleet, Watch: watcher, Input: sessions.NewInput(fleet, watcher), Sleep: &sleep.Service{Store: sleep.Open(t.TempDir())}}
	mux := http.NewServeMux()
	s.sleepRoutes(mux)
	call := func(method, path, body string) (int, string) {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		return rec.Code, rec.Body.String()
	}
	if code, body := call("POST", "/api/sessions/"+workspace+"/sleep", `{"machine":"local"}`); code != 409 || !strings.Contains(body, "nothing to put to sleep in shells only: no agent runs there") {
		t.Fatalf("sleep of shells: %d %s", code, body)
	}
	if code, body := call("POST", "/api/sessions/w999/sleep", `{"machine":"local"}`); code != 404 {
		t.Fatalf("sleep of no workspace: %d %s", code, body)
	}
	if code, body := call("POST", "/api/sessions/"+workspace+"/wake", `{"machine":"local"}`); code != 400 || !strings.Contains(body, "not asleep") {
		t.Fatalf("wake of an awake workspace: %d %s", code, body)
	}
	if code, body := call("POST", "/api/sessions/"+workspace+"/sleep", `{"machine":"nowhere"}`); code != 404 {
		t.Fatalf("sleep on a machine the fleet lacks: %d %s", code, body)
	}
	if code, body := call("POST", "/api/panes/wake", `{"machine":"local","pane":"w9:p9"}`); code != 400 || !strings.Contains(body, "not asleep") {
		t.Fatalf("wake of a pane no idle sleep holds: %d %s", code, body)
	}
	if code, body := call("GET", "/api/sleep/settings", ""); code != 200 || body != `{"wake_on_open":false,"resume_automatically":false,"idle_minutes":0}`+"\n" {
		t.Fatalf("the switches start off: %d %s", code, body)
	}
	if code, body := call("PUT", "/api/sleep/settings", `{"wake_on_open":false,"resume_automatically":false,"idle_minutes":7}`); code != 400 {
		t.Fatalf("an idle timeout off the choices: %d %s", code, body)
	}
	if code, body := call("PUT", "/api/sleep/settings", `{"wake_on_open":true,"resume_automatically":true,"idle_minutes":30}`); code != 200 || !strings.Contains(body, `"resume_automatically":true`) || !strings.Contains(body, `"idle_minutes":30`) {
		t.Fatalf("switched on: %d %s", code, body)
	}
}

// TestTheRosterSaysAWorkspaceIsAsleep: the record a sleep keeps is the roster's session.asleep, nothing for the rest.
func TestTheRosterSaysAWorkspaceIsAsleep(t *testing.T) {
	kept := t.TempDir()
	at := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	record := map[string]map[string]sleep.Workspace{"local": {
		"w1": {Name: "api", Dir: "/work/api", Agents: []sleep.Agent{{Pane: "w1:p1", Kind: "claude", Session: "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d", Dir: "/work/api"}}},
		// an agent put to sleep by itself: its workspace is awake, its pane says who sleeps there
		"w2": {Name: "web", Dir: "/work/web", At: at, Agents: []sleep.Agent{{Pane: "w2:p1", Kind: "claude", Session: "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d", Dir: "/work/web", Title: "web tests", Idle: true, Unseen: true, At: at}}},
	}}
	raw, _ := json.Marshal(record)
	if err := os.WriteFile(filepath.Join(kept, "asleep.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	snap := &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api"}, {WorkspaceID: "w2", Label: "web"}},
		Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Number: 1}, {TabID: "w2:t1", WorkspaceID: "w2", Number: 1}},
		Panes:      []coreapi.PaneInfo{{PaneID: "w1:p1", TabID: "w1:t1", WorkspaceID: "w1", CWD: "/work/api"}, {PaneID: "w2:p1", TabID: "w2:t1", WorkspaceID: "w2", CWD: "/work/web"}},
	}
	s := &Server{Radar: radar.New(t.TempDir(), nil), Usage: usage.NewTracker(), Review: review.New(t.TempDir()), Sleep: &sleep.Service{Store: sleep.Open(kept)}}
	sessions := s.sessionsFromSnapshot("local", snap)
	if sessions[0].Asleep == nil || sessions[0].Asleep.Agents != 1 || sessions[1].Asleep != nil {
		t.Fatalf("asleep: %+v, %+v", sessions[0].Asleep, sessions[1].Asleep)
	}
	w2 := sessions[1].Tabs[0].Panes[0]
	if w2.Asleep == nil || w2.Asleep.Agent != "claude" || w2.Asleep.Title != "web tests" || !w2.Asleep.Unseen || !w2.Asleep.At.Equal(at) {
		t.Fatalf("an idle sleeper's pane: %+v", w2.Asleep)
	}
	if w1 := sessions[0].Tabs[0].Panes[0]; w1.Asleep != nil {
		t.Fatalf("an ordinary workspace sleeper is not a pane's idle sleep: %+v", w1.Asleep)
	}
}
