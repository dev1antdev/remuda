package schedule

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/state"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
)

var countedScout = Schedule{Kind: KindAgent, Machine: "local", Dir: "/home/me/remuda", Agent: "claude", Model: "claude-fable-5-1", Cron: "0 */3 * * *", Prompt: "Look for what could be better", Close: true, Enabled: true}

func (d *scoutDoor) setStatus(pane, s string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.status == nil {
		d.status = map[string]string{}
	}
	d.status[pane] = s
}

func (d *scoutDoor) closedCount() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return len(d.closed)
}

func (d *scoutDoor) startCount() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return len(d.starts)
}

type spentCall struct {
	machine, pane, prompt string
	sent                  transcript.Sent
}

// spentScript is the fake's accounting answer, recording each call; answer may block.
type spentScript struct {
	mu     sync.Mutex
	calls  []spentCall
	answer func(spentCall) (usage.Totals, error)
}

func (s *spentScript) fn() func(machine, pane, prompt string, sent transcript.Sent) (usage.Totals, error) {
	return func(machine, pane, prompt string, sent transcript.Sent) (usage.Totals, error) {
		c := spentCall{machine, pane, prompt, sent}
		s.mu.Lock()
		s.calls = append(s.calls, c)
		ans := s.answer
		s.mu.Unlock()
		if ans != nil {
			return ans(c)
		}
		return usage.Totals{Tokens: usage.Tokens{Input: 100, Output: 10}, Turns: 1, Cost: 0.5}, nil
	}
}

func (s *spentScript) n() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.calls)
}

func (s *spentScript) call(i int) spentCall {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.calls[i]
}

func runOf(t *testing.T, st *Store, runID string) Run {
	t.Helper()
	st.mu.Lock()
	defer st.mu.Unlock()
	r := st.runLocked(runID)
	if r == nil {
		t.Fatalf("no run %q in the book", runID)
	}
	return *r
}

func putClaudeScout(t *testing.T, st *Store, change func(*Schedule)) Schedule {
	t.Helper()
	s := countedScout
	if change != nil {
		change(&s)
	}
	saved, err := st.Put(s)
	if err != nil {
		t.Fatal(err)
	}
	return saved
}

