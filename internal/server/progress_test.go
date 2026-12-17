package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notes"
	"github.com/dev1antdev/remuda/internal/progress"
	"github.com/dev1antdev/remuda/internal/watch"
)

// progressFixture is a cockpit with one local machine whose snapshot holds an agent pane and a shell pane, behind the
// guard: the route, the store and the keys it reads.
func progressFixture(t *testing.T) (*Server, http.Handler, *progress.Store, *coreapi.Snapshot, *auth.Keys, *notes.Store) {
	t.Helper()
	dir := t.TempDir()
	keys, err := auth.OpenKeys(dir)
	if err != nil {
		t.Fatal(err)
	}
	devices, err := auth.OpenDevices(dir)
	if err != nil {
		t.Fatal(err)
	}
	snap := &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api", ActiveTabID: "w1:t1"}},
		Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Label: "1", Number: 1}},
		Panes: []coreapi.PaneInfo{
			{PaneID: "w1:p1", TabID: "w1:t1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusWorking, CWD: "/code/app", CreatedMs: 100},
			{PaneID: "w1:p2", TabID: "w1:t1", WorkspaceID: "w1", CWD: "/code/app", CreatedMs: 101},
		},
	}
	api := &corefake.API{Snapshot: func() (*coreapi.Snapshot, error) { return snap, nil }}
	fleet := machines.NewManagerWith(dir, nil, false, api, &corefake.Terminals{})
	watcher := watch.New(fleet, events.NewBus())
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := watcher.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	store := progress.Open(dir)
	kept := notes.Open(dir)
	s := &Server{Machines: fleet, Watch: watcher, Progress: store, Notes: kept, Keys: keys, Guard: auth.NewGuard(deviceTestToken, devices, keys)}
	mux := http.NewServeMux()
	s.progressRoutes(mux)
	return s, s.Guard.Middleware(mux), store, snap, keys, kept
}

// progressCall sends a body as JSON with an optional bearer and answers the status and the body's text.
func progressCall(h http.Handler, method, body, bearer string) (int, string) {
	req := httptest.NewRequest(method, "/api/progress", strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	out, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, strings.TrimSpace(string(out))
}

func TestAKeyPublishesItsMachinesProgress(t *testing.T) {
	_, h, store, snap, keys, kept := progressFixture(t)
	if _, err := kept.Set(machines.LocalID, "/code/app", "the person's note"); err != nil {
		t.Fatal(err)
	}
	key, _, err := keys.Mint(machines.LocalID, "This Mac")
	if err != nil {
		t.Fatal(err)
	}
	code, body := progressCall(h, "PUT", `{"machine":"gog","pane":"w1:p1","text":"Reproduced the bug; running regression tests."}`, key)
	if code != 200 {
		t.Fatalf("publish: %d %s", code, body)
	}
	var update progress.Update
	if err := json.Unmarshal([]byte(body), &update); err != nil {
		t.Fatal(err)
	}
	if update.Pane != "w1:p1" || update.Agent != "claude" || update.Text != "Reproduced the bug; running regression tests." || update.At.IsZero() || update.Outdated {
		t.Fatalf("answered %+v", update)
	}
	if strings.Contains(body, "outdated") {
		t.Fatalf("a current update says outdated: %s", body)
	}
	if got := store.Of(machines.LocalID, snap, "w1"); len(got) != 1 || got[0].Text != update.Text || got[0].Agent != "claude" || !got[0].At.Equal(update.At) {
		t.Fatalf("stored %+v", got)
	}
	if got := kept.Of(machines.LocalID, "/code/app"); got != "the person's note" {
		t.Fatalf("the person's note moved: %q", got)
	}

	// the body's machine is ignored for a key caller; another machine's key cannot reach this pane
	foreign, _, err := keys.Mint("other", "other")
	if err != nil {
		t.Fatal(err)
	}
	if code, body := progressCall(h, "PUT", `{"machine":"local","pane":"w1:p1","text":"x"}`, foreign); code != 404 {
		t.Fatalf("a key of another machine: %d %s", code, body)
	}
	// a key that names no machine is refused, naming why
	legacy, _, err := keys.Mint("", "Legacy")
	if err != nil {
		t.Fatal(err)
	}
	if code, body := progressCall(h, "PUT", `{"pane":"w1:p1","text":"x"}`, legacy); code != 403 || !strings.Contains(body, "names no machine") {
		t.Fatalf("a key without a machine: %d %s", code, body)
	}
}

func TestTheWriteAuthorityIsTheKeysRegistration(t *testing.T) {
	dir := t.TempDir()
	keys, err := auth.OpenKeys(dir)
	if err != nil {
		t.Fatal(err)
	}
	line, rec, err := keys.Mint("gog", "gog")
	if err != nil {
		t.Fatal(err)
	}
	other, otherRec, err := keys.Mint("studio", "studio")
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name            string
		key             auth.Key
		machineID, door string
		want            bool
	}{
		{"the local machine, any of its keys", rec, machines.LocalID, "", true},
		{"a remote with the key remuda holds for it", rec, "gog", line, true},
		{"a remote before its door minted", rec, "gog", "", false},
		{"a remote with another key", otherRec, "gog", line, false},
		{"a key of the machine whose key is replaced", rec, "studio", other, false},
	}
	for _, c := range cases {
		if got := keyHolds(c.key, c.machineID, c.door); got != c.want {
			t.Errorf("%s: keyHolds = %v, want %v", c.name, got, c.want)
		}
	}
	if keyHolds(auth.Key{}, "gog", line) {
		t.Error("a key without a hash passed")
	}
}

