package feed

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

func TestAddListKeepsNewestFirstAndBounded(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	if s.LastID() != 0 || len(s.List(10)) != 0 {
		t.Fatalf("a fresh feed is empty")
	}
	for i := 0; i < Max+5; i++ {
		s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "ws finished"})
	}
	all := s.List(0)
	if len(all) != Max {
		t.Fatalf("kept %d, want %d", len(all), Max)
	}
	if all[0].ID != int64(Max+5) || all[1].ID != int64(Max+4) {
		t.Errorf("newest first: %d, %d", all[0].ID, all[1].ID)
	}
	if s.LastID() != int64(Max+5) {
		t.Errorf("LastID %d", s.LastID())
	}
	if got := s.List(2); len(got) != 2 || got[0].At.IsZero() {
		t.Errorf("List(2): %+v", got)
	}
	again := New(dir)
	if again.LastID() != int64(Max+5) || len(again.List(0)) != Max {
		t.Errorf("not persisted: last %d, %d entries", again.LastID(), len(again.List(0)))
	}
}

func TestAQuietEntryIsListedButIsNoNews(t *testing.T) {
	s := New(t.TempDir())
	news := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "ws finished"})
	s.Add(Entry{Kind: "sent", Quiet: true, Machine: "local", Pane: "w1:p1", Title: "iPhone sent «yes» to ws · w1:p1"})
	if got := s.LastID(); got != news.ID {
		t.Fatalf("LastID = %d, want the news entry %d", got, news.ID)
	}
	if list := s.List(0); len(list) != 2 || !list[0].Quiet || list[1].Quiet {
		t.Fatalf("List: %+v", list)
	}
	only := New(t.TempDir())
	only.Add(Entry{Kind: "sent", Quiet: true, Title: "quiet"})
	if only.LastID() != 0 {
		t.Fatalf("a feed of quiet entries alone has no news")
	}
}

func TestNewEntriesAreUnreadAndQuietOnesAreRead(t *testing.T) {
	s := New(t.TempDir())
	news := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "ws finished"})
	quiet := s.Add(Entry{Kind: "sent", Quiet: true, Machine: "local", Pane: "w1:p1", Title: "sent"})
	list := s.List(0)
	if len(list) != 2 || list[0].ID != quiet.ID || !list[0].Quiet || list[0].Unread || list[1].ID != news.ID || !list[1].Unread {
		t.Fatalf("unread flags: %+v", list)
	}
	if s.Unread() != 1 {
		t.Fatalf("Unread = %d, want 1", s.Unread())
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, file))
	if err != nil {
		t.Fatal(err)
	}
	var stored []map[string]any
	if err := json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	for _, e := range stored {
		unread, _ := e["unread"].(bool)
		if e["id"].(float64) == float64(news.ID) && !unread {
			t.Fatalf("the unread flag is not stored: %s", raw)
		}
		if e["id"].(float64) == float64(quiet.ID) && unread {
			t.Fatalf("a quiet entry is stored unread: %s", raw)
		}
	}
}

func TestMarkTogglesReadStateAndPersists(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	first := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "one"})
	second := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "two"})
	if n, err := s.Mark([]Ref{{first.ID, first.At}}, true); n != 1 || err != nil {
		t.Fatalf("mark read: %d %v", n, err)
	}
	if s.Unread() != 1 {
		t.Fatalf("Unread = %d, want 1", s.Unread())
	}
	if n, err := s.Mark([]Ref{{first.ID, first.At}}, true); n != 0 || err != nil {
		t.Fatalf("marking a read entry read again changed %d: %v", n, err)
	}
	if n, err := s.Mark([]Ref{{ID: 999, At: time.Now()}}, false); n != 0 || err != nil {
		t.Fatalf("an unknown id changed %d: %v", n, err)
	}
	again := New(dir)
	list := again.List(0)
	if len(list) != 2 || list[0].ID != second.ID || !list[0].Unread || list[1].Unread {
		t.Fatalf("not persisted: %+v", list)
	}
	if again.Unread() != 1 {
		t.Fatalf("after a restart Unread = %d, want 1", again.Unread())
	}
	if n, err := again.Mark([]Ref{{first.ID, first.At}}, false); n != 1 || err != nil || again.Unread() != 2 {
		t.Fatalf("mark unread: %d %v, unread %d", n, err, again.Unread())
	}
}