func runOnce(t *testing.T, st *Store, id string) Schedule {
	t.Helper()
	got, err := st.Run(id)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestARunIsMeasuredBeforeCloseWithItsPrompt(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	var order []string
	spent := &spentScript{}
	spent.answer = func(c spentCall) (usage.Totals, error) {
		order = append(order, "spent")
		return usage.Totals{Tokens: usage.Tokens{Input: 100, Output: 10}, Turns: 1, Cost: 0.5}, nil
	}
	st.Agents.Spent = spent.fn()
	origClose := st.Agents.Close
	st.Agents.Close = func(run Started) error {
		order = append(order, "close")
		return origClose(run)
	}
	s := putClaudeScout(t, st, nil)
	got := runOnce(t, st, s.ID)
	runID := got.LastPane.Run
	if runID == "" {
		t.Fatal("the run should be recorded before the start")
	}
	door.setStatus("w5:p2", "")
	st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	st.Wait()
	if strings.Join(order, ",") != "spent,close" {
		t.Fatalf("order = %v, want spent before close", order)
	}
	if spent.n() != 1 || spent.call(0).prompt != s.Prompt {
		t.Fatalf("spent calls = %d, %+v", spent.n(), spent.calls)
	}
	r := runOf(t, st, runID)
	if r.Spent == nil || r.Spent.Turns != 1 || r.Spent.Input != 100 || r.Spent.Cost != 0.5 || r.Missing != "" {
		t.Fatalf("the run should be measured: %+v", r)
	}
	if door.closedCount() != 1 {
		t.Fatalf("closed %d, want 1", door.closedCount())
	}
	if r.Prompt != "" {
		t.Fatal("the prompt should be cleared once measured")
	}
}

func TestASettleJoiningAnInFlightMeasurement(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	entered := make(chan struct{})
	release := make(chan struct{})
	spent := &spentScript{}
	spent.answer = func(c spentCall) (usage.Totals, error) {
		if c.prompt == "second" {
			return usage.Totals{Tokens: usage.Tokens{Input: 7}, Turns: 1}, nil
		}
		close(entered)
		<-release
		return usage.Totals{Tokens: usage.Tokens{Input: 100, Output: 10}, Turns: 1, Cost: 0.5}, nil
	}
	st.Agents.Spent = spent.fn()

	// Close off: a settle joins the sweep's in-flight read (one Spent call)
	s := putClaudeScout(t, st, func(s *Schedule) { s.Close = false })
	got := runOnce(t, st, s.ID)
	runID := got.LastPane.Run
	door.setStatus("w5:p2", "done")
	now = now.Add(2 * time.Minute)
	st.Tick()
	<-entered
	st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	done := make(chan struct{})
	go func() { st.Wait(); close(done) }()
	select {
	case <-done:
		t.Fatal("the open settle should wait for the in-flight read")
	case <-time.After(20 * time.Millisecond):
	}
	close(release)
	<-done
	if spent.n() != 1 {
		t.Fatalf("Spent called %d times, want 1", spent.n())
	}
	if r := runOf(t, st, runID); r.Spent == nil || r.Spent.Input != 100 {
		t.Fatalf("measured result lost: %+v", r)
	}

	// Close on: a settle with a sweep's read in flight does not wait: Close at once, the sweep's result still lands
	entered2 := make(chan struct{})
	release2 := make(chan struct{})
	spent.answer = func(c spentCall) (usage.Totals, error) {
		close(entered2)
		<-release2
		return usage.Totals{Tokens: usage.Tokens{Input: 100, Output: 10}, Turns: 1, Cost: 0.5}, nil
	}
	s2 := putClaudeScout(t, st, func(s *Schedule) { s.Prompt = "second"; s.Close = true })
	got2 := runOnce(t, st, s2.ID)
	runID2 := got2.LastPane.Run
	door.setStatus("w5:p2", "done")
	now = now.Add(2 * time.Minute)
	st.Tick()
	<-entered2
	st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	deadline := time.Now().Add(time.Second)
	for door.closedCount() < 1 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if door.closedCount() < 1 {
		t.Fatal("a closing settle must not wait for the sweep's read")
	}
	close(release2)
	st.Wait()
	if r := runOf(t, st, runID2); r.Spent == nil || r.Spent.Input != 100 {
		t.Fatalf("the sweep's result should still land: %+v", r)
	}
}

func TestAClosingSettleNeverWaitsAndNeverRetries(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	for _, tc := range []struct {
		err  error
		want string
	}{
		{transcript.ErrSubagentNotDone, transcript.ErrSubagentNotDone.Error()},
		{transcript.ErrBackgroundRunning, "background work was still running when it answered"},
	} {
		spent := &spentScript{answer: func(spentCall) (usage.Totals, error) { return usage.Totals{}, tc.err }}
		st.Agents.Spent = spent.fn()
		s := putClaudeScout(t, st, nil)
		got := runOnce(t, st, s.ID)
		runID := got.LastPane.Run
		door.setStatus("w5:p2", "done")
		st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
		st.Wait()
		if spent.n() != 1 {
			t.Fatalf("%v: Spent called %d times, want 1", tc.err, spent.n())
		}
		r := runOf(t, st, runID)
		if r.Missing != tc.want || r.Spent != nil {
			t.Fatalf("%v: run = %+v", tc.err, r)
		}
		if door.closedCount() == 0 {
			t.Fatalf("%v: the tab should still have been closed", tc.err)
		}
	}
}

func TestTheLaunchIsNeverHeldByAccounting(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	never := make(chan struct{})
	t.Cleanup(func() { close(never) })
	spent := &spentScript{answer: func(spentCall) (usage.Totals, error) {
		<-never
		return usage.Totals{}, nil
	}}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, nil)
	first := runOnce(t, st, s.ID)
	runID := first.LastPane.Run
	door.setStatus("w5:p2", "done")
	// the next fire claims the finished run; Close on: its settle marks the run without data, unread
	done := make(chan struct{})
	go func() { runOnce(t, st, s.ID); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("the launch must not be held by accounting")
	}
	if spent.n() != 0 {
		t.Fatalf("Spent called %d times on the launch path", spent.n())
	}
	if r := runOf(t, st, runID); r.Missing != "the next run started before it was measured" {
		t.Fatalf("the run = %+v", r)
	}
	if door.startCount() != 2 || door.closedCount() != 1 {
		t.Fatalf("starts %d closes %d", door.startCount(), door.closedCount())
	}
}

func TestAnEveryMinuteScheduleIsNotSkippedByAccounting(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	never := make(chan struct{})
	spent := &spentScript{answer: func(spentCall) (usage.Totals, error) {
		<-never
		return usage.Totals{}, nil
	}}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, func(s *Schedule) { s.Cron = "* * * * *" })
	runOnce(t, st, s.ID)
	door.setStatus("w5:p2", "done")
	now = now.Add(time.Minute)
	st.Tick()
	deadline := time.Now().Add(time.Second)
	for door.startCount() < 2 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if door.startCount() != 2 {
		close(never)
		t.Fatalf("starts %d, want the next minute's run started even while accounting blocks", door.startCount())
	}
	for _, got := range st.List() {
		if got.Skipped == SkipRunning {
			close(never)
			t.Fatalf("the next minute was skipped as running: %+v", got)
		}
	}
	close(never)
	st.Wait()
}

