package schedule

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/state"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
)

func promptSchedule() Schedule {
	return Schedule{Machine: "local", Dir: "/code/api", Cron: "0 * * * *", Prompt: "check CI", Enabled: true}
}

// tickingNow answers a time 400 ms later on every call, so From and By of a delivery differ.
func tickingNow(base time.Time) func() time.Time {
	var mu sync.Mutex
	tick := 0
	return func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		tm := base.Add(time.Duration(tick) * 400 * time.Millisecond)
		tick++
		return tm
	}
}

func TestAPromptRunDeliveredToClaudeCodeIsRecordedAfterDelivery(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	st := New(t.TempDir(), func(machine, dir, text string) (sessions.FolderPane, error) {
		return sessions.FolderPane{Pane: "w1:p2", Title: "api · w1:p2", Agent: CountedAgent}, nil
	}, nil)
	st.now = tickingNow(now)
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	got := runOnce(t, st, s.ID)
	if !got.LastOK || got.LastResult != "sent to api · w1:p2" {
		t.Fatalf("result %+v", got)
	}
	if !got.LastRun.Equal(now.Add(400 * time.Millisecond)) {
		t.Fatalf("last run = %v", got.LastRun)
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	if len(st.runs.Runs) != 1 {
		t.Fatalf("runs = %+v", st.runs.Runs)
	}
	r := st.runs.Runs[0]
	if r.Schedule != s.ID || r.Machine != "local" || r.Pane != "w1:p2" || r.Prompt != "check CI" || !r.Delivered {
		t.Fatalf("run = %+v", r)
	}
	if !r.At.Equal(now) || !r.SentFrom.Equal(now) || !r.SentBy.Equal(now.Add(400*time.Millisecond)) || !r.SentBy.After(r.SentFrom) {
		t.Fatalf("window at=%v from=%v by=%v", r.At, r.SentFrom, r.SentBy)
	}
}

func TestNoPromptRunIsRecordedUnlessItReachedClaudeCode(t *testing.T) {
	for _, tc := range []struct {
		name   string
		answer func(st *Store, id string) (sessions.FolderPane, error)
	}{
		{"another agent", func(*Store, string) (sessions.FolderPane, error) {
			return sessions.FolderPane{Pane: "w1:p2", Title: "api", Agent: "codex"}, nil
		}},
		{"no agent named", func(*Store, string) (sessions.FolderPane, error) {
			return sessions.FolderPane{Pane: "w1:p2", Title: "api"}, nil
		}},
		{"a working agent", func(*Store, string) (sessions.FolderPane, error) {
			return sessions.FolderPane{Pane: "w1:p2", Title: "api", Agent: CountedAgent}, sessions.ErrAgentWorking
		}},
		{"an asking agent", func(*Store, string) (sessions.FolderPane, error) {
			return sessions.FolderPane{Pane: "w1:p2", Title: "api", Agent: CountedAgent}, sessions.ErrAgentBusy
		}},
		{"a failed submit", func(*Store, string) (sessions.FolderPane, error) {
			return sessions.FolderPane{}, errors.New("no agent is running")
		}},
		{"a schedule deleted meanwhile", func(st *Store, id string) (sessions.FolderPane, error) {
			if err := st.Delete(id); err != nil {
				t.Fatal(err)
			}
			return sessions.FolderPane{Pane: "w1:p2", Title: "api", Agent: CountedAgent}, nil
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			st := New(t.TempDir(), nil, nil)
			st.now = tickingNow(time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC))
			s, err := st.Put(promptSchedule())
			if err != nil {
				t.Fatal(err)
			}
			st.submit = func(machine, dir, text string) (sessions.FolderPane, error) {
				return tc.answer(st, s.ID)
			}
			runOnce(t, st, s.ID)
			st.mu.Lock()
			defer st.mu.Unlock()
			if len(st.runs.Runs) != 0 {
				t.Fatalf("runs = %+v", st.runs.Runs)
			}
		})
	}
}

