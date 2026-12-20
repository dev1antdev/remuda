package limits

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/transcript"
)

type pushes struct {
	mu   sync.Mutex
	sent []push.Payload
}

func (p *pushes) notify(x push.Payload) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sent = append(p.sent, x)
}

func (p *pushes) titles() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []string
	for _, x := range p.sent {
		out = append(out, x.Title)
	}
	return out
}

// reading is a machine's legacy answer carrying Claude's 5-hour window at the use given
func reading(claude5h float64) string {
	return legacyMarker + script.RS + "\n" + `{"at":"2026-11-04T10:05:00Z","rate_limits":{"five_hour":{"used_percentage":` + strconv.FormatFloat(claude5h, 'f', -1, 64) + `,"resets_at":1793801000}}}` + "\n" + script.RS + "\n\n"
}

// rooted is a machine as the limits reader sees it: a host whose reader knows the session folders its agents named.
type rooted struct {
	*shell.Fake
	roots transcript.Roots
}

func (h rooted) TranscriptRoots() transcript.Roots { return h.roots }

// TestReadAsksForACodexHomeItsAgentNamed: a machine is handed the folders its Codex named for itself, once each, and
// its home's own only in the script's own $HOME spelling.
func TestReadAsksForACodexHomeItsAgentNamed(t *testing.T) {
	home, named := "/home/me", "/srv/codex/sessions"
	host := rooted{
		Fake:  &shell.Fake{Name: "gog", Dir: home, Remote: true, Answer: func(string) (string, error) { return reading(50), nil }},
		roots: transcript.Roots{transcript.Codex: {home + "/.codex/sessions", named}},
	}
	s := New(t.TempDir())
	s.Read(host, "GOG")
	ran := host.Scripts()
	if len(ran) != 1 || !strings.Contains(ran[0], script.Quote(named)) {
		t.Fatalf("scripts: %q", ran)
	}
	if strings.Contains(ran[0], script.Quote(home+"/.codex/sessions")) {
		t.Fatalf("the home's own folder is named twice: %q", ran[0])
	}
}

func TestWarnsOncePerWindowAndLevelOnEachMachine(t *testing.T) {
	dir := t.TempDir()
	now := time.Unix(1793790000, 0)
	var got pushes
	answer := reading(50)
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return answer, nil }}
	s := New(dir)
	s.now = func() time.Time { return now }
	s.Notify = got.notify

	s.Read(host, "GOG")
	if len(got.titles()) != 0 {
		t.Fatalf("warned at 50 %%: %v", got.titles())
	}
	answer = reading(82)
	s.Read(host, "GOG")
	s.Read(host, "GOG")
	other := &shell.Fake{Name: "roofr", Remote: true, Answer: func(string) (string, error) { return answer, nil }}
	s.Read(other, "Roofr") // each machine is its own account: the same numbers there warn there too
	if titles := got.titles(); len(titles) != 2 || titles[0] != "Claude's 5-hour limit at 82 %" || titles[1] != "Claude's 5-hour limit at 82 %" {
		t.Fatalf("at 82 %%: %v", titles)
	}
	if got.sent[0].Tag == got.sent[1].Tag {
		t.Fatalf("two machines' warnings share one tag: %q", got.sent[0].Tag)
	}
	answer = reading(100)
	s.Read(host, "GOG")
	if titles := got.titles(); len(titles) != 3 || titles[2] != "Claude's 5-hour limit reached" {
		t.Fatalf("at the limit: %v", titles)
	}

	again := New(dir) // a restart remembers what was said
	again.now = s.now
	again.Notify = got.notify
	again.Read(host, "GOG")
	if len(got.titles()) != 3 {
		t.Fatalf("a restart warned again: %v", got.titles())
	}
	if r := again.Of("gog"); len(r.Windows) != 1 || r.Windows[0].Used != 100 {
		t.Fatalf("reading kept: %+v", r)
	}
	if p := got.sent[0]; p.Kind != "limits" || p.Panel != "usage" || !strings.Contains(p.Body, "read on GOG") {
		t.Fatalf("payload: %+v", p)
	}
}