func TestClearDeletesOnlyReadNamedEntries(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	first := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "one"})
	second := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "two"})
	if _, err := s.Mark([]Ref{{first.ID, first.At}}, true); err != nil {
		t.Fatal(err)
	}
	// the second is unread, the first is read and not named: neither may go
	if n, err := s.Clear([]Ref{{first.ID, first.At}, {second.ID, second.At}}); n != 1 || err != nil {
		t.Fatalf("clear: %d %v", n, err)
	}
	list := s.List(0)
	if len(list) != 1 || list[0].ID != second.ID || !list[0].Unread {
		t.Fatalf("what stayed: %+v", list)
	}
	again := New(dir)
	if got := again.List(0); len(got) != 1 || got[0].ID != second.ID {
		t.Fatalf("not persisted: %+v", got)
	}
}

func TestRefsNeedBothIDAndMoment(t *testing.T) {
	s := New(t.TempDir())
	e := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "one"})
	if _, err := s.Mark([]Ref{{e.ID, e.At}}, true); err != nil {
		t.Fatal(err)
	}
	stale := Ref{ID: e.ID, At: e.At.Add(time.Second)}
	if n, err := s.Mark([]Ref{stale}, false); n != 0 || err != nil || s.Unread() != 0 {
		t.Fatalf("mark with another moment changed %d (%v), unread %d", n, err, s.Unread())
	}
	if n, err := s.Clear([]Ref{stale}); n != 0 || err != nil || len(s.List(0)) != 1 {
		t.Fatalf("clear with another moment removed %d (%v)", n, err)
	}
}

func TestIDsAreNeverGivenAgain(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	var refs []Ref
	for i := 0; i < 3; i++ {
		e := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "x"})
		refs = append(refs, Ref{e.ID, e.At})
	}
	if _, err := s.Mark(refs, true); err != nil {
		t.Fatal(err)
	}
	if n, err := s.Clear(refs[len(refs)-1:]); n != 1 || err != nil {
		t.Fatalf("clear newest: %d %v", n, err)
	}
	again := New(dir)
	next := again.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "y"})
	if next.ID != 4 {
		t.Fatalf("the next id is %d, want 4", next.ID)
	}
}

func TestRequestsHaveTheirOwnRetention(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	ask := s.Add(Entry{Kind: "input", Machine: "local", Pane: "w1:p1", Title: "asks"})
	for i := 0; i < Max+5; i++ {
		s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "finished"})
	}
	all := s.List(0)
	if len(all) != Max+1 {
		t.Fatalf("kept %d entries, want %d", len(all), Max+1)
	}
	others := 0
	found := false
	for _, e := range all {
		if e.ID == ask.ID {
			found = true
			continue
		}
		others++
	}
	if !found || others != Max {
		t.Fatalf("the question %v, %d other entries kept (want %d)", found, others, Max)
	}
	if !New(dir).List(0)[len(New(dir).List(0))-1].Unread {
		t.Fatal("a request did not survive the restart")
	}

	// more requests than the bound: the three oldest requests go, then the history stays whole
	many := New(t.TempDir())
	var ids []int64
	for i := 0; i < MaxRequests+3; i++ {
		ids = append(ids, many.Add(Entry{Kind: "waiting", Machine: "local", Pane: "w1:p1", Title: "waiting"}).ID)
	}
	for i := 0; i < Max; i++ {
		many.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "finished"})
	}
	kept := many.List(0)
	requests, history := 0, 0
	gone := map[int64]bool{ids[0]: true, ids[1]: true, ids[2]: true}
	for _, e := range kept {
		if gone[e.ID] {
			t.Fatalf("the oldest request %d was kept", e.ID)
		}
		if e.Kind == "waiting" {
			requests++
		} else {
			history++
		}
	}
	if requests != MaxRequests || history != Max {
		t.Fatalf("kept %d requests and %d others, want %d and %d", requests, history, MaxRequests, Max)
	}

	// a request without a pane is ordinary history and ages out like it
	plain := New(t.TempDir())
	plain.Add(Entry{Kind: "input", Machine: "local", Title: "no pane"})
	for i := 0; i < Max; i++ {
		plain.Add(Entry{Kind: "done", Title: "finished"})
	}
	for _, e := range plain.List(0) {
		if e.Kind == "input" {
			t.Fatalf("a request without a pane stayed: %+v", e)
		}
	}
}

