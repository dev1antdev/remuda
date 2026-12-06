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
	key, rec, err := keys.Mint("GOG")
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
	key, rec, err := keys.Mint(" GOG ")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(key, KeyPrefix) || len(key) != len(KeyPrefix)+48 || !IsKey(key) {
		t.Fatalf("a key reads rk_ and 48 hex characters, not %q", key)
	}
	if rec.Name != "GOG" || rec.Scope != ScopeTasks || rec.Hash == key || rec.Hash == "" {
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

	again, rec2, err := keys.Mint("GOG")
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
	key, rec, _ := keys.Mint("Roofr")
	now = now.Add(30 * time.Second)
	if got, _ := keys.Check(key); !got.LastUsed.Equal(rec.LastUsed) {
		t.Fatalf("bumped within the minute: %v", got.LastUsed)
	}
	now = now.Add(31 * time.Second)
	if got, _ := keys.Check(key); !got.LastUsed.Equal(now) {
		t.Fatalf("not bumped after a minute: %v", got.LastUsed)
	}
}

func TestKeyAllowsTasksAndReadsOnly(t *testing.T) {
	key := Key{Scope: ScopeTasks}
	for _, path := range []string{"/api/tasks", "/api/tasks/12", "/api/tasks/12/comments"} {
		if !key.Allows("GET", path) || !key.Allows("POST", path) || !key.Allows("DELETE", path) {
			t.Errorf("%s refused", path)
		}
	}
	// a project or a shared label is the person's: an agent reads the list but creates none
	for _, path := range []string{"/api/tasks/projects", "/api/tasks/labels"} {
		if !key.Allows("GET", path) {
			t.Errorf("%s GET refused", path)
		}
		for _, method := range []string{"POST", "PATCH", "PUT", "DELETE"} {
			if key.Allows(method, path) {
				t.Errorf("%s %s allowed: a project or label is the person's", method, path)
			}
		}
	}
	for _, path := range []string{"/api/roster", "/api/recap"} {
		if !key.Allows("GET", path) {
			t.Errorf("a read of %s refused", path)
		}
		if key.Allows("POST", path) || key.Allows("PUT", path) {
			t.Errorf("a write to %s allowed", path)
		}
	}
	for _, path := range []string{"/api/roster/", "/api/tasks2", "/api/keys", "/api/submit", "/api/question/answer", "/api/recap/x", "/ws/pane", "/", "/api/health", "/api/sleep/settings"} {
		if key.Allows("GET", path) {
			t.Errorf("%s allowed", path)
		}
	}
	for _, path := range []string{"/api/tasks/projects/1", "/api/tasks/projects/1/statuses", "/api/tasks/projects/1/fields", "/api/tasks/projects/1/automation"} {
		for _, method := range []string{"GET", "PATCH", "PUT", "DELETE"} {
			if key.Allows(method, path) {
				t.Errorf("%s %s allowed: a project is the person's", method, path)
			}
		}
	}
	if (Key{}).Allows("GET", "/api/tasks") {
		t.Error("a key without a scope opens nothing")
	}
}

func TestTheGitHubIssuesAreThePersonsOnly(t *testing.T) {
	tasks, viewer := Key{Scope: ScopeTasks}, Key{Scope: ScopeViewer}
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

func TestGuardLetsAKeyReachTasksOnly(t *testing.T) {
	dir := t.TempDir()
	devices, _ := OpenDevices(dir)
	keys := openKeys(t, dir)
	g := NewGuard(testToken, devices, keys)
	h := g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "caller="+CallerName(r.Context())+" device="+DeviceID(r.Context()))
	}))
	key, rec, _ := keys.Mint("GOG")

	if code, body := withKey(h, "/api/tasks?view=open", key); code != 200 || body != "caller=GOG device=" {
		t.Fatalf("tasks with the key: %d %q", code, body)
	}
	if code, body := withKey(h, "/api/tasks/3/comments", key); code != 200 || body != "caller=GOG device=" {
		t.Fatalf("a task's comments with the key: %d %q", code, body)
	}
	if code, body := withKey(h, "/api/roster", key); code != 200 || body != "caller=GOG device=" {
		t.Fatalf("a read of the roster with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "POST", "/api/recap", key); code != 403 || body != "this key is for tasks and reading only" {
		t.Fatalf("a write to a read route with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "POST", "/api/submit", key); code != 403 || body != "this key is for tasks and reading only" {
		t.Fatalf("submit with the key: %d %q", code, body)
	}
	if code, body := withKeyMethod(h, "POST", "/api/question/answer", key); code != 403 || body != "this key is for tasks and reading only" {
		t.Fatalf("answering a question with the key: %d %q", code, body)
	}
	if code, _ := withKey(h, "/api/agent-keys", key); code != 403 {
		t.Fatalf("the keys with a key: %d", code)
	}
	for _, path := range []string{"/api/timelapse", "/api/timelapse/recordings?machine=local&pane=w1:p1", "/api/timelapse/recordings/20261112T140000Z-abcdef", "/api/timelapse/search?q=failed"} {
		if code, _ := withKey(h, path, key); code != 403 {
			t.Fatalf("%s with a key: %d", path, code)
		}
	}
	if code, _ := withKey(h, "/api/tasks", KeyPrefix+strings.Repeat("f", 48)); code != 401 {
		t.Fatalf("a wrong key: %d", code)
	}
	if code, body := withKey(h, "/api/roster", testToken); code != 200 || body != "caller= device=" {
		t.Fatalf("the token: %d %q", code, body)
	}
	if _, err := keys.Revoke(rec.ID); err != nil {
		t.Fatal(err)
	}
	if code, _ := withKey(h, "/api/tasks", key); code != 401 {
		t.Fatalf("a revoked key: %d", code)
	}

	bare := NewGuard(testToken, devices, nil).Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	if code, _ := withKey(bare, "/api/tasks", key); code != 401 {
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
	key, _, err := keys.Mint("   ")
	if err != nil {
		t.Fatal(err)
	}
	if code, body := withKeyMethod(h, "POST", "/api/tasks/7/start", key); code != 200 || body == "caller=" {
		t.Fatalf("a key with no name reads as the person: %d %q", code, body)
	}
}

func TestKeysUnderConcurrentUse(t *testing.T) {
	keys := openKeys(t, t.TempDir())
	key, _, _ := keys.Mint("GOG")
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				keys.Check(key)
				if i == 0 {
					keys.Mint("Roofr")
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
	} else if ok, err := keys.RevokeScoped(viewer.ID, ScopeTasks); err != nil || ok {
		t.Fatalf("an agent key's route revoked a viewer link: %v %v", ok, err)
	} else if !keys.Has(viewer.ID) {
		t.Fatal("the viewer link was taken away by the wrong route")
	} else if ok, err := keys.RevokeScoped(viewer.ID, ScopeViewer); err != nil || !ok {
		t.Fatalf("its own route: %v %v", ok, err)
	}
}