func TestAWarningIsForgottenOnceItsWindowResets(t *testing.T) {
	s := New(t.TempDir())
	now := time.Unix(1793790000, 0)
	s.now = func() time.Time { return now }
	s.kept.Alerted["claude|5h|1"] = 80 // reset long ago
	s.warn("gog", "GOG", Reading{})
	if len(s.kept.Alerted) != 0 {
		t.Fatalf("kept: %v", s.kept.Alerted)
	}
}

func TestLevel(t *testing.T) {
	for used, want := range map[float64]int{0: 0, 79.9: 0, 80: 80, 99.9: 80, 100: 100, 130: 100} {
		if got := Level(used); got != want {
			t.Fatalf("Level(%v) = %d, want %d", used, got, want)
		}
	}
}

func TestAHitIsNotedAndClearedByWork(t *testing.T) {
	s := New(t.TempDir())
	hitAt := time.Date(2026, 11, 2, 3, 0, 0, 0, time.UTC)
	checked := make(chan string, 4)
	s.Check = func(machine, pane string) (Hit, bool) {
		checked <- machine + "|" + pane
		return Hit{At: hitAt, Text: "You've reached your Fable limit."}, true
	}
	changed := make(chan struct{}, 8)
	s.Changed = func() { changed <- struct{}{} }
	s.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "gog", Pane: "w1:p1"}, Kind: "claude", From: coreapi.StatusWorking, To: coreapi.StatusIdle})
	<-checked
	<-changed
	if p := s.PaneOf("gog", "w1:p1"); p == nil || p.HitAt == nil || !p.HitAt.Equal(hitAt) || p.Text == "" {
		t.Fatalf("hit: %+v", p)
	}
	s.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "gog", Pane: "w1:p1"}, Kind: "claude", From: coreapi.StatusIdle, To: coreapi.StatusWorking})
	if p := s.PaneOf("gog", "w1:p1"); p != nil {
		t.Fatalf("still noted after work began: %+v", p)
	}
	s.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "gog", Pane: "w1:p2"}, Kind: "", From: coreapi.StatusWorking, To: coreapi.StatusIdle})
	select {
	case key := <-checked:
		t.Fatalf("a shell was checked: %s", key)
	case <-time.After(50 * time.Millisecond):
	}
}

func TestObserveChecksAnAgentAtRestOnce(t *testing.T) {
	s := New(t.TempDir())
	checked := make(chan string, 4)
	s.Check = func(machine, pane string) (Hit, bool) { checked <- pane; return Hit{}, false }
	snap := &coreapi.Snapshot{Panes: []coreapi.PaneInfo{{PaneID: "p1", Agent: "claude", AgentStatus: coreapi.StatusIdle}, {PaneID: "p2", Agent: "claude", AgentStatus: coreapi.StatusWorking}, {PaneID: "p3", Agent: "codex", AgentStatus: coreapi.StatusIdle}}}
	s.Observe("gog", snap)
	s.Observe("gog", snap)
	if got := <-checked; got != "p1" {
		t.Fatalf("checked %s", got)
	}
	select {
	case got := <-checked:
		t.Fatalf("checked again: %s", got)
	case <-time.After(50 * time.Millisecond):
	}
}