func TestCloseOffFinishUnheardThenNextFireOrHold(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	never := make(chan struct{})
	t.Cleanup(func() { close(never) })
	spent := &spentScript{answer: func(spentCall) (usage.Totals, error) {
		<-never
		return usage.Totals{}, nil
	}}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, func(s *Schedule) { s.Close = false })
	first := runOnce(t, st, s.ID)
	runID := first.LastPane.Run
	door.setStatus("w5:p2", "done")
	second := runOnce(t, st, s.ID)
	if second.LastPane == nil || second.LastPane.Run == runID {
		t.Fatalf("the next run should be recorded: %+v", second.LastPane)
	}
	if r := runOf(t, st, runID); r.Missing != "the next run started before it was measured" || r.Prompt != "" {
		t.Fatalf("the earlier run = %+v", r)
	}
	if spent.n() != 0 || door.startCount() != 2 {
		t.Fatalf("spent %d starts %d", spent.n(), door.startCount())
	}

	// a hold keeps the schedule from recording a new run: the old one stays running for the sweep
	now = time.Date(2026, 12, 17, 10, 8, 0, 0, time.UTC)
	run2 := second.LastPane.Run
	door.setStatus("w5:p2", "done")
	st.Agents.Hold = func(Schedule) string { return "nearly spent" }
	st.Agents.Offer = nil
	runOnce(t, st, s.ID)
	if r := runOf(t, st, run2); !runningRun(r) {
		t.Fatalf("the unmeasured run should stay running: %+v", r)
	}
	st.Agents.Hold = nil
	spent.answer = func(spentCall) (usage.Totals, error) {
		return usage.Totals{Tokens: usage.Tokens{Input: 50}, Turns: 1}, nil
	}
	now = now.Add(2 * time.Minute)
	st.Tick()
	st.Wait()
	if r := runOf(t, st, run2); r.Spent == nil || r.Spent.Input != 50 {
		t.Fatalf("the sweep should measure the old run: %+v", r)
	}
}

func TestAMeasurementInFlightWhenTheNextRunIsRecordedLandsNothing(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	entered := make(chan struct{})
	release := make(chan struct{})
	spent := &spentScript{}
	var calls int
	var callsMu sync.Mutex
	spent.answer = func(c spentCall) (usage.Totals, error) {
		callsMu.Lock()
		calls++
		n := calls
		callsMu.Unlock()
		if n > 1 {
			return usage.Totals{Tokens: usage.Tokens{Input: 7}, Turns: 1}, nil
		}
		close(entered)
		<-release
		return usage.Totals{Tokens: usage.Tokens{Input: 100, Output: 10}, Turns: 1, Cost: 0.5}, nil
	}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, func(s *Schedule) { s.Close = false })
	first := runOnce(t, st, s.ID)
	runID := first.LastPane.Run
	door.setStatus("w5:p2", "done")
	st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	<-entered
	// the next run is recorded while the earlier measurement is in flight
	door.setStatus("w5:p2", "done")
	runOnce(t, st, s.ID)
	close(release)
	st.Wait()
	if spent.n() != 1 {
		t.Fatalf("Spent called %d times (the second run is not answered yet)", spent.n())
	}
	if r := runOf(t, st, runID); r.Missing != "the next run started before it was measured" || r.Spent != nil {
		t.Fatalf("the in-flight result should land nothing: %+v", r)
	}
	if door.startCount() != 2 {
		t.Fatalf("starts %d", door.startCount())
	}
}

func TestBackgroundWorkLeavesTheRunRunningForTheSweep(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	spent := &spentScript{answer: func(spentCall) (usage.Totals, error) {
		return usage.Totals{}, transcript.ErrBackgroundRunning
	}}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, func(s *Schedule) { s.Close = false })
	first := runOnce(t, st, s.ID)
	runID := first.LastPane.Run
	door.setStatus("w5:p2", "done")
	st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	st.Wait()
	if r := runOf(t, st, runID); !runningRun(r) || r.Missing != "" {
		t.Fatalf("background work still out leaves the run running: %+v", r)
	}
	// the sweep does not ask again before backgroundRetry
	now = now.Add(90 * time.Second)
	spent.answer = func(spentCall) (usage.Totals, error) {
		return usage.Totals{Tokens: usage.Tokens{Input: 50}, Turns: 1}, nil
	}
	st.Tick()
	st.Wait()
	if spent.n() != 1 {
		t.Fatalf("Spent called %d times, want 1 before the retry is due", spent.n())
	}
	now = now.Add(2 * time.Minute)
	door.setStatus("w5:p2", "idle")
	st.Tick()
	st.Wait()
	if r := runOf(t, st, runID); r.Spent == nil || r.Spent.Input != 50 {
		t.Fatalf("the sweep should measure once everything reported: %+v", r)
	}
}

