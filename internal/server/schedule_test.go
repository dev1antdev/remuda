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

	"github.com/dev1antdev/remuda/internal/schedule"
)

// A schedule the store could not delete on disk is not said to be gone: the route answers the failure.
func TestADeleteThatCouldNotBeSavedIsAFailure(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "schedules.json"), []byte(`[{"id":"a","enabled":"true"}]`), 0o600); err != nil {
		t.Fatal(err)
	}
	s := &Server{Schedules: schedule.New(dir, nil, nil)}
	api := http.NewServeMux()
	s.scheduleRoutes(api)
	rec := httptest.NewRecorder()
	api.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/api/schedules/a", nil))
	if rec.Code == http.StatusOK || !strings.Contains(rec.Body.String(), "unreadable") {
		t.Fatalf("a delete the store could not save: %d %s", rec.Code, rec.Body)
	}
}

// The spend route answers a schedule's runs over the viewer's period, with the default and the 90-day cap.
func TestScheduleSpendRoute(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().UTC()
	promptSince := now.Add(-2 * 24 * time.Hour).Truncate(time.Second)
	book, _ := json.Marshal(map[string]any{
		"since":        now.Add(-100 * 24 * time.Hour),
		"prompt_since": promptSince,
		"runs": []map[string]any{
			{"id": "r1", "schedule": "sc", "machine": "local", "pane": "w1:p1", "at": now, "spent": map[string]any{"input": 100, "output": 10, "cost": 0.5, "turns": 1}},
			{"id": "r2", "schedule": "sc", "machine": "local", "pane": "w1:p1", "at": now.Add(-72 * time.Hour)},
			{"id": "r3", "schedule": "sc", "machine": "local", "pane": "w1:p1", "at": now.Add(-40 * 24 * time.Hour)},
		},
	})
	if err := os.WriteFile(filepath.Join(dir, "schedule-runs.json"), book, 0o600); err != nil {
		t.Fatal(err)
	}
	s := &Server{Schedules: schedule.New(dir, nil, nil)}
	api := http.NewServeMux()
	s.scheduleRoutes(api)
	get := func(query string) map[string]any {
		t.Helper()
		rec := httptest.NewRecorder()
		api.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/schedules/spend"+query, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s: %d %s", query, rec.Code, rec.Body)
		}
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	runs := func(out map[string]any) float64 {
		sc, _ := out["schedules"].(map[string]any)["sc"].(map[string]any)
		if sc == nil {
			return 0
		}
		return sc["runs"].(float64)
	}
	if out := get("?days=1&tz=UTC"); runs(out) != 1 || out["days"].(float64) != 1 {
		t.Fatalf("days=1: %v", out)
	}
	if out := get("?days=7&tz=UTC"); runs(out) != 2 || out["days"].(float64) != 7 {
		t.Fatalf("days=7: %v", out)
	}
	if out := get("?days=500&tz=UTC"); runs(out) != 3 || out["days"].(float64) != 90 {
		t.Fatalf("days=500 should be clamped to 90: %v", out)
	}
	out := get("")
	if runs(out) != 2 || out["days"].(float64) != 7 {
		t.Fatalf("no days should default to 7: %v", out)
	}
	if out["since"] == "" {
		t.Fatalf("the answer should name the period's start: %v", out)
	}
	if got := out["prompt_counted_since"]; got != promptSince.UTC().Format(time.RFC3339) {
		t.Fatalf("prompt_counted_since = %v, want %v", got, promptSince.UTC().Format(time.RFC3339))
	}
	if _, ok := out["counted_since"]; ok {
		t.Fatalf("counted_since is replaced by counted: %v", out)
	}
	c, _ := out["counted"].(map[string]any)
	if c["claude"] == nil || c["claude"] == "" || c["codex"] == nil || c["codex"] == "" || len(c) != 2 {
		t.Fatalf("counted agents: %v", out["counted"])
	}
	if n, _ := out["not_on_windows"].([]any); len(n) != 1 || n[0] != "codex" {
		t.Fatalf("not counted on Windows: %v", out["not_on_windows"])
	}
}