func TestABookingIsSaidWhenDueAndOnlyThen(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.UTC)
	place := Place{Agent: "claude", Session: "s1", Status: coreapi.StatusIdle, Workspace: "api"}
	var said []string
	var got pushes
	dir := t.TempDir()
	s := New(dir)
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	s.Pane = func(machine, pane string) (Place, bool) { return place, pane == "p1" }
	s.Submit = func(machine, pane, text string) error { said = append(said, pane+":"+text); return nil }

	if err := s.Book("gog", "p1", now.Add(-time.Minute), ""); err == nil {
		t.Fatal("a moment past was booked")
	}
	if err := s.Book("gog", "p1", now.Add(9*24*time.Hour), ""); err == nil {
		t.Fatal("a booking past a week was kept")
	}
	if err := s.Book("gog", "nope", now.Add(time.Hour), ""); err == nil {
		t.Fatal("a pane that is not there was booked")
	}
	if err := s.Book("gog", "p1", now.Add(time.Hour), ""); err != nil {
		t.Fatal(err)
	}
	if p := s.PaneOf("gog", "p1"); p == nil || p.ContinueAt == nil || !p.ContinueAt.Equal(now.Add(time.Hour)) {
		t.Fatalf("booking: %+v", p)
	}
	s.Tick()
	if len(said) != 0 {
		t.Fatalf("said before due: %v", said)
	}
	if kept := New(dir); len(kept.kept.Bookings) != 1 {
		t.Fatalf("a restart lost the booking: %+v", kept.kept.Bookings)
	}
	now = now.Add(time.Hour)
	s.Tick()
	if len(said) != 1 || said[0] != "p1:continue" {
		t.Fatalf("said: %v", said)
	}
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Continued api after the limit reset" {
		t.Fatalf("pushes: %v", titles)
	}
	s.Tick()
	if len(said) != 1 || s.PaneOf("gog", "p1") != nil {
		t.Fatalf("said twice, or kept: %v", said)
	}
}

func TestABookingStandsDownForAnotherConversationAQuestionOrWork(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		name   string
		place  Place
		gone   bool
		pushed string
	}{
		{"working again", Place{Agent: "claude", Session: "s1", Status: coreapi.StatusWorking, Workspace: "api"}, false, ""},
		{"a question", Place{Agent: "claude", Session: "s1", Status: coreapi.StatusBlocked, Workspace: "api"}, false, "Nothing continued in api"},
		{"another conversation", Place{Agent: "claude", Session: "s2", Status: coreapi.StatusIdle, Workspace: "api"}, false, "Nothing continued in api"},
		{"the agent left", Place{Workspace: "api"}, false, "Nothing continued in api"},
		{"closed", Place{}, true, "Nothing continued after the limit reset"},
	} {
		t.Run(c.name, func(t *testing.T) {
			var got pushes
			submitted := false
			s := New(t.TempDir())
			s.now = func() time.Time { return now }
			s.Notify = got.notify
			s.Submit = func(string, string, string) error { submitted = true; return nil }
			s.kept.Bookings["gog|p1"] = Booking{Machine: "gog", Pane: "p1", Session: "s1", At: now, Text: "continue"}
			s.Pane = func(string, string) (Place, bool) { return c.place, !c.gone }
			s.Tick()
			if submitted {
				t.Fatal("said it")
			}
			titles := got.titles()
			if c.pushed == "" && len(titles) != 0 || c.pushed != "" && (len(titles) != 1 || titles[0] != c.pushed) {
				t.Fatalf("pushes: %v", titles)
			}
		})
	}
}

func TestARefusedBookingSaysWhy(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.UTC)
	var got pushes
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	s.Pane = func(string, string) (Place, bool) {
		return Place{Agent: "claude", Session: "s1", Status: coreapi.StatusIdle, Workspace: "api"}, true
	}
	s.Submit = func(string, string, string) error { return errors.New("the agent is busy with a menu") }
	s.kept.Bookings["gog|p1"] = Booking{Machine: "gog", Pane: "p1", Session: "s1", At: now, Text: "continue"}
	s.Tick()
	if len(got.sent) != 1 || got.sent[0].Title != "Could not continue api" || got.sent[0].Body != "the agent is busy with a menu" {
		t.Fatalf("pushes: %+v", got.sent)
	}
}