func TestNothingIsWrittenOrMeasuredDuringTheDelivery(t *testing.T) {
	spent := &spentScript{}
	st := New(t.TempDir(), nil, nil)
	st.now = tickingNow(time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC))
	st.Agents.Spent = spent.fn()
	var sawRuns int
	locked := false
	st.submit = func(machine, dir, text string) (sessions.FolderPane, error) {
		if st.mu.TryLock() {
			locked = true
			sawRuns = len(st.runs.Runs)
			st.mu.Unlock()
		}
		return sessions.FolderPane{Pane: "w1:p2", Title: "api", Agent: CountedAgent}, nil
	}
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	runOnce(t, st, s.ID)
	if !locked {
		t.Fatal("the store lock should not be held across the delivery")
	}
	if sawRuns != 0 {
		t.Fatalf("the book held %d runs during the delivery", sawRuns)
	}
	if spent.n() != 0 {
		t.Fatalf("Spent called %d times during the delivery", spent.n())
	}
}

func promptStore(t *testing.T, now time.Time) (*Store, *spentScript) {
	t.Helper()
	st := New(t.TempDir(), func(machine, dir, text string) (sessions.FolderPane, error) {
		return sessions.FolderPane{Pane: "w1:p2", Title: "api", Agent: CountedAgent}, nil
	}, nil)
	st.now = tickingNow(now)
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	return st, spent
}

func TestTheSweepMeasuresAPromptRunWithItsWindow(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	st, spent := promptStore(t, now)
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	runOnce(t, st, s.ID)
	st.now = func() time.Time { return now }
	status := ""
	st.Agents.Status = func(machine, pane string) string { return status }
	st.mu.Lock()
	runID := st.runs.Runs[0].ID
	st.mu.Unlock()

	now = now.Add(30 * time.Second)
	st.Tick()
	st.Wait()
	if spent.n() != 0 {
		t.Fatalf("a run younger than sweepAfter was measured: %d", spent.n())
	}
	for _, status = range []string{"", "working", "blocked"} {
		now = now.Add(2 * time.Minute)
		st.Tick()
		st.Wait()
		if spent.n() != 0 {
			t.Fatalf("status %q: measured %d times", status, spent.n())
		}
	}
	status = "idle"
	now = now.Add(2 * time.Minute)
	st.Tick()
	st.Wait()
	if spent.n() != 1 {
		t.Fatalf("Spent called %d times, want 1", spent.n())
	}
	c := spent.call(0)
	if c.machine != "local" || c.pane != "w1:p2" || c.prompt != "check CI" {
		t.Fatalf("call = %+v", c)
	}
	if !c.sent.From.Equal(time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)) || !c.sent.By.Equal(time.Date(2026, 12, 18, 10, 0, 0, 400_000_000, time.UTC)) {
		t.Fatalf("sent = %+v", c.sent)
	}
	if r := runOf(t, st, runID); r.Spent == nil || r.Spent.Input != 100 || r.Missing != "" || r.Prompt != "" {
		t.Fatalf("run = %+v", r)
	}
}

func TestTheSweepMarksAPromptRunMissingWhenItsPaneOrMachineIsGone(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	st, spent := promptStore(t, now)
	status := "idle"
	exists := true
	st.Agents.Status = func(machine, pane string) string { return status }
	st.Agents.Exists = func(machine string) bool { return exists }
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	runOnce(t, st, s.ID)
	st.now = func() time.Time { return now }
	st.mu.Lock()
	runID := st.runs.Runs[0].ID
	st.mu.Unlock()

	status = events.Gone
	now = now.Add(2 * time.Minute)
	st.Tick()
	st.Wait()
	if r := runOf(t, st, runID); r.Missing != "its tab was gone before it finished" {
		t.Fatalf("gone: %+v", r)
	}
	if spent.n() != 0 {
		t.Fatalf("Spent called %d times for a gone pane", spent.n())
	}

	st2, spent2 := promptStore(t, now)
	st2.Agents.Status = func(machine, pane string) string { return "idle" }
	st2.Agents.Exists = func(machine string) bool { return false }
	s2, err := st2.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	runOnce(t, st2, s2.ID)
	st2.now = func() time.Time { return now }
	st2.mu.Lock()
	runID2 := st2.runs.Runs[0].ID
	st2.mu.Unlock()
	now = now.Add(2 * time.Minute)
	st2.Tick()
	st2.Wait()
	if r := runOf(t, st2, runID2); r.Missing != "its machine left the fleet" {
		t.Fatalf("machine left: %+v", r)
	}
	if spent2.n() != 0 {
		t.Fatalf("Spent called %d times for a machine gone", spent2.n())
	}
}