func TestLegacyFeedLoadsAllRead(t *testing.T) {
	dir := t.TempDir()
	legacy := `[{"id":2,"at":"2031-01-02T03:04:05Z","kind":"done","machine":"local","title":"older"},{"id":1,"at":"2031-01-02T03:04:00Z","kind":"done","machine":"local","title":"oldest"}]`
	if err := os.WriteFile(filepath.Join(dir, file), []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}
	s := New(dir)
	if s.Unread() != 0 {
		t.Fatalf("Unread = %d, want 0", s.Unread())
	}
	for _, e := range s.List(0) {
		if e.Unread {
			t.Fatalf("a legacy entry reads unread: %+v", e)
		}
	}
	if next := s.Add(Entry{Kind: "done", Title: "new"}); next.ID != 3 {
		t.Fatalf("the next id is %d, want 3", next.ID)
	}
}

func TestRevMovesWithEveryChange(t *testing.T) {
	s := New(t.TempDir())
	rev := s.Rev()
	e := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "one"})
	if s.Rev() == rev {
		t.Fatal("Add did not move Rev")
	}
	rev = s.Rev()
	s.Add(Entry{Kind: "sent", Quiet: true, Title: "quiet"})
	if s.Rev() == rev {
		t.Fatal("a quiet Add did not move Rev")
	}
	rev = s.Rev()
	if _, err := s.Mark([]Ref{{e.ID, e.At}}, true); err != nil {
		t.Fatal(err)
	}
	if s.Rev() == rev {
		t.Fatal("Mark did not move Rev")
	}
	rev = s.Rev()
	if _, err := s.Mark([]Ref{{e.ID, e.At}}, true); err != nil || s.Rev() != rev {
		t.Fatalf("a no-op Mark moved Rev: %v", err)
	}
	if _, err := s.Clear([]Ref{{ID: 999, At: time.Now()}}); err != nil || s.Rev() != rev {
		t.Fatalf("a no-op Clear moved Rev: %v", err)
	}

	// a clear of a read entry not at the head: LastID and Unread stay, Rev moves
	head := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "head"})
	last, unread, rev := s.LastID(), s.Unread(), s.Rev()
	if _, err := s.Clear([]Ref{{e.ID, e.At}}); err != nil {
		t.Fatal(err)
	}
	if s.LastID() != last || s.Unread() != unread || s.LastID() != head.ID {
		t.Fatalf("LastID %d (want %d) or Unread %d (want %d) moved", s.LastID(), last, s.Unread(), unread)
	}
	if s.Rev() == rev {
		t.Fatal("a clear not at the head did not move Rev")
	}
}

func TestRevStaysOnAWriteFailure(t *testing.T) {
	s := New(t.TempDir())
	e := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "one"})
	if _, err := s.Mark([]Ref{{e.ID, e.At}}, true); err != nil {
		t.Fatal(err)
	}
	s.dir = filepath.Join(t.TempDir(), "missing", "folder")
	rev, unread, count := s.Rev(), s.Unread(), len(s.List(0))
	if _, err := s.Mark([]Ref{{e.ID, e.At}}, false); err == nil {
		t.Fatal("a write into a missing folder succeeded")
	}
	if s.Rev() != rev || s.Unread() != unread || len(s.List(0)) != count {
		t.Fatalf("a failed Mark changed in-memory state: rev %d→%d unread %d→%d", rev, s.Rev(), unread, s.Unread())
	}
	if _, err := s.Clear([]Ref{{e.ID, e.At}}); err == nil {
		t.Fatal("a clear into a missing folder succeeded")
	}
	if s.Rev() != rev || len(s.List(0)) != count {
		t.Fatalf("a failed Clear changed in-memory state: rev %d→%d", rev, s.Rev())
	}
}