func TestAClosedPaneTakesItsBookingAndHitWithIt(t *testing.T) {
	s := New(t.TempDir())
	s.hits["gog|p1"] = Hit{At: time.Now()}
	s.kept.Bookings["gog|p1"] = Booking{Machine: "gog", Pane: "p1", At: time.Now().Add(time.Hour)}
	s.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "gog", Pane: "p1"}, From: coreapi.StatusIdle, To: events.Gone})
	if s.PaneOf("gog", "p1") != nil {
		t.Fatal("kept after the pane closed")
	}
	s.kept.Bookings["roofr|p1"] = Booking{Machine: "roofr", Pane: "p1", At: time.Now().Add(time.Hour)}
	s.readings["roofr"] = Reading{Wrapped: true}
	s.Forget("roofr")
	if s.PaneOf("roofr", "p1") != nil || s.Of("roofr").Wrapped {
		t.Fatal("kept after the machine went")
	}
}

func TestResetWords(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.Local)
	if got := ResetWords(now.Add(72*time.Minute), now); got != "at 11:12, in 1 h 12 min" {
		t.Fatalf("today: %q", got)
	}
	if got := ResetWords(now.Add(3*24*time.Hour), now); !strings.HasSuffix(got, "10:00, in 3 days") || strings.HasPrefix(got, "at ") {
		t.Fatalf("days ahead: %q", got)
	}
	for d, want := range map[time.Duration]string{20 * time.Second: "1 min", 40 * time.Minute: "40 min", 2 * time.Hour: "2 h", 0: "a moment"} {
		if got := Left(d); got != want {
			t.Fatalf("Left(%v) = %q, want %q", d, got, want)
		}
	}
}

func TestABookingMadeBeforeASessionIdIsNeverTypedIntoAShell(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.UTC)
	var got pushes
	submitted := false
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	s.Submit = func(string, string, string) error { submitted = true; return nil }
	s.Pane = func(string, string) (Place, bool) { return Place{Status: coreapi.StatusIdle, Workspace: "api"}, true }
	s.kept.Bookings["gog|p1"] = Booking{Machine: "gog", Pane: "p1", At: now, Text: "rm -rf build"}
	s.Tick()
	if submitted {
		t.Fatal("the booking's text went to a bare shell")
	}
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Nothing continued in api" || !strings.Contains(got.sent[0].Body, "left the pane") {
		t.Fatalf("pushes: %+v", got.sent)
	}
}

func TestAReadingLeavesOutTheWindowsResetSince(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.UTC)
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.readings["gog"] = Reading{Windows: []Window{
		{Agent: "claude", Name: "5h", Used: 100, ResetsAt: now.Add(-time.Minute)},
		{Agent: "claude", Name: "week", Used: 40, ResetsAt: now.Add(48 * time.Hour)},
	}}
	if r := s.Of("gog"); len(r.Windows) != 1 || r.Windows[0].Name != "week" {
		t.Fatalf("a machine away still shows a window that reset: %+v", r.Windows)
	}
}

func TestABookingWithNoConversationIsNotTypedIntoWhicheverOneRuns(t *testing.T) {
	now := time.Date(2026, 11, 4, 10, 0, 0, 0, time.UTC)
	var got pushes
	submitted := false
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	s.Submit = func(string, string, string) error { submitted = true; return nil }
	s.Pane = func(string, string) (Place, bool) {
		return Place{Agent: "claude", Session: "s9", Status: coreapi.StatusIdle, Workspace: "api"}, true
	}
	s.kept.Bookings["gog|p1"] = Booking{Machine: "gog", Pane: "p1", At: now, Text: "continue"}
	s.Tick()
	if submitted {
		t.Fatal("a booking with no conversation went into another")
	}
	if titles := got.titles(); len(titles) != 1 || !strings.Contains(got.sent[0].Body, "not known") {
		t.Fatalf("pushes: %+v", got.sent)
	}
}