// TestDeliveryGate drives the delivery report through the fake's Start; sessions.StartInFolder's goroutine that
// calls the same callback after Input.FirstPrompt has no test of its own here.
func TestDeliveryGate(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	// a report before the pane is placed (the fake reports inside Start) still marks the run delivered
	st, _ := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, nil)
	got := runOnce(t, st, s.ID)
	if !runOf(t, st, got.LastPane.Run).Delivered {
		t.Fatal("a report before the pane is placed should still mark the run delivered")
	}

	// withheld delivery: younger stays running; past startingFor it is missing, never read
	st2, door2 := scoutStore(t, t.TempDir())
	st2.now = func() time.Time { return now }
	door2.withholdDelivery = true
	spent2 := &spentScript{}
	st2.Agents.Spent = spent2.fn()
	s2 := putClaudeScout(t, st2, nil)
	got2 := runOnce(t, st2, s2.ID)
	run2 := got2.LastPane.Run
	door2.setStatus("w5:p2", "done")
	st2.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	st2.Wait()
	if r := runOf(t, st2, run2); !runningRun(r) || r.Missing != "" {
		t.Fatalf("a younger run whose delivery has not been reported stays running: %+v", r)
	}
	// past startingFor, measured only once delivered... a fresh run at an older clock is missing unread
	st3, door3 := scoutStore(t, t.TempDir())
	st3.now = func() time.Time { return now }
	door3.withholdDelivery = true
	spent3 := &spentScript{}
	st3.Agents.Spent = spent3.fn()
	s3 := putClaudeScout(t, st3, nil)
	got3 := runOnce(t, st3, s3.ID)
	run3 := got3.LastPane.Run
	door3.setStatus("w5:p2", "done")
	now = now.Add(startingFor + time.Second)
	st3.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: "done"})
	st3.Wait()
	if r := runOf(t, st3, run3); r.Missing != "remuda did not see its prompt delivered" || r.Spent != nil {
		t.Fatalf("an undelivered run past startingFor = %+v", r)
	}
	if spent3.n() != 0 {
		t.Fatalf("Spent called %d times for an undelivered run", spent3.n())
	}

	// a failed delivery: missing "the prompt never reached the agent"
	st4, door4 := scoutStore(t, t.TempDir())
	door4.deliveryErr = errors.New("the agent did not come up")
	spent4 := &spentScript{}
	st4.Agents.Spent = spent4.fn()
	s4 := putClaudeScout(t, st4, nil)
	got4 := runOnce(t, st4, s4.ID)
	if r := runOf(t, st4, got4.LastPane.Run); r.Missing != "the prompt never reached the agent" {
		t.Fatalf("a failed delivery = %+v", r)
	}
	if spent4.n() != 0 {
		t.Fatalf("Spent called %d times for a failed delivery", spent4.n())
	}

	// a failed start leaves no run in the book
	st5, door5 := scoutStore(t, t.TempDir())
	door5.startErr = errors.New("the agent could not start")
	s5 := putClaudeScout(t, st5, nil)
	got5 := runOnce(t, st5, s5.ID)
	if got5.LastOK || got5.LastPane != nil {
		t.Fatalf("the failed start should be noted: %+v", got5)
	}
	if got := st5.Spend(time.Time{}); len(got.Schedules) != 0 {
		t.Fatalf("a failed start should leave no run: %+v", got)
	}
}

func TestResumedConversationDeliveryLostToARestart(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, dir)
	st.now = func() time.Time { return now }
	door.withholdDelivery = true
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, func(s *Schedule) { s.Cron = "0 */3 * * *" })
	first := runOnce(t, st, s.ID)
	runID := first.LastPane.Run

	// remuda restarts before the delivery's report is heard; the pane resumed a conversation that holds an answer
	now = now.Add(startingFor + time.Second)
	door.answer = "yesterday's answer"
	door.setStatus("w5:p2", "idle")
	st2 := New(dir, nil, door.notify)
	st2.now = func() time.Time { return now }
	st2.Agents = door.agents()
	spent2 := &spentScript{}
	st2.Agents.Spent = spent2.fn()
	st2.Tick()
	st2.Wait()
	if r := runOf(t, st2, runID); r.Missing != "remuda did not see its prompt delivered" {
		t.Fatalf("after a restart the undelivered run = %+v", r)
	}
	if spent2.n() != 0 {
		t.Fatalf("Spent called %d times for an undelivered run", spent2.n())
	}
}

