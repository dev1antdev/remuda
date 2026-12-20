package limits

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/shell"
)

// writeState puts a state file in a dir before a Service loads it.
func writeState(t *testing.T, dir, name, body string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

// keysWithPrefix counts the map keys beginning with prefix.
func keysWithPrefix(m map[string][]Sample, prefix string) int {
	n := 0
	for key := range m {
		if strings.HasPrefix(key, prefix) {
			n++
		}
	}
	return n
}

// A warning already pushed under the old fleet-wide key is not pushed again, on the machine read before the upgrade
// nor on another one; the limit itself still warns once.
func TestAC001ALegacyWarningIsNotPushedAgain(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(-2 * time.Hour)
	legacy := fmt.Sprintf("claude|5h|%d", R.Unix()/60)
	dir := t.TempDir()
	writeState(t, dir, stateFile, fmt.Sprintf(`{"alerted":{%q:80},"bookings":{}}`, legacy))
	var got pushes
	used := 85.0
	answer := func(string) (string, error) {
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: used, ResetsAt: R, At: now}}, nil), nil
	}
	gog := &shell.Fake{Name: "gog", Remote: true, Answer: answer}
	roofr := &shell.Fake{Name: "roofr", Remote: true, Answer: answer}
	s := New(dir)
	s.now = func() time.Time { return now }
	s.Notify = got.notify

	s.Read(gog, "GOG")
	if len(got.titles()) != 0 {
		t.Fatalf("warned again on gog: %v", got.titles())
	}
	s.Read(roofr, "Roofr")
	if len(got.titles()) != 0 {
		t.Fatalf("warned again on roofr: %v", got.titles())
	}
	used = 100
	s.Read(gog, "GOG")
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Claude's 5-hour limit reached" {
		t.Fatalf("at the limit: %v", titles)
	}
}

// A window the old key does not cover — another reset, or a model-scoped window sharing its name and reset minute —
// still warns.
func TestAC002ANewWindowStillWarns(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(-2 * time.Hour)
	minute := R.Unix() / 60
	dir := t.TempDir()
	writeState(t, dir, stateFile, fmt.Sprintf(`{"alerted":{"claude|5h|%d":80,"claude|week|%d":80},"bookings":{}}`, minute, minute))
	var got pushes
	reading := jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 85, ResetsAt: R.Add(5 * time.Hour), At: now}}, nil)
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return reading, nil }}
	s := New(dir)
	s.now = func() time.Time { return now }
	s.Notify = got.notify

	s.Read(host, "GOG")
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Claude's 5-hour limit at 85 %" {
		t.Fatalf("a new window: %v", titles)
	}
	scoped := jsonReading([]Window{{Agent: "claude", Name: "week", Scope: "Fable", Used: 85, ResetsAt: R, At: now}}, nil)
	host.Answer = func(string) (string, error) { return scoped, nil }
	s.Read(host, "GOG")
	if titles := got.titles(); len(titles) != 2 || titles[1] != "Claude's weekly (Fable) limit at 85 %" {
		t.Fatalf("a scoped window: %v", titles)
	}
}

// A forecast already pushed under the old key is not pushed again; one the old key does not cover still is.
func TestAC003ALegacyForecastIsNotPushedAgain(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(-2 * time.Hour)
	legacy := fmt.Sprintf("claude|5h|%d", R.Unix()/60)
	dir := t.TempDir()
	writeState(t, dir, stateFile, fmt.Sprintf(`{"foreseen":{%q:true},"bookings":{}}`, legacy))
	var got pushes
	s := New(dir)
	s.now = func() time.Time { return now }
	s.Notify = got.notify

	early := R.Add(-time.Hour)
	forecast := &Outlook{RunsOutAt: &early}
	s.warn("m1", "M1", Reading{Windows: []Window{{Agent: "claude", Name: "5h", Used: 60, ResetsAt: R, At: now, Forecast: forecast}}})
	if len(got.titles()) != 0 {
		t.Fatalf("forecast pushed again: %v", got.titles())
	}
	s.warn("m1", "M1", Reading{Windows: []Window{{Agent: "claude", Name: "5h", Used: 60, ResetsAt: R.Add(5 * time.Hour), At: now, Forecast: forecast}}})
	if titles := got.titles(); len(titles) != 1 || !strings.Contains(titles[0], "runs out ≈") {
		t.Fatalf("forecast for another window: %v", titles)
	}
}

