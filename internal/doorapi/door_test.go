package doorapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFindDoorPrefersTheEnvironmentThenTheFiles(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("REMUDA_STATE_DIR", dir)
	t.Setenv(EnvKey, "")
	t.Setenv(EnvURL, "")
	if _, err := FindDoor(); err == nil || !strings.Contains(err.Error(), KeyFile) {
		t.Fatalf("without a key the door opens: %v", err)
	}
	os.WriteFile(filepath.Join(dir, KeyFile), []byte("rk_abc\n"), 0o600)
	d, err := FindDoor()
	if err != nil || d.Key != "rk_abc" || d.URL != DefaultURL {
		t.Fatalf("the key file alone: %+v %v", d, err)
	}
	os.WriteFile(filepath.Join(dir, URLFile), []byte("http://127.0.0.1:7318/\n"), 0o600)
	if d, _ = FindDoor(); d.URL != "http://127.0.0.1:7318" {
		t.Errorf("the url file, trimmed: %q", d.URL)
	}
	t.Setenv(EnvKey, "rk_env")
	t.Setenv(EnvURL, "http://127.0.0.1:7443")
	if d, _ = FindDoor(); d.Key != "rk_env" || d.URL != "http://127.0.0.1:7443" {
		t.Errorf("the environment wins: %+v", d)
	}
}

func TestARefusedKeyBecomesAnError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer rk_good" {
			w.WriteHeader(401)
			w.Write([]byte("unauthorized\n"))
			return
		}
		w.Write([]byte(`{"version":"v0.8.4","machines":[]}`))
	}))
	defer srv.Close()
	if _, err := New(Door{URL: srv.URL, Key: "rk_bad"}).Roster(); err == nil || !strings.Contains(err.Error(), "refused the key") {
		t.Fatalf("a refused key: %v", err)
	}
	if roster, err := New(Door{URL: srv.URL, Key: "rk_good"}).Roster(); err != nil || roster.Version != "v0.8.4" {
		t.Fatalf("the roster: %+v %v", roster, err)
	}
}

// TestAFollowingClientGoesWhereTheDoorMoved: the cockpit reconnected and left another address and key, and a client
// that was already running uses them; with the files gone it keeps the door it had, and New never looks again.
func TestAFollowingClientGoesWhereTheDoorMoved(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("REMUDA_STATE_DIR", dir)
	t.Setenv(EnvKey, "")
	t.Setenv(EnvURL, "")
	var heard []string
	listen := func(name string) *httptest.Server {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			heard = append(heard, name+" "+r.Header.Get("Authorization"))
			w.Write([]byte("{}"))
		}))
		t.Cleanup(srv.Close)
		return srv
	}
	first, second := listen("first"), listen("second")
	place := func(url, key string) {
		os.WriteFile(filepath.Join(dir, URLFile), []byte(url+"\n"), 0o600)
		os.WriteFile(filepath.Join(dir, KeyFile), []byte(key+"\n"), 0o600)
	}
	place(first.URL, "rk_one")
	door, err := FindDoor()
	if err != nil {
		t.Fatal(err)
	}
	following, fixed := Following(door), New(door)
	place(second.URL, "rk_two")
	if _, err := following.Roster(); err != nil {
		t.Fatal(err)
	}
	if _, err := fixed.Roster(); err != nil {
		t.Fatal(err)
	}
	os.Remove(filepath.Join(dir, KeyFile))
	if _, err := following.Roster(); err != nil {
		t.Fatal(err)
	}
	want := "second Bearer rk_two|first Bearer rk_one|first Bearer rk_one"
	if got := strings.Join(heard, "|"); got != want {
		t.Fatalf("heard %s, want %s", got, want)
	}
}

// TestAFollowingClientWaitsForTheFirstDoor: started before any door was placed, it says why and then uses the first.
func TestAFollowingClientWaitsForTheFirstDoor(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("REMUDA_STATE_DIR", dir)
	t.Setenv(EnvKey, "")
	t.Setenv(EnvURL, "")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("{}")) }))
	defer srv.Close()
	door, _ := FindDoor()
	client := Following(door)
	if _, err := client.Roster(); err == nil || !strings.Contains(err.Error(), KeyFile) {
		t.Fatalf("no door yet: %v", err)
	}
	os.WriteFile(filepath.Join(dir, URLFile), []byte(srv.URL+"\n"), 0o600)
	os.WriteFile(filepath.Join(dir, KeyFile), []byte("rk_first\n"), 0o600)
	if _, err := client.Roster(); err != nil {
		t.Fatal(err)
	}
}

// Progress is the door's one write: the calling agent's own progress line goes as PUT /api/progress with the pane and
// the text, and a refusal comes back as the cockpit's words.
func TestProgressWritesTheAgentsOwnLine(t *testing.T) {
	var method, path, bearer, pane, text string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method, path, bearer = r.Method, r.URL.Path, r.Header.Get("Authorization")
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("body: %v", err)
		}
		pane, text = body["pane"], body["text"]
		if text == "refuse" {
			w.WriteHeader(403)
			w.Write([]byte(`{"error":"this key is not the one remuda holds for gog now"}`))
			return
		}
		w.Write([]byte(`{"pane":"t1","agent":"claude","text":"running tests"}`))
	}))
	defer srv.Close()
	client := New(Door{URL: srv.URL, Key: "rk_good"})
	if err := client.Progress("t1", "running tests"); err != nil {
		t.Fatal(err)
	}
	if method != "PUT" || path != "/api/progress" || bearer != "Bearer rk_good" || pane != "t1" || text != "running tests" {
		t.Fatalf("sent %s %s %q %q %q", method, path, bearer, pane, text)
	}
	err := client.Progress("t1", "refuse")
	var refusal *Error
	if !errors.As(err, &refusal) || refusal.Status != 403 || !strings.Contains(err.Error(), "not the one remuda holds") {
		t.Fatalf("a refusal: %v", err)
	}
}