func TestMissReasons(t *testing.T) {
	base := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	// Gone on OnStatus
	st, _ := scoutStore(t, t.TempDir())
	now := base
	st.now = func() time.Time { return now }
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, nil)
	got := runOnce(t, st, s.ID)
	st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "working", To: events.Gone})
	if r := runOf(t, st, got.LastPane.Run); r.Missing != "its tab was gone before it finished" {
		t.Fatalf("gone = %+v", r)
	}

	// machine left the fleet (previousRun's forget)
	st2, door2 := scoutStore(t, t.TempDir())
	st2.now = func() time.Time { return now }
	st2.Agents.Exists = func(string) bool { return false }
	st2.Agents.Spent = (&spentScript{}).fn()
	s2 := putClaudeScout(t, st2, nil)
	got2 := runOnce(t, st2, s2.ID)
	_ = door2
	runOnce(t, st2, s2.ID)
	if r := runOf(t, st2, got2.LastPane.Run); r.Missing != "its machine left the fleet" {
		t.Fatalf("machine left = %+v", r)
	}

	// prompt never took: watched run at rest past startingFor, never worked, no answer
	st3, door3 := scoutStore(t, t.TempDir())
	now3 := base
	st3.now = func() time.Time { return now3 }
	st3.Agents.Spent = (&spentScript{}).fn()
	door3.answer = ""
	s3 := putClaudeScout(t, st3, nil)
	got3 := runOnce(t, st3, s3.ID)
	door3.setStatus("w5:p2", "idle")
	now3 = now3.Add(startingFor + time.Second)
	st3.Tick()
	st3.Wait()
	if r := runOf(t, st3, got3.LastPane.Run); r.Missing != "the prompt never reached the agent" {
		t.Fatalf("never took prompt = %+v", r)
	}

	// Put moved the automation to another machine
	st4, door4 := scoutStore(t, t.TempDir())
	now4 := base
	st4.now = func() time.Time { return now4 }
	st4.Agents.Spent = (&spentScript{}).fn()
	s4 := putClaudeScout(t, st4, nil)
	got4 := runOnce(t, st4, s4.ID)
	_ = door4
	cur := st4.List()[0]
	cur.Machine = "other"
	if _, err := st4.Put(cur); err != nil {
		t.Fatal(err)
	}
	if r := runOf(t, st4, got4.LastPane.Run); r.Missing != "the automation moved to another machine before the run finished" {
		t.Fatalf("moved machine = %+v", r)
	}

	// started on a machine the schedule was moved off meanwhile
	st5, _ := scoutStore(t, t.TempDir())
	st5.now = func() time.Time { return now }
	st5.Agents.Spent = (&spentScript{}).fn()
	origStart := st5.Agents.Start
	var movedID string
	st5.Agents.Start = func(sc Schedule, delivered func(error)) (Started, error) {
		if movedID != "" {
			cur := st5.List()[0]
			cur.Machine = "other"
			_, _ = st5.Put(cur)
		}
		return origStart(sc, delivered)
	}
	s5 := putClaudeScout(t, st5, nil)
	movedID = s5.ID
	got5 := runOnce(t, st5, s5.ID)
	if got5.LastPane != nil {
		t.Fatalf("a start while the automation moved off the machine is not watched: %+v", got5.LastPane)
	}
	// the run recorded for the start was marked missing
	st5.mu.Lock()
	marked := append([]Run(nil), st5.runs.Runs...)
	st5.mu.Unlock()
	if len(marked) != 1 || marked[0].Missing != "the automation moved to another machine as it started" {
		t.Fatalf("started while moved = %+v", marked)
	}
}

