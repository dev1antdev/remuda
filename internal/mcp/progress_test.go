package mcp

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/dev1antdev/remuda/internal/doorapi"
)

func TestProgressUpdateSendsTheTerminalsOwnPane(t *testing.T) {
	var method, path, auth string
	var body map[string]string
	calls := new(atomic.Int32)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		method, path, auth = r.Method, r.URL.Path, r.Header.Get("Authorization")
		body = nil
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("body: %v", err)
		}
		w.Write([]byte(`{"pane":"t7","agent":"claude","text":"Running tests"}`))
	}))
	defer srv.Close()
	tools := &Tools{Client: doorapi.New(doorapi.Door{URL: srv.URL, Key: "rk_good"}), Source: "t7"}

	out, err := tools.Call("progress_update", json.RawMessage(`{"text":"Running tests"}`))
	if err != nil {
		t.Fatal(err)
	}
	if method != "PUT" || path != "/api/progress" || auth != "Bearer rk_good" || body["pane"] != "t7" || body["text"] != "Running tests" {
		t.Fatalf("sent %s %s %q %+v", method, path, auth, body)
	}
	if !strings.Contains(out, "Running tests") {
		t.Fatalf("answered %q", out)
	}

	if out, err := tools.Call("progress_update", json.RawMessage(`{"text":"  "}`)); err != nil || !strings.Contains(out, "cleared") {
		t.Fatalf("clearing: %q, %v", out, err)
	}

	// outside a terminal remuda runs, nothing is sent
	before := calls.Load()
	quiet := &Tools{Client: doorapi.New(doorapi.Door{URL: srv.URL, Key: "rk_good"})}
	if _, err := quiet.Call("progress_update", json.RawMessage(`{"text":"x"}`)); err == nil || !strings.Contains(err.Error(), "RC_TERMINAL_ID") {
		t.Fatalf("outside a terminal: %v", err)
	}
	if calls.Load() != before {
		t.Fatal("a request went out with no pane")
	}
}