// Legacy keys survive until a minute past their reset, and after it they go from memory and, on the next save, from
// limits.json.
func TestAC004LegacyKeysGoAfterTheirReset(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(30 * time.Second)
	legacy := fmt.Sprintf("claude|5h|%d", R.Unix()/60)
	dir := t.TempDir()
	writeState(t, dir, stateFile, fmt.Sprintf(`{"alerted":{%q:80},"foreseen":{%q:true},"bookings":{}}`, legacy, legacy))
	samples, err := json.Marshal(map[string][]Sample{legacy: {
		{At: R.Add(-10 * time.Minute), Used: 40},
		{At: R.Add(-5 * time.Minute), Used: 42},
	}})
	if err != nil {
		t.Fatal(err)
	}
	writeState(t, dir, paceFile, string(samples))
	answer := func(string) (string, error) {
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 85, ResetsAt: R.Add(5 * time.Hour), At: now}}, nil), nil
	}
	s := New(dir)
	s.now = func() time.Time { return now }
	var got pushes
	s.Notify = got.notify

	s.Read(&shell.Fake{Name: "gog", Remote: true, Answer: answer}, "GOG")
	if _, ok := s.kept.Alerted[legacy]; !ok {
		t.Fatal("the legacy alert went before its reset")
	}
	if _, ok := s.kept.Foreseen[legacy]; !ok {
		t.Fatal("the legacy foreseen went before its reset")
	}
	if len(s.paces[legacy]) == 0 {
		t.Fatal("the legacy pace samples went before the reset")
	}

	now = R.Add(2 * time.Minute)
	s.Read(&shell.Fake{Name: "roofr", Remote: true, Answer: answer}, "Roofr")
	if _, ok := s.kept.Alerted[legacy]; ok {
		t.Fatal("the legacy alert stayed after its reset")
	}
	if _, ok := s.kept.Foreseen[legacy]; ok {
		t.Fatal("the legacy foreseen stayed after its reset")
	}
	if _, ok := s.paces[legacy]; ok {
		t.Fatal("the legacy pace samples stayed after the reset")
	}
	again := New(dir)
	if _, ok := again.kept.Alerted[legacy]; ok {
		t.Fatal("limits.json kept the legacy alert after its reset")
	}
	if _, ok := again.kept.Foreseen[legacy]; ok {
		t.Fatal("limits.json kept the legacy foreseen after its reset")
	}
	if titles := got.titles(); len(titles) != 2 {
		t.Fatalf("pushes: %v", titles)
	}
}

// Every machine whose new key has no readings yet takes the legacy ones, so each keeps its forecast; a machine with
// samples of its own keeps them; the legacy key stays until it expires.
func TestAC005LegacyPaceKeepsEachMachinesForecast(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	R := now.Add(3 * time.Hour)
	legacy := fmt.Sprintf("claude|5h|%d", R.Unix()/60)
	var old []Sample
	for i := 1; i <= 5; i++ {
		old = append(old, Sample{At: now.Add(-time.Duration(6-i) * 5 * time.Minute), Used: 38 + float64(i)*2})
	}
	dir := t.TempDir()
	samples, err := json.Marshal(map[string][]Sample{legacy: old})
	if err != nil {
		t.Fatal(err)
	}
	writeState(t, dir, paceFile, string(samples))
	answer := func(string) (string, error) {
		return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: 50, ResetsAt: R, At: now}}, nil), nil
	}
	s := New(dir)
	s.now = func() time.Time { return now }

	s.Read(&shell.Fake{Name: "m1", Remote: true, Answer: answer}, "M1")
	if w := s.Of("m1").Windows[0]; w.Forecast == nil {
		t.Fatalf("m1 has no forecast: %+v", w)
	}
	s.Read(&shell.Fake{Name: "m2", Remote: true, Answer: answer}, "M2")
	if w := s.Of("m2").Windows[0]; w.Forecast == nil {
		t.Fatalf("m2 has no forecast: %+v", w)
	}
	if len(s.paces[legacy]) == 0 {
		t.Fatal("the legacy pace key was dropped")
	}

	w := Window{Agent: "claude", Name: "5h", ResetsAt: R}
	own := now.Add(-7 * time.Minute)
	s.paces[alertKey("m3", w)] = []Sample{{At: own, Used: 45}}
	s.Read(&shell.Fake{Name: "m3", Remote: true, Answer: answer}, "M3")
	mine := s.paces[alertKey("m3", w)]
	if len(mine) != 2 || !mine[0].At.Equal(own) {
		t.Fatalf("m3's own samples: %+v", mine)
	}
	for _, sample := range mine {
		if slices.ContainsFunc(old, func(o Sample) bool { return o.At.Equal(sample.At) }) {
			t.Fatalf("m3 was given the legacy sample at %v: %+v", sample.At, mine)
		}
	}
}

// A reset reported a fraction of a second before and after the same minute is one window: one key, one push, one pace
// series, one hold episode.
func TestAC006AResetThatWobblesAroundTheMinuteIsOneWindow(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(-2 * time.Hour)
	first, second := R.Add(-48*time.Millisecond), R.Add(528*time.Millisecond)
	var got pushes
	at := first
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify
	gog := &shell.Fake{Name: "gog", Remote: true}
	windowAt := func(used float64) func(string) (string, error) {
		return func(string) (string, error) {
			return jsonReading([]Window{{Agent: "claude", Name: "5h", Used: used, ResetsAt: at, At: now}}, nil), nil
		}
	}
	gog.Answer = windowAt(82)
	s.Read(gog, "GOG")
	at = second
	s.Read(gog, "GOG")
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Claude's 5-hour limit at 82 %" {
		t.Fatalf("pushes: %v", titles)
	}
	w1 := Window{Agent: "claude", Name: "5h", ResetsAt: first}
	w2 := Window{Agent: "claude", Name: "5h", ResetsAt: second}
	if alertKey("gog", w1) != alertKey("gog", w2) {
		t.Fatalf("keys: %q %q", alertKey("gog", w1), alertKey("gog", w2))
	}
	if n := keysWithPrefix(s.paces, "gog|"); n != 1 {
		t.Fatalf("%d pace series for one window: %v", n, s.paces)
	}

	held := &shell.Fake{Name: "held", Remote: true}
	at = first
	held.Answer = windowAt(96)
	s.Read(held, "Held")
	hold, ok := s.Holding("held", "claude")
	if !ok {
		t.Fatal("held at 96 %")
	}
	at = second
	s.Read(held, "Held")
	again, ok := s.Holding("held", "claude")
	if !ok || again.Episode != hold.Episode {
		t.Fatalf("episodes: %+v %+v", hold, again)
	}
	if len(got.titles()) != 2 {
		t.Fatalf("a repeated push: %v", got.titles())
	}
}