// jsonReading marshals a machine's own JSON answer.
func jsonReading(windows []Window, accounts []Account) string {
	b, _ := json.Marshal(Reading{Windows: windows, Accounts: accounts})
	return string(b)
}

// TestAC010TheScriptRunsLimitsOrTheLegacySources: the script a machine runs begins with PATH, runs `remuda limits`
// behind the version guard for this very remuda, and falls back to the legacy sources marked as such.
func TestAC010TheScriptRunsLimitsOrTheLegacySources(t *testing.T) {
	home, named := "/home/me", "/srv/codex/sessions"
	host := rooted{
		Fake:  &shell.Fake{Name: "gog", Dir: home, Remote: true, Answer: func(string) (string, error) { return reading(50), nil }},
		roots: transcript.Roots{transcript.Codex: {home + "/.codex/sessions", named}},
	}
	s := New(t.TempDir())
	s.Read(host, "GOG")
	ran := host.Scripts()
	if len(ran) != 1 {
		t.Fatalf("scripts: %q", ran)
	}
	for _, want := range []string{script.PATH, "remuda", "-version", " limits;", "legacy", script.Quote(named)} {
		if !strings.Contains(ran[0], want) {
			t.Fatalf("the script lacks %q: %s", want, ran[0])
		}
	}
	// a machine's own JSON answer is kept as it is
	answered := jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 12, ResetsAt: time.Now().Add(time.Hour), At: time.Now()}}, []Account{{Agent: "claude", Plan: "team", At: time.Now()}})
	local := &shell.Fake{Name: "local", Answer: func(string) (string, error) { return answered, nil }}
	s.Read(local, "local")
	if r := s.Of("local"); len(r.Windows) != 1 || r.Windows[0].Used != 12 || len(r.Accounts) != 1 || r.Accounts[0].Plan != "team" {
		t.Fatalf("reading: %+v", r)
	}
	// an answer that is neither is left alone
	if _, ok := decodeReading("{not json", time.Now()); ok {
		t.Fatal("an unreadable answer was taken as a reading")
	}
}

// TestAC009AFailedAgentKeepsItsLastReading: an agent with an error keeps the plan, spend, last reading and the
// windows of its not yet reset that it last reported; an agent absent from the reading loses its windows.
func TestAC009AFailedAgentKeepsItsLastReading(t *testing.T) {
	now := testNow
	answer := jsonReading(
		[]Window{
			{Agent: "claude", Name: "week", Used: 40, ResetsAt: now.Add(48 * time.Hour), At: now},
			{Agent: "codex", Name: "5h", Used: 10, ResetsAt: now.Add(2 * time.Hour), At: now},
		},
		[]Account{
			{Agent: "claude", Plan: "team", Spend: &Spend{Used: 1, Limit: 10, Percent: 10, Currency: "USD"}, At: now},
			{Agent: "codex", Plan: "plus", At: now},
		},
	)
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return answer, nil }}
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Read(host, "GOG")

	now = testNow.Add(10 * time.Minute)
	answer = jsonReading(nil, []Account{{Agent: "claude", Error: "expired"}})
	s.Read(host, "GOG")
	r := s.Of("gog")
	if len(r.Accounts) != 1 || r.Accounts[0].Agent != "claude" || r.Accounts[0].Error != "expired" || r.Accounts[0].Plan != "team" || r.Accounts[0].Spend == nil || !r.Accounts[0].At.Equal(testNow) {
		t.Fatalf("accounts: %+v", r.Accounts)
	}
	if len(r.Windows) != 1 || r.Windows[0].Agent != "claude" || r.Windows[0].Name != "week" {
		t.Fatalf("windows kept: %+v", r.Windows)
	}
}