func TestWhichSchedulesRecordRuns(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	// claude and codex schedules record runs; codex on a Windows PC and gemini record nothing
	for _, tc := range []struct {
		agent      string
		windows    bool
		setWindows bool
		want       int
	}{
		{"codex", false, false, 1},
		{"codex", false, true, 1},
		{"codex", true, true, 0},
		{"gemini", false, false, 0},
	} {
		st, _ := scoutStore(t, t.TempDir())
		st.now = func() time.Time { return now }
		if tc.setWindows {
			st.Agents.Windows = func(string) bool { return tc.windows }
		}
		s := putClaudeScout(t, st, func(s *Schedule) { s.Agent = tc.agent })
		runOnce(t, st, s.ID)
		if got := st.Spend(time.Time{}); len(got.Schedules) != tc.want {
			t.Fatalf("%s (windows=%v set=%v) recorded %d runs, want %d: %+v", tc.agent, tc.windows, tc.setWindows, len(got.Schedules), tc.want, got)
		}
	}
	// RunAs from codex to Claude Code and from Claude Code to codex are both recorded
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	st.Agents.Spent = (&spentScript{}).fn()
	codex := putClaudeScout(t, st, func(s *Schedule) { s.Agent = "codex" })
	runOnce(t, st, codex.ID)
	if got := st.Spend(time.Time{}); got.Schedules[codex.ID].Runs != 1 {
		t.Fatalf("a codex run should be recorded: %+v", got)
	}
	door.setStatus("w5:p2", "done")
	if _, err := st.RunAs(codex.ID, Swap{Agent: "claude", Model: "claude-fable-5-1"}); err != nil {
		t.Fatal(err)
	}
	if got := st.Spend(time.Time{}); got.Schedules[codex.ID].Runs != 2 {
		t.Fatalf("a swapped Claude Code run should be recorded too: %+v", got)
	}
	st2, door2 := scoutStore(t, t.TempDir())
	st2.now = func() time.Time { return now }
	st2.Agents.Spent = (&spentScript{}).fn()
	claude := putClaudeScout(t, st2, nil)
	runOnce(t, st2, claude.ID)
	door2.setStatus("w5:p2", "done")
	if _, err := st2.RunAs(claude.ID, Swap{Agent: "codex", Model: "gpt-5"}); err != nil {
		t.Fatal(err)
	}
	if got := st2.Spend(time.Time{}); got.Schedules[claude.ID].Runs != 2 {
		t.Fatalf("a swapped codex run should be recorded too: %+v", got)
	}

	// a skipped run and a prompt schedule record nothing
	st3, door3 := scoutStore(t, t.TempDir())
	st3.now = func() time.Time { return now }
	st3.Agents.Spent = (&spentScript{}).fn()
	s3 := putClaudeScout(t, st3, nil)
	runOnce(t, st3, s3.ID)
	door3.setStatus("w5:p2", "working")
	runOnce(t, st3, s3.ID) // skipped: the agent is working
	if got := st3.Spend(time.Time{}); got.Schedules[s3.ID].Runs != 1 {
		t.Fatalf("a skipped run should record nothing: %+v", got)
	}
	promptSched := Schedule{Kind: KindPrompt, Machine: "local", Dir: "/home/me/remuda", Prompt: "hello", Cron: "0 */3 * * *", Enabled: true}
	st4 := New(t.TempDir(), func(machine, dir, text string) (sessions.FolderPane, error) {
		return sessions.FolderPane{Title: "w1:p1"}, nil
	}, nil)
	st4.now = func() time.Time { return now }
	p, err := st4.Put(promptSched)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st4.Run(p.ID); err != nil {
		t.Fatal(err)
	}
	if got := st4.Spend(time.Time{}); len(got.Schedules) != 0 {
		t.Fatalf("a prompt schedule recorded a run: %+v", got)
	}
}

func TestRestartAfterTheWatchWasReleased(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, dir)
	st.now = func() time.Time { return now }
	st.Agents.Spent = (&spentScript{}).fn()
	s := putClaudeScout(t, st, nil)
	got := runOnce(t, st, s.ID)
	runID := got.LastPane.Run
	// the watch is released (as OnStatus does), and remuda restarts before the measurement lands
	st.mu.Lock()
	cur := st.items[s.ID]
	run := *cur.LastPane
	cur.LastPane = nil
	if err := st.saveLocked(); err != nil {
		t.Fatal(err)
	}
	st.mu.Unlock()
	_ = run
	now = now.Add(2 * time.Minute)
	door.setStatus("w5:p2", "done")
	st2 := New(dir, nil, door.notify)
	st2.now = func() time.Time { return now }
	st2.Agents = door.agents()
	spent2 := &spentScript{}
	st2.Agents.Spent = spent2.fn()
	st2.Tick()
	st2.Wait()
	if r := runOf(t, st2, runID); r.Spent == nil || r.Spent.Input != 100 || r.Missing != "" {
		t.Fatalf("the sweep after a restart should measure it: %+v", r)
	}
	if spent2.n() != 1 {
		t.Fatalf("Spent called %d times, want 1", spent2.n())
	}
}

func TestADisabledScheduleFinishedUnheard(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status string
		worked bool
	}{
		{"done without a text answer", "done", false},
		{"idle after working", "idle", true},
	} {
		now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
		st, door := scoutStore(t, t.TempDir())
		st.now = func() time.Time { return now }
		spent := &spentScript{}
		st.Agents.Spent = spent.fn()
		s := putClaudeScout(t, st, func(s *Schedule) { s.Enabled = false })
		got := runOnce(t, st, s.ID)
		runID := got.LastPane.Run
		if tc.worked {
			door.setStatus("w5:p2", "working")
			st.OnStatus(events.PaneStatus{Pane: events.PaneRef{Machine: "local", Pane: "w5:p2"}, From: "", To: "working"})
		}
		door.setStatus("w5:p2", tc.status)
		now = now.Add(2 * time.Minute)
		st.Tick()
		st.Wait()
		if r := runOf(t, st, runID); r.Spent == nil || r.Spent.Input != 100 {
			t.Fatalf("%s: %+v", tc.name, r)
		}
		if door.closedCount() != 0 || len(door.pushed) != 0 {
			t.Fatalf("%s: the sweep must not close or push (closed %d, pushed %d)", tc.name, door.closedCount(), len(door.pushed))
		}
		for _, cur := range st.List() {
			if cur.LastPane == nil || cur.LastPane.Run != runID {
				t.Fatalf("%s: LastPane should be kept: %+v", tc.name, cur.LastPane)
			}
		}
	}
}

