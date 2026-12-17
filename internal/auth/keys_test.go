package auth

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func openKeys(t *testing.T, dir string) *Keys {
	t.Helper()
	keys, err := OpenKeys(dir)
	if err != nil {
		t.Fatal(err)
	}
	return keys
}

func TestAKeyTheFileCouldNotLoseStillWorks(t *testing.T) {
	dir := t.TempDir()
	keys := openKeys(t, dir)
	key, rec, err := keys.Mint("GOG", "GOG")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	if ok, err := keys.Revoke(rec.ID); err == nil || ok {
		t.Fatalf("a revoke the file could not take answered %v, %v", ok, err)
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, ok := keys.Check(key); !ok {
		t.Fatal("the key stopped working though its file was never written")
	}
	again := openKeys(t, dir)
	if _, ok := again.Check(key); !ok {
		t.Fatal("the key came back revoked after a reload")
	}
}

func TestKeysMintCheckRevoke(t *testing.T) {
	dir := t.TempDir()
	keys := openKeys(t, dir)
	key, rec, err := keys.Mint(" GOG ", " GOG ")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(key, KeyPrefix) || len(key) != len(KeyPrefix)+48 || !IsKey(key) {
		t.Fatalf("a key reads rk_ and 48 hex characters, not %q", key)
	}
	if rec.Name != "GOG" || rec.Scope != ScopeAgent || rec.Hash == key || rec.Hash == "" {
		t.Fatalf("minted %+v", rec)
	}
	if got, ok := keys.Check(key); !ok || got.ID != rec.ID {
		t.Fatalf("the key just minted is refused: %v %+v", ok, got)
	}
	if _, ok := keys.Check(KeyPrefix + strings.Repeat("0", 48)); ok {
		t.Fatal("a wrong key passed")
	}
	if _, ok := keys.Check(strings.Repeat("test-token-", 4)); ok {
		t.Fatal("the token is not a key")
	}
	if got, ok := keys.ByName("GOG"); !ok || got.ID != rec.ID {
		t.Fatalf("ByName: %v %+v", ok, got)
	}

	again, rec2, err := keys.Mint("GOG", "GOG")
	if err != nil {
		t.Fatal(err)
	}
	if list := keys.List(); len(list) != 1 || list[0].ID != rec2.ID {
		t.Fatalf("one key per machine: %+v", list)
	}
	if _, ok := keys.Check(key); ok {
		t.Fatal("the replaced key still passes")
	}
	if _, ok := keys.Check(again); !ok {
		t.Fatal("the new key is refused")
	}

	reloaded := openKeys(t, dir)
	if _, ok := reloaded.Check(again); !ok {
		t.Fatal("the key did not survive a reload of the file")
	}
	if ok, err := reloaded.Revoke(rec2.ID); err != nil || !ok {
		t.Fatalf("Revoke answers true once: %v %v", ok, err)
	}
	if ok, err := reloaded.Revoke(rec2.ID); err != nil || ok {
		t.Fatalf("Revoke answers true once: %v %v", ok, err)
	}
	if _, ok := reloaded.Check(again); ok {
		t.Fatal("a revoked key still passes")
	}
	if _, ok := openKeys(t, dir).Check(again); ok {
		t.Fatal("the revocation was not saved")
	}
}

func TestKeysNoteUseOnceAMinute(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	now := time.Date(2026, 10, 26, 9, 0, 0, 0, time.UTC)
	keys.now = func() time.Time { return now }
	key, rec, _ := keys.Mint("Roofr", "Roofr")
	now = now.Add(30 * time.Second)
	if got, _ := keys.Check(key); !got.LastUsed.Equal(rec.LastUsed) {
		t.Fatalf("bumped within the minute: %v", got.LastUsed)
	}
	now = now.Add(31 * time.Second)
	if got, _ := keys.Check(key); !got.LastUsed.Equal(now) {
		t.Fatalf("not bumped after a minute: %v", got.LastUsed)
	}
}

func TestAnAgentKeyReadsTheRosterAndARecapAndPutsItsProgressOnly(t *testing.T) {
	key := Key{Scope: ScopeAgent}
	for _, path := range []string{"/api/roster", "/api/recap"} {
		if !key.Allows("GET", path) {
			t.Errorf("a read of %s refused", path)
		}
		for _, method := range []string{"POST", "PUT", "PATCH", "DELETE"} {
			if key.Allows(method, path) {
				t.Errorf("%s %s allowed", method, path)
			}
		}
	}
	if !key.Allows("PUT", "/api/progress") {
		t.Error("PUT /api/progress refused to an agent's key")
	}
	for _, method := range []string{"GET", "POST", "PATCH", "DELETE"} {
		if key.Allows(method, "/api/progress") {
			t.Errorf("%s /api/progress allowed", method)
		}
	}
	viewer := Key{Scope: ScopeViewer}
	if viewer.Allows("PUT", "/api/progress") {
		t.Error("a viewer key may write a progress line")
	}
	for _, path := range []string{"/api/roster/", "/api/recap/x", "/api/progress/", "/api/progressx", "/api/notes", "/api/tasks", "/api/tasks/12", "/api/tasks/12/comments", "/api/tasks/projects", "/api/tasks/labels", "/api/tasks2", "/api/keys", "/api/submit", "/api/question/answer", "/ws/pane", "/api/jira/search", "/api/jira/issue", "/api/scorecard", "/", "/api/health", "/api/sleep/settings", "/api/panes/wake"} {

		for _, method := range []string{"GET", "POST", "PATCH", "PUT", "DELETE"} {
			if key.Allows(method, path) {
				t.Errorf("%s %s allowed", method, path)
			}
		}
	}
	if (Key{}).Allows("GET", "/api/roster") || (Key{}).Allows("PUT", "/api/progress") {
		t.Error("a key without a scope opens nothing")
	}
}

// A key belongs to the machine it was minted for: minting another machine's key under the same label keeps both; a
// key from before keys named their machine is replaced by its name.
func TestAMachinesKeyIsReplacedByTheMachineNotByTheName(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	first, rec1, err := keys.Mint("m1", "PC")
	if err != nil {
		t.Fatal(err)
	}
	if rec1.Machine != "m1" || rec1.Name != "PC" {
		t.Fatalf("minted %+v", rec1)
	}
	second, _, err := keys.Mint("m2", "PC")
	if err != nil {
		t.Fatal(err)
	}
	if list := keys.List(); len(list) != 2 {
		t.Fatalf("two machines with the same label should keep a key each: %+v", list)
	}
	if _, ok := keys.Check(first); !ok {
		t.Fatal("m1's key went with m2's minting")
	}
	renamed, rec3, err := keys.Mint("m1", "Studio")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := keys.Check(first); ok {
		t.Fatal("the old key of m1 still passes")
	}
	if _, ok := keys.Check(second); !ok {
		t.Fatal("m2's key went with m1's renaming")
	}
	if _, ok := keys.Check(renamed); !ok || rec3.Machine != "m1" || rec3.Name != "Studio" {
		t.Fatalf("the renamed key: %+v", rec3)
	}
	if list := keys.List(); len(list) != 2 {
		t.Fatalf("still one key per machine: %+v", list)
	}
	// a key kept from before keys named their machine: replaced by its name
	legacy := &Key{ID: "old", Hash: hashOf(KeyPrefix + strings.Repeat("a", 48)), Name: "Legacy", Scope: ScopeAgent}
	keys.mu.Lock()
	keys.list[legacy.ID] = legacy
	keys.mu.Unlock()
	if _, _, err := keys.Mint("m3", "Legacy"); err != nil {
		t.Fatal(err)
	}
	if _, ok := keys.Check(KeyPrefix + strings.Repeat("a", 48)); ok {
		t.Fatal("the legacy key under that name still passes")
	}
	if _, ok := keys.Check(second); !ok {
		t.Fatal("m2's key went with the legacy key's replacement")
	}
}

func TestAKeyKnowsItsOwnKeyInClear(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	key, rec, err := keys.Mint("m1", "PC")
	if err != nil {
		t.Fatal(err)
	}
	if !rec.Is(key) {
		t.Fatal("a record does not know its own key")
	}
	other, _, _ := keys.Mint("m2", "PC")
	if rec.Is(other) || rec.Is("") || (Key{}).Is("") {
		t.Fatal("a record claims another key or an empty one")
	}
}

func TestTheGitHubIssuesAreThePersonsOnly(t *testing.T) {
	tasks, viewer := Key{Scope: ScopeAgent}, Key{Scope: ScopeViewer}
	for _, path := range []string{"/api/issues", "/api/issues/repos", "/api/issues/41", "/api/issues/41/comment", "/api/issues/41/close", "/api/issues/41/reopen", "/api/issues/41/assign"} {
		for _, method := range []string{"GET", "POST"} {
			if tasks.Allows(method, path) {
				t.Errorf("an agent's key reaches %s %s", method, path)
			}
			if viewer.Allows(method, path) || ViewerAllows(method, path) {
				t.Errorf("a viewer reaches %s %s", method, path)
			}
		}
	}
}

// withKey asks a path with a bearer, through a guard whose handler names the caller.
func withKey(h http.Handler, path, bearer string) (int, string) {
	return withKeyMethod(h, "GET", path, bearer)
}

func withKeyMethod(h http.Handler, method, path, bearer string) (int, string) {
	req := httptest.NewRequest(method, path, nil)
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	body, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, strings.TrimSpace(string(body))
}

func TestGuardLetsAnAgentKeyDoTheReadsAndItsProgressOnly(t *testing.T) {
	dir := t.TempDir()
	devices, _ := OpenDevices(dir)
	keys := openKeys(t, dir)
	g := NewGuard(testToken, devices, keys)
	h := g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		caller, _ := CallerKey(r.Context())
		io.WriteString(w, "caller="+CallerName(r.Context())+" device="+DeviceID(r.Context())+" key="+caller.Machine)
	}))
	key, rec, _ := keys.Mint("GOG", "GOG")

	if code, body := withKey(h, "/api/roster", key); code != 200 || body != "caller=GOG device= key=GOG" {
		t.Fatalf("a read of the roster with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "PUT", "/api/progress", key); code != 200 || body != "caller=GOG device= key=GOG" {
		t.Fatalf("a progress line with the key: %d %q", code, body)
	}
	for _, method := range []string{"GET", "POST", "PATCH", "DELETE"} {
		if code, body := withKeyMethod(h, method, "/api/progress", key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
			t.Fatalf("%s /api/progress with the key: %d %q", method, code, body)
		}
	}
	if code, _ := withKeyMethod(h, "PUT", "/api/notes", key); code != 403 {
		t.Fatalf("a note written with the key: %d", code)
	}
	if code, body := withKey(h, "/api/recap?machine=local&pane=w1:p1", key); code != 200 || body != "caller=GOG device= key=GOG" {
		t.Fatalf("a read of a recap with the key: %d %q", code, body)
	}
	for _, path := range []string{"/api/tasks", "/api/tasks/3/comments"} {
		if code, body := withKey(h, path, key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
			t.Fatalf("%s with the key: %d %q", path, code, body)
		}
	}
	if code, body := withKeyMethod(h, "POST", "/api/tasks/7/start", key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
		t.Fatalf("a task started with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "POST", "/api/recap", key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
		t.Fatalf("a write to a read route with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "POST", "/api/submit", key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
		t.Fatalf("submit with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "POST", "/api/question/answer", key); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
		t.Fatalf("answering a question with the key: %d %q", code, body)
	}
	if code, _ := withKey(h, "/api/agent-keys", key); code != 403 {
		t.Fatalf("the keys with a key: %d", code)
	}
	for _, path := range []string{"/api/timelapse", "/api/timelapse/recordings?machine=local&pane=w1:p1", "/api/timelapse/recordings/20261112T140000Z-abcdef", "/api/timelapse/search?q=failed", "/api/jira/search", "/api/jira/issue?key=CRMOPS-1"} {
		if code, _ := withKey(h, path, key); code != 403 {
			t.Fatalf("%s with a key: %d", path, code)
		}
	}
	if code, _ := withKey(h, "/api/roster", KeyPrefix+strings.Repeat("f", 48)); code != 401 {
		t.Fatalf("a wrong key: %d", code)
	}
	if code, body := withKey(h, "/api/roster", testToken); code != 200 || body != "caller= device= key=" {
		t.Fatalf("the token: %d %q", code, body)
	}
	viewer, _, _ := keys.MintViewer("the office TV")
	if code, body := withKey(h, "/api/roster", viewer); code != 200 || body != "caller=the office TV device= key=" {
		t.Fatalf("a viewer's read of the roster: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "PUT", "/api/progress", viewer); code != 403 || body != "this link is for viewing only" {
		t.Fatalf("a viewer's progress line: %d %q", code, body)
	}
	if _, err := keys.Revoke(rec.ID); err != nil {
		t.Fatal(err)
	}
	if code, _ := withKey(h, "/api/roster", key); code != 401 {
		t.Fatalf("a revoked key: %d", code)
	}

	bare := NewGuard(testToken, devices, nil).Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	if code, _ := withKey(bare, "/api/roster", key); code != 401 {
		t.Fatalf("a guard without keys took one: %d", code)
	}
}

// A machine whose label is blank (a herdr machine named nothing, a label of spaces) gets a key with no name; the
// routes that keep an agent from starting agents or queueing cards tell it by its name, so it must never read as none.
func TestAKeyWithNoNameIsStillAnAgent(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	g := NewGuard(testToken, nil, keys)
	h := g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "caller="+CallerName(r.Context()))
	}))
	key, _, err := keys.Mint("m", "   ")
	if err != nil {
		t.Fatal(err)
	}
	if code, body := withKey(h, "/api/roster", key); code != 200 || body == "caller=" {
		t.Fatalf("a key with no name reads as the person: %d %q", code, body)
	}
}

func TestKeysUnderConcurrentUse(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	key, _, _ := keys.Mint("GOG", "GOG")
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				keys.Check(key)
				if i == 0 {
					keys.Mint("Roofr", "Roofr")
				}
				keys.List()
			}
		}(i)
	}
	wg.Wait()
	if _, ok := keys.Check(key); !ok {
		t.Fatal("the GOG key did not survive Roofr's minting")
	}
}

func TestAKeyIsRevokedOnlyFromItsOwnRoute(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	if _, viewer, err := keys.MintViewer("the office TV"); err != nil {
		t.Fatal(err)
	} else if ok, err := keys.RevokeScoped(viewer.ID, ScopeAgent); err != nil || ok {
		t.Fatalf("an agent key's route revoked a viewer link: %v %v", ok, err)
	} else if !keys.Has(viewer.ID) {
		t.Fatal("the viewer link was taken away by the wrong route")
	} else if ok, err := keys.RevokeScoped(viewer.ID, ScopeViewer); err != nil || !ok {
		t.Fatalf("its own route: %v %v", ok, err)
	}
}