// TestAC011HoldsAndForecastsStayOnTheirMachine: a window read on one machine holds nothing on another, and one
// machine's readings never forecast another's window; a scoped window never holds or offers.
func TestAC011HoldsAndForecastsStayOnTheirMachine(t *testing.T) {
	now := testNow
	resets := now.Add(3 * time.Hour)
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	m1 := &shell.Fake{Name: "m1", Remote: true, Answer: func(string) (string, error) {
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 100, ResetsAt: resets, At: now}}, []Account{{Agent: "claude", At: now}}), nil
	}}
	m2 := &shell.Fake{Name: "m2", Remote: true, Answer: func(string) (string, error) {
		return jsonReading(nil, []Account{{Agent: "claude", At: now}}), nil
	}}
	s.Read(m1, "M1")
	s.Read(m2, "M2")
	if _, ok := s.Holding("m1", "claude"); !ok {
		t.Fatal("m1 was not held at 100 %")
	}
	if hold, ok := s.Holding("m2", "claude"); ok {
		t.Fatalf("m2 was held by m1's window: %+v", hold)
	}

	// one machine's recent readings forecast its own window alone
	end := now
	m3 := &shell.Fake{Name: "m3", Remote: true}
	var rising []Window
	m3.Answer = func(string) (string, error) { return jsonReading(rising, nil), nil }
	for i := 0; i < 6; i++ {
		now = end.Add(-time.Duration(5-i) * 5 * time.Minute)
		rising = []Window{{Agent: "claude", Name: "5h", Used: 40 + float64(i)*2, ResetsAt: resets, At: now}}
		s.Read(m3, "M3")
	}
	now = end
	m4 := &shell.Fake{Name: "m4", Remote: true, Answer: func(string) (string, error) {
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 50, ResetsAt: resets, At: now}}, nil), nil
	}}
	s.Read(m4, "M4")
	if w := s.Of("m3").Windows[0]; w.Forecast == nil {
		t.Fatalf("m3 has no forecast: %+v", w)
	}
	if w := s.Of("m4").Windows[0]; w.Forecast != nil {
		t.Fatalf("m4 was forecast from m3's samples: %+v", w)
	}
}

// TestAC003AScopedWindowWarnsButDoesNotHold: a model-scoped window warns (its title and tag naming the scope) but
// never holds a start nor makes an offer.
func TestAC003AScopedWindowWarnsButDoesNotHold(t *testing.T) {
	now := testNow
	var got pushes
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	s.readings["m1"] = Reading{Windows: []Window{{Agent: "claude", Name: "week", Scope: "Fable", Used: 100, ResetsAt: now.Add(48 * time.Hour), At: now}}}
	s.warn("m1", "M1", s.Of("m1"))
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Claude's weekly (Fable) limit reached" {
		t.Fatalf("pushes: %v", titles)
	}
	if tag := got.sent[0].Tag; tag != "limits|m1|claude|week|Fable" {
		t.Fatalf("tag: %q", tag)
	}
	if hold, ok := s.Holding("m1", "claude"); ok {
		t.Fatalf("a scoped window held a start: %+v", hold)
	}
	if s.OfferInstead(Offer{Kind: OfferSchedule, Schedule: "nightly", Machine: "m1"}, "claude", "m1", "", "why") {
		t.Fatal("a scoped window made an offer")
	}
}

// TestAC008ARetryAfterBacksOffTheNextRefresh: a provider's asked wait postpones the machine's next read.
func TestAC008ARetryAfterBacksOffTheNextRefresh(t *testing.T) {
	now := testNow
	answered := make(chan struct{}, 4)
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		answered <- struct{}{}
		return jsonReading(nil, []Account{{Agent: "claude", Error: "rate_limited", RetryAfter: 1200}}), nil
	}}
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Read(host, "GOG")
	<-answered
	if r := s.Of("gog"); len(r.Accounts) != 1 || r.Accounts[0].Error != "rate_limited" || r.Accounts[0].RetryAfter != 0 {
		t.Fatalf("of: %+v", r)
	}
	before := len(host.Scripts())
	now = testNow.Add(19 * time.Minute)
	s.Refresh(host, "GOG")
	if got := len(host.Scripts()); got != before {
		t.Fatalf("read during the back-off: %d scripts", got)
	}
	now = testNow.Add(21 * time.Minute)
	s.Refresh(host, "GOG")
	select {
	case <-answered:
	case <-time.After(2 * time.Second):
		t.Fatal("not read after the back-off")
	}
}

