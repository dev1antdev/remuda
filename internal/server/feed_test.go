package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/dev1antdev/remuda/internal/feed"
)

// feedServer is a server with nothing but its activity over a fresh state folder.
func feedServer(t *testing.T) (*Server, *http.ServeMux) {
	t.Helper()
	s := &Server{Feed: feed.New(t.TempDir())}
	mux := http.NewServeMux()
	s.feedRoutes(mux)
	return s, mux
}

// feedEntries is GET /api/feed as the page reads it: the entries in the server's own JSON shape.
func feedEntries(t *testing.T, mux *http.ServeMux, query string) []map[string]any {
	t.Helper()
	code, out := jsonCall(mux, "GET", "/api/feed"+query, "", "")
	if code != 200 {
		t.Fatalf("GET /api/feed%s: %d %v", query, code, out)
	}
	list, _ := out["entries"].([]any)
	entries := make([]map[string]any, 0, len(list))
	for _, e := range list {
		entries = append(entries, e.(map[string]any))
	}
	return entries
}

// refOf is one entry as the page names it back: its number and the moment it was given at, untouched.
func refOf(e map[string]any) map[string]any {
	return map[string]any{"id": e["id"], "at": e["at"]}
}

func postJSON(t *testing.T, body any) string {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func TestFeedRoutesNameAndReadEntries(t *testing.T) {
	s, mux := feedServer(t)
	first := s.Feed.Add(feed.Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "one"})
	s.Feed.Add(feed.Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "two"})
	entries := feedEntries(t, mux, "")
	if len(entries) != 2 {
		t.Fatalf("entries: %v", entries)
	}
	if unread, _ := entries[0]["unread"].(bool); !unread {
		t.Fatalf("a new entry is not unread: %v", entries[0])
	}
	body := postJSON(t, map[string]any{"entries": []any{refOf(entries[0])}, "read": true})
	code, out := jsonCall(mux, "POST", "/api/feed/read", "", body)
	if code != 200 || out["changed"] != float64(1) || out["unread"] != float64(1) {
		t.Fatalf("mark read: %d %v", code, out)
	}
	if got := feedEntries(t, mux, ""); len(got) != 2 || got[0]["unread"] != nil {
		t.Fatalf("after marking: %v", got)
	}

	// the same number with another moment reaches nothing
	stale := postJSON(t, map[string]any{"entries": []any{map[string]any{"id": first.ID, "at": "2031-01-01T00:00:00Z"}}, "read": false})
	if code, out := jsonCall(mux, "POST", "/api/feed/read", "", stale); code != 200 || out["changed"] != float64(0) {
		t.Fatalf("stale ref: %d %v", code, out)
	}

	// marking unread again
	body = postJSON(t, map[string]any{"entries": []any{refOf(entries[0])}, "read": false})
	if code, out := jsonCall(mux, "POST", "/api/feed/read", "", body); code != 200 || out["unread"] != float64(2) {
		t.Fatalf("mark unread: %d %v", code, out)
	}
}