func TestTheSweepLeavesUnfinishedRunsAlone(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 7, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, nil)
	got := runOnce(t, st, s.ID)
	runID := got.LastPane.Run
	for _, status := range []string{"", "working", "blocked"} {
		door.setStatus("w5:p2", status)
		now = now.Add(2 * time.Minute)
		st.Tick()
		st.Wait()
		if r := runOf(t, st, runID); !runningRun(r) {
			t.Fatalf("status %q: the sweep changed the run: %+v", status, r)
		}
	}
	if spent.n() != 0 {
		t.Fatalf("Spent called %d times", spent.n())
	}
	door.setStatus("w5:p2", events.Gone)
	st.Tick()
	st.Wait()
	if r := runOf(t, st, runID); r.Missing != "its tab was gone before it finished" {
		t.Fatalf("gone: %+v", r)
	}
}

func TestABlockedSweepDoesNotDelayTheCron(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	st, door := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	// schedule with a run for the sweep to look at
	spent := &spentScript{}
	st.Agents.Spent = spent.fn()
	s := putClaudeScout(t, st, func(s *Schedule) { s.Close = false })
	first := runOnce(t, st, s.ID)
	door.setStatus("w5:p2", "done")
	// a second schedule due this minute
	due, err := st.Put(Schedule{Kind: KindAgent, Machine: "local", Dir: "/home/me/other", Agent: "codex", Prompt: "due", Cron: "* * * * *", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(2 * time.Minute) // both sweepAfter and the next minute
	firstStatus := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	calls := 0
	st.Agents.Status = func(machine, pane string) string {
		if pane != "w5:p2" {
			return ""
		}
		calls++
		if calls == 1 {
			once.Do(func() { close(firstStatus) })
			<-release
		}
		return "done"
	}
	started := make(chan struct{}, 1)
	origStart := st.Agents.Start
	st.Agents.Start = func(sc Schedule, delivered func(error)) (Started, error) {
		if sc.ID == due.ID {
			started <- struct{}{}
		}
		return origStart(sc, delivered)
	}
	st.Tick()
	<-firstStatus
	select {
	case <-started:
	case <-time.After(time.Second):
		close(release)
		t.Fatal("a sweep blocked in Status must not delay a due schedule's dispatch")
	}
	st.Tick() // a second tick while the sweep blocks starts no second sweep
	time.Sleep(20 * time.Millisecond)
	st.mu.Lock()
	callCount := calls
	st.mu.Unlock()
	if callCount != 1 {
		close(release)
		t.Fatalf("sweep Status calls = %d while the first sweep is blocked", callCount)
	}
	close(release)
	st.Wait()
	if r := runOf(t, st, first.LastPane.Run); r.Spent == nil {
		t.Fatalf("the sweep should measure the run after its block: %+v", r)
	}
	_ = first
}

func TestSpendCountsAndExcludes(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	st, _ := scoutStore(t, t.TempDir())
	st.now = func() time.Time { return now }
	st.runs.Since = now.Add(-30 * 24 * time.Hour)
	mk := func(at time.Time, st8 string) string {
		st.mu.Lock()
		defer st.mu.Unlock()
		id := state.NewID()
		r := Run{ID: id, Schedule: "sc", Machine: "local", Pane: "p1", At: at}
		switch st8 {
		case RunMeasured:
			r.Spent = &usage.Totals{Tokens: usage.Tokens{Input: 100, Output: 10}, Turns: 1, Cost: 0.5}
		case RunMissing:
			r.Missing = "broken"
		}
		st.runs.Runs = append(st.runs.Runs, r)
		st.saveRunsLocked()
		return id
	}
	mk(now.Add(-49*time.Hour), RunMeasured) // outside a 48h period
	idRun := mk(now.Add(-26*time.Hour), RunRunning)
	mk(now.Add(-23*time.Hour), RunMissing)
	mk(now.Add(-1*time.Hour), RunMeasured)
	mk(now.Add(-10*time.Minute), RunMeasured)
	young := mk(now.Add(-5*time.Minute), RunRunning)

	got := st.Spend(now.Add(-48 * time.Hour))
	if !got.Counted["claude"].Equal(st.runs.Since) || got.Counted["codex"].IsZero() {
		t.Fatalf("spend header = %+v", got)
	}
	if len(got.NotOnWindows) != 1 || got.NotOnWindows[0] != "codex" {
		t.Fatalf("not on windows = %+v", got.NotOnWindows)
	}
	ss := got.Schedules["sc"]
	if ss.Runs != 5 || ss.Measured != 2 || ss.Missing != 2 || ss.Running != 1 {
		t.Fatalf("counts = %+v", ss)
	}
	if ss.Total.Turns != 2 || ss.Total.Input != 200 || ss.Total.Cost != 1 {
		t.Fatalf("total = %+v", ss.Total)
	}
	if ss.Last.State != RunRunning || ss.Last.Spent != nil || !ss.Last.At.Equal(now.Add(-5*time.Minute)) {
		t.Fatalf("last = %+v", ss.Last)
	}
	if _, ok := got.Schedules["other"]; ok {
		t.Fatal("another schedule should not appear")
	}
	if r := runOf(t, st, idRun); r.ID != "" {
		_ = r
	}
	// outside the period excluded
	all := st.Spend(time.Time{})
	if all.Schedules["sc"].Runs != 6 {
		t.Fatalf("all runs = %+v", all.Schedules["sc"])
	}
	youngr := runOf(t, st, young)
	if youngr.Missing != "" {
		t.Fatalf("a young unmeasured run must not be rewritten: %+v", youngr)
	}
}

func TestCodexCountingStartsOntoABookFromBeforeAndIsKept(t *testing.T) {
	dir := t.TempDir()
	since := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	legacy := `{"since":"` + since.Format(time.RFC3339) + `","runs":[]}`
	if err := os.WriteFile(filepath.Join(dir, runsFile), []byte(legacy), 0o600); err != nil {
		t.Fatal(err)
	}
	st := New(dir, nil, nil)
	got := st.Spend(time.Time{})
	if !got.Counted["claude"].Equal(since) || got.Counted["codex"].IsZero() {
		t.Fatalf("a book from before Codex: %+v", got.Counted)
	}
	known := time.Date(2026, 12, 18, 9, 30, 0, 0, time.UTC)
	st.mu.Lock()
	st.runs.CodexSince = known
	st.saveRunsLocked()
	st.mu.Unlock()
	st2 := New(dir, nil, nil)
	if got := st2.Spend(time.Time{}); !got.Counted["codex"].Equal(known) || !got.Counted["claude"].Equal(since) {
		t.Fatalf("the counting dates should survive a reload: %+v", got.Counted)
	}
}

func TestTheBookPrunesKeepsAndSurvives(t *testing.T) {
	now := time.Date(2026, 12, 17, 12, 0, 0, 0, time.UTC)
	dir := t.TempDir()
	st, _ := scoutStore(t, dir)
	st.now = func() time.Time { return now }
	st.mu.Lock()
	old := state.NewID()
	st.runs.Runs = append(st.runs.Runs, Run{ID: old, Schedule: "sc", Machine: "local", Prompt: "old", At: now.Add(-91 * 24 * time.Hour)})
	recent := st.recordRunLocked("sc", "local", "new", now.Add(-time.Hour))
	st.mu.Unlock()
	st.mu.Lock()
	pruned := st.runLocked(old) == nil
	st.mu.Unlock()
	if !pruned {
		t.Fatal("a run older than 90 days should be pruned on the next save")
	}
	// survives a new Store on the same dir
	st2 := New(dir, nil, nil)
	got := st2.Spend(time.Time{})
	if got.Schedules["sc"].Runs != 1 {
		t.Fatalf("after reload = %+v", got)
	}
	if runOf(t, st2, recent).Prompt != "new" {
		t.Fatal("the recent run should survive")
	}
	// Delete drops its runs
	sch := putClaudeScout(t, st2, nil)
	st2.mu.Lock()
	r2 := st2.recordRunLocked(sch.ID, "local", "x", now)
	st2.mu.Unlock()
	_ = r2
	if err := st2.Delete(sch.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok := st2.Spend(time.Time{}).Schedules[sch.ID]; ok {
		t.Fatal("the deleted schedule's runs should be gone")
	}
	// an unreadable book reads as empty and counting starts afresh
	bad := t.TempDir()
	if err := os.WriteFile(filepath.Join(bad, "schedule-runs.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	st3 := New(bad, nil, nil)
	if st3.runs.Since.IsZero() || len(st3.runs.Runs) != 0 {
		t.Fatalf("an unreadable book = %+v", st3.runs)
	}
	if got := st3.Spend(time.Time{}); got.Schedules == nil || len(got.Schedules) != 0 {
		t.Fatalf("spend from an empty book = %+v", got)
	}
}