// TestAC017NoMachineIsReadTwiceWithinFiveMinutes: Refresh asks a machine at most every Five minutes, never twice over.
func TestAC017NoMachineIsReadTwiceWithinFiveMinutes(t *testing.T) {
	now := testNow
	answered := make(chan struct{}, 4)
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		answered <- struct{}{}
		return jsonReading(nil, []Account{{Agent: "claude", At: now}}), nil
	}}
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Refresh(host, "GOG")
	select {
	case <-answered:
	case <-time.After(2 * time.Second):
		t.Fatal("not read at all")
	}
	// let the sweep finish
	deadline := time.Now().Add(2 * time.Second)
	for {
		s.mu.Lock()
		busy := s.sweeps["gog"].busy
		s.mu.Unlock()
		if !busy {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the sweep never finished")
		}
		time.Sleep(5 * time.Millisecond)
	}
	now = testNow.Add(4 * time.Minute)
	s.Refresh(host, "GOG")
	select {
	case <-answered:
		t.Fatal("read again within five minutes")
	case <-time.After(100 * time.Millisecond):
	}
	now = testNow.Add(5*time.Minute + time.Second)
	s.Refresh(host, "GOG")
	select {
	case <-answered:
	case <-time.After(2 * time.Second):
		t.Fatal("not read after five minutes")
	}
}

// TestAC012EveryReadThatLandsAnnouncesTheRoster: every read whose answer decodes announces the roster, even when the
// numbers are the same as the read before; a script failure or an undecodable answer announces nothing.
func TestAC012EveryReadThatLandsAnnouncesTheRoster(t *testing.T) {
	now := testNow
	var changed atomic.Int32
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Changed = func() { changed.Add(1) }
	answer := func() string {
		return jsonReading(
			[]Window{{Agent: "claude", Name: "5h", Used: 40, ResetsAt: now.Add(2 * time.Hour), At: now}},
			[]Account{{Agent: "claude", Plan: "team", Spend: &Spend{Used: 1, Limit: 10, Percent: 10, Currency: "USD"}, At: now}},
		)
	}
	text := answer()
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return text, nil }}
	s.Read(host, "GOG")
	if got := changed.Load(); got != 1 {
		t.Fatalf("the first read announced %d times, want 1", got)
	}
	now = now.Add(5 * time.Minute)
	text = answer()
	s.Read(host, "GOG")
	if got := changed.Load(); got != 2 {
		t.Fatalf("the same numbers five minutes on announced %d times, want 2", got)
	}
	if r := s.Of("gog"); len(r.Accounts) != 1 || !r.Accounts[0].At.Equal(now) {
		t.Fatalf("reading: %+v", r)
	}
	host.Answer = func(string) (string, error) { return "", errors.New("ssh: dead") }
	s.Read(host, "GOG")
	if got := changed.Load(); got != 2 {
		t.Fatalf("a failed script announced %d times, want 2", got)
	}
	host.Answer = func(string) (string, error) { return "{not json", nil }
	s.Read(host, "GOG")
	if got := changed.Load(); got != 2 {
		t.Fatalf("an unreadable answer announced %d times, want 2", got)
	}
}