func TestFeedRoutesRefuseWhatAPageCannotSend(t *testing.T) {
	_, mux := feedServer(t)
	valid := map[string]any{"entries": []any{map[string]any{"id": 1, "at": "2031-01-02T03:04:05Z"}}, "read": true}
	raw := func(v any) string {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	many := make([]any, feed.Max+feed.MaxRequests+1)
	for i := range many {
		many[i] = map[string]any{"id": i + 1, "at": "2031-01-02T03:04:05Z"}
	}
	cases := []struct{ name, path, body string }{
		{"no entries", "/api/feed/read", raw(map[string]any{"entries": []any{}, "read": true})},
		{"too many", "/api/feed/read", raw(map[string]any{"entries": many, "read": true})},
		{"no read", "/api/feed/read", raw(map[string]any{"entries": valid["entries"]})},
		{"no id", "/api/feed/read", raw(map[string]any{"entries": []any{map[string]any{"at": "2031-01-02T03:04:05Z"}}, "read": true})},
		{"no at", "/api/feed/read", raw(map[string]any{"entries": []any{map[string]any{"id": 1}}, "read": true})},
		{"clear without entries", "/api/feed/clear", raw(map[string]any{"entries": []any{}})},
		{"clear with no at", "/api/feed/clear", raw(map[string]any{"entries": []any{map[string]any{"id": 1}}})},
		{"bad json", "/api/feed/read", `{"entries":`},
	}
	for _, c := range cases {
		if code, _ := jsonCall(mux, "POST", c.path, "", c.body); code != 400 {
			t.Errorf("%s: %d, want 400", c.name, code)
		}
	}
	if code, _ := jsonCall(mux, "POST", "/api/feed/clear", "", raw(valid)); code != 200 {
		t.Fatalf("a valid clear was refused: %d", code)
	}
}

func TestFeedListCarriesUpToFourHundred(t *testing.T) {
	dir := t.TempDir()
	// written as the file holds them: 350 entries without any Add's writes
	entries := make([]feed.Entry, 0, 350)
	for i := 0; i < 350; i++ {
		entries = append(entries, feed.Entry{ID: int64(350 - i), Kind: "done", Machine: "local", Title: "e"})
	}
	raw, err := json.Marshal(entries)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "feed.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	s := &Server{Feed: feed.New(dir)}
	mux := http.NewServeMux()
	s.feedRoutes(mux)
	if got := feedEntries(t, mux, "?limit=400"); len(got) != 350 {
		t.Fatalf("limit=400 gave %d entries, want 350", len(got))
	}
	if got := feedEntries(t, mux, "?limit=300"); len(got) != 300 {
		t.Fatalf("limit=300 gave %d entries, want 300", len(got))
	}
}

func TestFeedPendingHintAndClearKeepRequests(t *testing.T) {
	s, mux := feedServer(t)
	input := s.Feed.Add(feed.Entry{Kind: "input", Machine: "local", Pane: "w1:p1", Title: "asks"})
	done := s.Feed.Add(feed.Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "finished"})
	mark := postJSON(t, map[string]any{
		"entries": []any{
			map[string]any{"id": input.ID, "at": input.At},
			map[string]any{"id": done.ID, "at": done.At},
		},
		"read": true,
	})
	if code, out := jsonCall(mux, "POST", "/api/feed/read", "", mark); code != 200 || out["changed"] != float64(2) {
		t.Fatalf("mark read: %d %v", code, out)
	}

	// the cache says the pane asks now: the entry carries the hint
	s.Feed.Standing = func(string, string) feed.Standing {
		return feed.Standing{InFleet: true, Seen: true, Open: true, Asking: true}
	}
	entries := feedEntries(t, mux, "")
	hinted := false
	for _, e := range entries {
		if e["id"] == float64(input.ID) && e["pending"] == feed.Asking {
			hinted = true
		}
		if e["id"] == float64(done.ID) && e["pending"] != nil {
			t.Fatalf("a finish carries a hint: %v", e)
		}
	}
	if !hinted {
		t.Fatalf("the read input carries no asking hint: %v", entries)
	}

	// the core still says it asks: the request stays, the finish goes
	s.Feed.StillAsks = func(string, string) bool { return true }
	clearAll := postJSON(t, map[string]any{"entries": []any{refOf(entries[0]), refOf(entries[1])}})
	code, out := jsonCall(mux, "POST", "/api/feed/clear", "", clearAll)
	if code != 200 || out["cleared"] != float64(1) || out["unread"] != float64(0) {
		t.Fatalf("clear while the core asks: %d %v", code, out)
	}
	if left := feedEntries(t, mux, ""); len(left) != 1 || left[0]["id"] != float64(input.ID) {
		t.Fatalf("what stayed: %v", left)
	}

	// a stale hint: the cache still says asking, the core now says done → the request goes
	left := feedEntries(t, mux, "")
	s.Feed.StillAsks = func(string, string) bool { return false }
	clearOne := postJSON(t, map[string]any{"entries": []any{refOf(left[0])}})
	if code, out := jsonCall(mux, "POST", "/api/feed/clear", "", clearOne); code != 200 || out["cleared"] != float64(1) {
		t.Fatalf("clear with a stale hint: %d %v", code, out)
	}
	if len(feedEntries(t, mux, "")) != 0 {
		t.Fatal("the request stayed although the core said done")
	}
}

func TestFeedClearNeverTouchesUnread(t *testing.T) {
	s, mux := feedServer(t)
	unread := s.Feed.Add(feed.Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "unread"})
	read := s.Feed.Add(feed.Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "read"})
	if code, out := jsonCall(mux, "POST", "/api/feed/read", "", postJSON(t, map[string]any{
		"entries": []any{map[string]any{"id": read.ID, "at": read.At}}, "read": true,
	})); code != 200 || out["changed"] != float64(1) {
		t.Fatalf("mark read: %d %v", code, out)
	}
	entries := feedEntries(t, mux, "")
	body := postJSON(t, map[string]any{"entries": []any{refOf(entries[0]), refOf(entries[1])}})
	if code, out := jsonCall(mux, "POST", "/api/feed/clear", "", body); code != 200 || out["cleared"] != float64(1) || out["unread"] != float64(1) {
		t.Fatalf("clear: %d %v", code, out)
	}
	left := feedEntries(t, mux, "")
	if len(left) != 1 || left[0]["id"] != float64(unread.ID) {
		t.Fatalf("what stayed: %v", left)
	}
}