func TestIsRequestAndPendingOf(t *testing.T) {
	input := Entry{ID: 1, Kind: "input", Machine: "local", Pane: "w1:p1"}
	waiting := Entry{ID: 2, Kind: "waiting", Machine: "local", Pane: "w1:p1"}
	done := Entry{ID: 3, Kind: "done", Machine: "local", Pane: "w1:p1"}
	noPane := Entry{ID: 4, Kind: "input", Machine: "local"}
	for _, e := range []Entry{input, waiting} {
		if !IsRequest(e) {
			t.Fatalf("%s with a pane is a request", e.Kind)
		}
	}
	for _, e := range []Entry{done, noPane} {
		if IsRequest(e) {
			t.Fatalf("%+v is no request", e)
		}
	}
	cases := []struct {
		name string
		e    Entry
		now  Standing
		want string
	}{
		{"asking", input, Standing{InFleet: true, Seen: true, Open: true, Asking: true}, Asking},
		{"waiting asking", waiting, Standing{InFleet: true, Seen: true, Open: true, Asking: true}, Asking},
		{"agent without a status", input, Standing{InFleet: true, Seen: true, Open: true, Unknown: true}, Unseen},
		{"agent left, the shell holds the pane", input, Standing{InFleet: true, Seen: true, Open: true}, ""},
		{"not asking now", input, Standing{InFleet: true, Seen: true, Open: true}, ""},
		{"pane closed", input, Standing{InFleet: true, Seen: true}, ""},
		{"machine not connected or no snapshot", input, Standing{InFleet: true}, Unseen},
		{"machine gone from the fleet", input, Standing{}, ""},
		{"a done entry", done, Standing{InFleet: true, Seen: true, Open: true, Asking: true}, ""},
		{"no pane", noPane, Standing{InFleet: true, Seen: true, Open: true, Asking: true}, ""},
	}
	for _, c := range cases {
		if got := PendingOf(c.e, c.now); got != c.want {
			t.Errorf("%s: PendingOf = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestStillAsksOf(t *testing.T) {
	notFound := &coreapi.Error{Code: "pane_not_found", Message: "no terminal"}
	cases := []struct {
		name string
		now  coreapi.AgentNow
		err  error
		want bool
	}{
		{"pane gone", coreapi.AgentNow{}, notFound, false},
		{"pane gone, wrapped", coreapi.AgentNow{}, fmt.Errorf("terminal.get: %w", notFound), false},
		{"other error", coreapi.AgentNow{Status: coreapi.StatusDone}, fmt.Errorf("connection reset"), true},
		{"agent left", coreapi.AgentNow{Status: coreapi.StatusUnknown, Left: true}, nil, false},
		{"agent left while blocked", coreapi.AgentNow{Status: coreapi.StatusBlocked, Left: true}, nil, false},
		{"working", coreapi.AgentNow{Status: coreapi.StatusWorking}, nil, false},
		{"idle", coreapi.AgentNow{Status: coreapi.StatusIdle}, nil, false},
		{"done", coreapi.AgentNow{Status: coreapi.StatusDone}, nil, false},
		{"blocked", coreapi.AgentNow{Status: coreapi.StatusBlocked}, nil, true},
		{"unknown", coreapi.AgentNow{Status: coreapi.StatusUnknown}, nil, true},
		{"empty status", coreapi.AgentNow{Status: ""}, nil, true},
		{"something else", coreapi.AgentNow{Status: "weird"}, nil, true},
	}
	for _, c := range cases {
		if got := StillAsksOf(c.now, c.err); got != c.want {
			t.Errorf("%s: StillAsksOf = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestClearAsksTheCoreAboutRequests(t *testing.T) {
	build := func(t *testing.T) (*Service, []Ref) {
		t.Helper()
		s := New(t.TempDir())
		input := s.Add(Entry{Kind: "input", Machine: "local", Pane: "w1:p1", Title: "asks"})
		waiting := s.Add(Entry{Kind: "waiting", Machine: "local", Pane: "w1:p1", Title: "still waiting"})
		done := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "finished"})
		refs := []Ref{{input.ID, input.At}, {waiting.ID, waiting.At}, {done.ID, done.At}}
		if _, err := s.Mark(refs, true); err != nil {
			t.Fatal(err)
		}
		return s, refs
	}

	// the core says it still asks: both requests stay, the finish goes
	s, refs := build(t)
	calls := 0
	s.Standing = func(string, string) Standing { return Standing{InFleet: true, Seen: true, Open: true} } // the cache says not asking
	s.StillAsks = func(machine, pane string) bool { calls++; return machine == "local" && pane == "w1:p1" }
	if n, err := s.Clear(refs); n != 1 || err != nil {
		t.Fatalf("clear with the core asking: %d %v", n, err)
	}
	if calls != 1 {
		t.Fatalf("StillAsks called %d times for one pane, want 1", calls)
	}
	left := s.List(0)
	if len(left) != 2 || left[0].Kind != "waiting" || left[1].Kind != "input" {
		t.Fatalf("what stayed: %+v", left)
	}

	// the core says nothing waits: all three go
	s, refs = build(t)
	s.StillAsks = func(string, string) bool { return false }
	if n, err := s.Clear(refs); n != 3 || err != nil {
		t.Fatalf("clear with the core answered: %d %v", n, err)
	}
	if len(s.List(0)) != 0 {
		t.Fatalf("what stayed: %+v", s.List(0))
	}

	// no hook at all: every request is kept
	s, refs = build(t)
	if n, err := s.Clear(refs); n != 1 || err != nil {
		t.Fatalf("clear without a hook: %d %v", n, err)
	}
	if left := s.List(0); len(left) != 2 {
		t.Fatalf("what stayed: %+v", left)
	}
}

func TestClearDoesNotHoldTheLockAcrossTheHook(t *testing.T) {
	s := New(t.TempDir())
	input := s.Add(Entry{Kind: "input", Machine: "local", Pane: "w1:p1", Title: "asks"})
	refs := []Ref{{input.ID, input.At}}
	if _, err := s.Mark(refs, true); err != nil {
		t.Fatal(err)
	}
	// the hook reads and lists the service itself: under the lock this would hang
	s.StillAsks = func(string, string) bool {
		_ = s.Unread()
		_ = s.List(1)
		return true
	}
	done := make(chan error, 1)
	go func() {
		_, err := s.Clear(refs)
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Clear held the lock across StillAsks")
	}
	if len(s.List(0)) != 1 {
		t.Fatal("the request went while the core said it still asked")
	}
}

func TestClearKeepsAnEntryMarkedUnreadMeanwhile(t *testing.T) {
	s := New(t.TempDir())
	ask := s.Add(Entry{Kind: "input", Machine: "local", Pane: "w1:p1", Title: "asks"})
	done := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "finished"})
	askRef, doneRef := Ref{ask.ID, ask.At}, Ref{done.ID, done.At}
	if _, err := s.Mark([]Ref{askRef, doneRef}, true); err != nil {
		t.Fatal(err)
	}
	// another device marks the question unread between the core's answer and the write
	s.StillAsks = func(string, string) bool {
		_, _ = s.Mark([]Ref{askRef}, false)
		return false
	}
	if n, err := s.Clear([]Ref{askRef, doneRef}); n != 1 || err != nil {
		t.Fatalf("clear: %d %v", n, err)
	}
	left := s.List(0)
	if len(left) != 1 || left[0].ID != ask.ID || !left[0].Unread {
		t.Fatalf("what stayed: %+v", left)
	}
}

func TestListHintsRequestsAndNeverStoresPending(t *testing.T) {
	dir := t.TempDir()
	s := New(dir)
	input := s.Add(Entry{Kind: "input", Machine: "local", Pane: "w1:p1", Title: "asks"})
	done := s.Add(Entry{Kind: "done", Machine: "local", Pane: "w1:p1", Title: "finished"})
	s.Standing = func(machine, pane string) Standing {
		return Standing{InFleet: true, Seen: true, Open: true, Asking: machine == "local" && pane == "w1:p1"}
	}
	list := s.List(0)
	if list[0].ID != done.ID || list[1].ID != input.ID {
		t.Fatalf("order: %+v", list)
	}
	if list[0].Pending != "" || list[1].Pending != Asking {
		t.Fatalf("pending hints: done %q, input %q", list[0].Pending, list[1].Pending)
	}
	s.Standing = func(string, string) Standing { return Standing{InFleet: true} }
	if got := s.List(0)[1].Pending; got != Unseen {
		t.Fatalf("pending hint with the machine away: %q", got)
	}
	for _, step := range []func(){
		func() { s.Add(Entry{Kind: "done", Title: "x"}) },
		func() { _, _ = s.Mark([]Ref{{input.ID, input.At}}, true) },
		func() { _, _ = s.Clear([]Ref{{done.ID, done.At}}) },
	} {
		step()
		raw, err := os.ReadFile(filepath.Join(dir, file))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw), `"pending"`) {
			t.Fatalf("feed.json stores a pending hint: %s", raw)
		}
	}
}