// TestAC013AReadBegunBeforeForgetWritesNothing: a read whose script was started before the machine was forgotten keeps
// nothing, warns nobody and announces nothing; the machine read again afterwards is kept and warns as usual.
func TestAC013AReadBegunBeforeForgetWritesNothing(t *testing.T) {
	now := testNow
	var got pushes
	var changed atomic.Int32
	entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	blocked := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		close(entered)
		<-release
		return jsonReading(
			[]Window{{Agent: "claude", Name: "5h", Used: 100, ResetsAt: now.Add(time.Hour), At: now}},
			[]Account{{Agent: "claude", Plan: "team", Spend: &Spend{Used: 1, Limit: 10, Percent: 10, Currency: "USD"}, At: now}},
		), nil
	}}
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	s.Changed = func() { changed.Add(1) }
	go func() {
		s.Read(blocked, "GOG")
		close(done)
	}()
	<-entered
	s.Forget("gog")
	close(release)
	<-done
	if r := s.Of("gog"); len(r.Windows) != 0 || len(r.Accounts) != 0 {
		t.Fatalf("the forgotten machine's reading came back: %+v", r)
	}
	if titles := got.titles(); len(titles) != 0 {
		t.Fatalf("a forgotten machine warned: %v", titles)
	}
	if n := changed.Load(); n != 0 {
		t.Fatalf("a forgotten machine announced %d times", n)
	}
	s.mu.Lock()
	_, keptReading := s.readings["gog"]
	_, keptSweep := s.sweeps["gog"]
	paces, alerted := len(s.paces), len(s.kept.Alerted)
	s.mu.Unlock()
	if keptReading || keptSweep || paces != 0 || alerted != 0 {
		t.Fatalf("kept: reading %v, sweep %v, %d pace keys, %d warnings", keptReading, keptSweep, paces, alerted)
	}

	again := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 100, ResetsAt: now.Add(time.Hour), At: now}}, nil), nil
	}}
	s.Read(again, "GOG")
	if r := s.Of("gog"); len(r.Windows) != 1 || r.Windows[0].Used != 100 {
		t.Fatalf("the machine read again: %+v", r)
	}
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Claude's 5-hour limit reached" {
		t.Fatalf("the machine read again warned: %v", titles)
	}
	if n := changed.Load(); n != 1 {
		t.Fatalf("the machine read again announced %d times, want 1", n)
	}
}

// TestAC014AForgetWhileARefreshRunsLeavesAReaddedMachineAlone: an old sweep's end does not clear the busy mark of a
// machine re-added under the same id, its reading is never kept, and the new machine's own read lands.
func TestAC014AForgetWhileARefreshRunsLeavesAReaddedMachineAlone(t *testing.T) {
	now := testNow
	enteredFirst, releaseFirst := make(chan struct{}), make(chan struct{})
	enteredSecond, releaseSecond := make(chan struct{}), make(chan struct{})
	first := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		close(enteredFirst)
		<-releaseFirst
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 30, ResetsAt: now.Add(time.Hour), At: now}}, nil), nil
	}}
	second := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		close(enteredSecond)
		<-releaseSecond
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 50, ResetsAt: now.Add(time.Hour), At: now}}, nil), nil
	}}
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Refresh(first, "GOG")
	<-enteredFirst
	s.Forget("gog")
	s.Refresh(second, "GOG")
	select {
	case <-enteredSecond:
	case <-time.After(2 * time.Second):
		t.Fatal("the re-added machine was not read")
	}
	close(releaseFirst)
	time.Sleep(100 * time.Millisecond)
	s.mu.Lock()
	busy := s.sweeps["gog"].busy
	_, keptReading := s.readings["gog"]
	s.mu.Unlock()
	if !busy || keptReading {
		t.Fatalf("after the old read ended: busy %v, reading kept %v", busy, keptReading)
	}
	close(releaseSecond)
	deadline := time.Now().Add(2 * time.Second)
	for {
		s.mu.Lock()
		busy = s.sweeps["gog"].busy
		s.mu.Unlock()
		if !busy {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the re-added machine's sweep never finished")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if r := s.Of("gog"); len(r.Windows) != 1 || r.Windows[0].Used != 50 {
		t.Fatalf("the re-added machine's reading: %+v", r.Windows)
	}
}