func TestTheNextPromptRunLeavesTheEarlierOneRunning(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	st, _ := promptStore(t, now)
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	st.now = func() time.Time { return now }
	runOnce(t, st, s.ID)
	now = now.Add(2 * time.Minute)
	runOnce(t, st, s.ID)
	st.mu.Lock()
	defer st.mu.Unlock()
	if len(st.runs.Runs) != 2 {
		t.Fatalf("runs = %+v", st.runs.Runs)
	}
	if !runningRun(st.runs.Runs[0]) || !runningRun(st.runs.Runs[1]) {
		t.Fatalf("both runs should stay running: %+v", st.runs.Runs)
	}
}

func TestAPromptRunRetriesWhileBackgroundWorkIsOut(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	st, spent := promptStore(t, now)
	spent.answer = func(spentCall) (usage.Totals, error) { return usage.Totals{}, transcript.ErrBackgroundRunning }
	st.Agents.Status = func(machine, pane string) string { return "idle" }
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	runOnce(t, st, s.ID)
	st.now = func() time.Time { return now }
	st.mu.Lock()
	runID := st.runs.Runs[0].ID
	st.mu.Unlock()
	now = now.Add(2 * time.Minute)
	st.Tick()
	st.Wait()
	if spent.n() != 1 || !runningRun(runOf(t, st, runID)) {
		t.Fatalf("first sweep: spent %d, run %+v", spent.n(), runOf(t, st, runID))
	}
	now = now.Add(backgroundRetry)
	st.Tick()
	st.Wait()
	if spent.n() != 2 {
		t.Fatalf("Spent called %d times, want 2 after the retry", spent.n())
	}
}

func TestAPromptRunSettlesAnErrorAsMissing(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	st, spent := promptStore(t, now)
	failure := errors.New("its prompt is not the first thing written in the conversation after it was sent")
	spent.answer = func(spentCall) (usage.Totals, error) { return usage.Totals{}, failure }
	st.Agents.Status = func(machine, pane string) string { return "idle" }
	s, err := st.Put(promptSchedule())
	if err != nil {
		t.Fatal(err)
	}
	runOnce(t, st, s.ID)
	st.now = func() time.Time { return now }
	st.mu.Lock()
	runID := st.runs.Runs[0].ID
	st.mu.Unlock()
	now = now.Add(2 * time.Minute)
	st.Tick()
	st.Wait()
	if r := runOf(t, st, runID); r.Missing != failure.Error() || r.Spent != nil {
		t.Fatalf("run = %+v", r)
	}
}

func TestPromptSinceIsSetOnceAndReported(t *testing.T) {
	dir := t.TempDir()
	before := time.Now()
	st := New(dir, nil, nil)
	after := time.Now()
	st.mu.Lock()
	since := st.runs.Since
	promptSince := st.runs.PromptSince
	st.saveRunsLocked()
	st.mu.Unlock()
	if promptSince.IsZero() || promptSince.Before(before) || promptSince.After(after) {
		t.Fatalf("prompt since = %v", promptSince)
	}
	if got := st.Spend(time.Time{}).PromptCountedSince; !got.Equal(promptSince) {
		t.Fatalf("Spend().PromptCountedSince = %v, want %v", got, promptSince)
	}
	again := New(dir, nil, nil)
	again.mu.Lock()
	defer again.mu.Unlock()
	if !again.runs.PromptSince.Equal(promptSince) || !again.runs.Since.Equal(since) {
		t.Fatalf("after a restart: since=%v prompt=%v", again.runs.Since, again.runs.PromptSince)
	}

	oldDir := t.TempDir()
	if err := state.SaveJSON(oldDir, runsFile, map[string]any{"since": "2026-01-01T00:00:00Z", "runs": []any{}}); err != nil {
		t.Fatal(err)
	}
	old := New(oldDir, nil, nil)
	old.mu.Lock()
	defer old.mu.Unlock()
	if !old.runs.Since.Equal(time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("since = %v", old.runs.Since)
	}
	if old.runs.PromptSince.IsZero() || !old.runs.PromptSince.After(old.runs.Since) {
		t.Fatalf("prompt since = %v, want a fresh mark", old.runs.PromptSince)
	}
}

func TestAgentRunsReachSpentWithNoDeliveryWindow(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, nil)
	runOnce(t, st, s.ID)
	door.setStatus("w5:p2", "done")
	now = now.Add(2 * time.Minute)
	st.Tick()
	st.Wait()
	if spent.n() != 1 || spent.call(0).sent != (transcript.Sent{}) {
		t.Fatalf("agent run sent = %+v (%d calls)", spent.call(0).sent, spent.n())
	}
}