func TestThePersonsTokenPublishesAndClearsAndAViewerCannot(t *testing.T) {
	_, h, store, snap, keys, _ := progressFixture(t)
	if code, body := progressCall(h, "PUT", `{"machine":"local","pane":"w1:p1","text":"Running the tests"}`, deviceTestToken); code != 200 {
		t.Fatalf("the token: %d %s", code, body)
	}
	if got := store.Of(machines.LocalID, snap, "w1"); len(got) != 1 {
		t.Fatalf("stored %+v", got)
	}
	if code, body := progressCall(h, "PUT", `{"machine":"local","pane":"w1:p1","text":"   "}`, deviceTestToken); code != 200 || !strings.Contains(body, `"text":""`) {
		t.Fatalf("clearing: %d %s", code, body)
	}
	if got := store.Of(machines.LocalID, snap, "w1"); len(got) != 0 {
		t.Fatalf("after clearing: %+v", got)
	}
	viewer, _, err := keys.MintViewer("the office TV")
	if err != nil {
		t.Fatal(err)
	}
	if code, body := progressCall(h, "PUT", `{"machine":"local","pane":"w1:p1","text":"x"}`, viewer); code != 403 || body != "this link is for viewing only" {
		t.Fatalf("a viewer: %d %s", code, body)
	}
}

func TestAnAgentKeyWritesOnlyItsProgress(t *testing.T) {
	_, h, _, _, keys, _ := progressFixture(t)
	key, _, err := keys.Mint(machines.LocalID, "This Mac")
	if err != nil {
		t.Fatal(err)
	}
	if code, body := progressCall(h, "DELETE", ``, key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
		t.Fatalf("DELETE with a key: %d %s", code, body)
	}
	if code, _ := progressCall(h, "PUT", `{"pane":"w1:p1","text":"x"}`, ""); code != 401 {
		t.Fatalf("no token: %d", code)
	}
}

func TestProgressRefusals(t *testing.T) {
	_, h, store, _, keys, _ := progressFixture(t)
	key, _, err := keys.Mint(machines.LocalID, "This Mac")
	if err != nil {
		t.Fatal(err)
	}
	long, _ := json.Marshal(map[string]string{"pane": "w1:p1", "text": strings.Repeat("a", progress.MaxText+1)})
	cases := []struct {
		name string
		body string
		code int
		want string
	}{
		{"a shell pane", `{"pane":"w1:p2","text":"x"}`, 409, "no agent runs in this pane"},
		{"too long", string(long), 400, "characters at most"},
		{"a control character", `{"pane":"w1:p1","text":"bell\u0007"}`, 400, "text only"},
		{"an unknown pane", `{"pane":"w9:p9","text":"x"}`, 404, "not found"},
		{"no pane", `{"pane":"","text":"x"}`, 404, "not found"},
		{"bad json", `{`, 400, "bad request body"},
	}
	for _, c := range cases {
		code, body := progressCall(h, "PUT", c.body, key)
		if code != c.code || !strings.Contains(body, c.want) {
			t.Errorf("%s: %d %s, want %d and %q", c.name, code, body, c.code, c.want)
		}
	}
	if got := store.Of(machines.LocalID, &coreapi.Snapshot{Panes: []coreapi.PaneInfo{{PaneID: "w1:p1", WorkspaceID: "w1", CreatedMs: 100}}}, "w1"); len(got) != 0 {
		t.Fatalf("a refused publish stored %+v", got)
	}
	// the token asking for an unknown machine is a 404
	if code, body := progressCall(h, "PUT", `{"machine":"nowhere","pane":"w1:p1","text":"x"}`, deviceTestToken); code != 404 || !strings.Contains(body, "nowhere") {
		t.Fatalf("an unknown machine: %d %s", code, body)
	}
}

func TestNoStoreAnswers503(t *testing.T) {
	s := &Server{}
	mux := http.NewServeMux()
	s.progressRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("PUT", "/api/progress", strings.NewReader(`{"pane":"w1:p1","text":"x"}`)))
	if rec.Code != 503 || !strings.Contains(rec.Body.String(), "keeps no progress updates") {
		t.Fatalf("no store: %d %s", rec.Code, rec.Body.String())
	}
}