// A key is alive one minute longer than the minute it names, so a window whose real reset follows its rounded minute
// is not warned of again while it is still open.
func TestAC007AKeyOutlivesItsWindowByAMinute(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(-2 * time.Hour)
	var got pushes
	host := &shell.Fake{Name: "cg", Remote: true}
	host.Answer = func(string) (string, error) {
		return jsonReading([]Window{{Agent: "codex", Name: "5h", Used: 85, ResetsAt: R.Add(20 * time.Second), At: now}}, nil), nil
	}
	s := New(t.TempDir())
	s.now = func() time.Time { return now }
	s.Notify = got.notify

	s.Read(host, "CG")
	now = R.Add(10 * time.Second)
	s.Read(host, "CG")
	if titles := got.titles(); len(titles) != 1 || titles[0] != "Codex's 5-hour limit at 85 %" {
		t.Fatalf("pushes: %v", titles)
	}
	key := alertKey("cg", Window{Agent: "codex", Name: "5h", ResetsAt: R.Add(20 * time.Second)})
	if !keyExpired(key, R.Add(61*time.Second)) {
		t.Fatalf("%q not expired a minute past its reset", key)
	}
	if keyExpired(key, R.Add(59*time.Second)) {
		t.Fatalf("%q expired before a minute past its reset", key)
	}
}

// The legacy keys stand for the rounded minute either side of it, and for no scoped window.
func TestAC008LegacyKeysAreAMinuteEitherSideAndUnscoped(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	m := R.Unix() / 60
	key := func(minute int64) string { return fmt.Sprintf("claude|week|%d", minute) }
	if got, want := legacyKeys(Window{Agent: "claude", Name: "week", ResetsAt: R}), []string{key(m - 1), key(m), key(m + 1)}; !slices.Equal(got, want) {
		t.Fatalf("legacy keys: %v, want %v", got, want)
	}
	if got, want := legacyKeys(Window{Agent: "claude", Name: "week", ResetsAt: R.Add(31 * time.Second)}), []string{key(m), key(m + 1), key(m + 2)}; !slices.Equal(got, want) {
		t.Fatalf("legacy keys after the half minute: %v, want %v", got, want)
	}
	if got := legacyKeys(Window{Agent: "claude", Name: "week", Scope: "Fable", ResetsAt: R}); got != nil {
		t.Fatalf("a scoped window's legacy keys: %v", got)
	}
}

// An offer already made under the old key — declined or left open — is not made again for that schedule and window;
// another schedule is still offered.
func TestAC009ALegacyOfferIsNotMadeAgain(t *testing.T) {
	R := time.Date(2026, 12, 18, 15, 0, 0, 0, time.UTC)
	now := R.Add(-2 * time.Hour)
	legacy := fmt.Sprintf("schedule|0|0|nightly|claude|5h|%d", R.Unix()/60)
	for _, closed := range []string{"declined", ""} {
		dir := t.TempDir()
		writeState(t, dir, stateFile, fmt.Sprintf(`{"offers":{%q:{"id":"a","kind":"schedule","schedule":"nightly","title":"Nightly review","from":"claude","to":"codex","why":"held","window":"5h","resets_at":%q,"at":%q,"closed":%q}}}`, legacy, R.Format(time.RFC3339), now.Format(time.RFC3339), closed))
		var got pushes
		s := New(dir)
		s.now = func() time.Time { return now }
		s.Notify = got.notify

		o := Offer{Kind: OfferSchedule, Schedule: "nightly", From: "claude", To: "codex", Window: "5h", ResetsAt: R, Episode: alertKey("gog", Window{Agent: "claude", Name: "5h", ResetsAt: R})}
		if s.Offer(o) {
			t.Fatalf("closed %q: the schedule was offered again", closed)
		}
		if len(got.titles()) != 0 {
			t.Fatalf("closed %q: pushed %v", closed, got.titles())
		}
		next := o
		next.Schedule = "weekly"
		if !s.Offer(next) {
			t.Fatalf("closed %q: another schedule was not offered", closed)
		}
		if len(got.titles()) != 1 {
			t.Fatalf("closed %q: pushed %v", closed, got.titles())
		}
	}
}
