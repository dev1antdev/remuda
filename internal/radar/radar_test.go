package radar

import (
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

func snap(status string, focused bool) *coreapi.Snapshot {
	return &coreapi.Snapshot{Panes: []coreapi.PaneInfo{{PaneID: "p1", Agent: "claude", AgentStatus: status, Focused: focused}}}
}

func display(t *Tracker, s *coreapi.Snapshot) Display {
	return t.Display("m", &s.Panes[0])
}

func TestDoneIsHeldUntilSeen(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusWorking, false), now)
	tr.Observe("m", snap(coreapi.StatusWorking, false), now.Add(time.Second))
	tr.Observe("m", snap(coreapi.StatusDone, false), now.Add(5*time.Second))
	for i := 0; i < 5; i++ {
		s := snap(coreapi.StatusIdle, false)
		tr.Observe("m", s, now.Add(time.Duration(10+i)*time.Second))
		if d := display(tr, s); d.State != coreapi.StatusDone {
			t.Fatalf("tick %d: %s, want done held", i, d.State)
		}
	}
	tr.Seen("m", "p1")
	s := snap(coreapi.StatusIdle, false)
	tr.Observe("m", s, now.Add(20*time.Second))
	if d := display(tr, s); d.State != coreapi.StatusIdle || d.LastActive != now.Add(time.Second).UnixMilli() {
		t.Fatalf("after seen: %+v", d)
	}
}

func TestHerdrFocusCountsAsSeen(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusWorking, false), now)
	tr.Observe("m", snap(coreapi.StatusIdle, false), now.Add(5*time.Second))
	s := snap(coreapi.StatusIdle, true)
	tr.Observe("m", s, now.Add(6*time.Second))
	if d := display(tr, s); d.State != coreapi.StatusIdle {
		t.Fatalf("focused pane still %s", d.State)
	}
}

func TestIdleBlinkWithinGraceIsStillWorking(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusWorking, false), now)
	s := snap(coreapi.StatusIdle, false)
	tr.Observe("m", s, now.Add(time.Second))
	if d := display(tr, s); d.State != coreapi.StatusWorking {
		t.Fatalf("one second after working: %s, want working (grace)", d.State)
	}
	tr.Observe("m", s, now.Add(4*time.Second))
	if d := display(tr, s); d.State != coreapi.StatusDone {
		t.Fatalf("after the grace: %s, want done", d.State)
	}
}

func TestQuestionIsHeldUntilItWorksAgain(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusWorking, false), now)
	tr.Observe("m", snap(coreapi.StatusBlocked, false), now.Add(5*time.Second))
	// herdr may read the dialog as idle once the menu scrolls away
	s := snap(coreapi.StatusIdle, false)
	tr.Observe("m", s, now.Add(10*time.Second))
	if d := display(tr, s); d.State != coreapi.StatusBlocked {
		t.Fatalf("question let go: %s", d.State)
	}
	w := snap(coreapi.StatusWorking, false)
	tr.Observe("m", w, now.Add(15*time.Second))
	if d := display(tr, w); d.State != coreapi.StatusWorking {
		t.Fatalf("working again: %s", d.State)
	}
}

func TestQuestionWithNoWorkBeforeItIsNotHeld(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusBlocked, false), now)
	s := snap(coreapi.StatusIdle, false)
	tr.Observe("m", s, now.Add(5*time.Second))
	if d := display(tr, s); d.State != coreapi.StatusIdle {
		t.Fatalf("a dialog that was simply closed: %s, want idle", d.State)
	}
}

func TestRecoveryAndPersistence(t *testing.T) {
	dir := t.TempDir()
	stamp := time.Now().Add(-3 * time.Hour).Truncate(time.Millisecond)
	tr := New(dir, func(string, *coreapi.PaneInfo) time.Time { return stamp })
	s := snap(coreapi.StatusIdle, false)
	tr.Observe("m", s, time.Now())
	deadline := time.Now().Add(2 * time.Second)
	for display(tr, s).LastActive == 0 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if d := display(tr, s); d.LastActive != stamp.UnixMilli() {
		t.Fatalf("recovered %d, want %d", d.LastActive, stamp.UnixMilli())
	}
	tr.Flush()
	tr2 := New(dir, func(string, *coreapi.PaneInfo) time.Time { t.Fatal("recovery asked twice"); return time.Time{} })
	tr2.Observe("m", s, time.Now())
	if d := display(tr2, s); d.LastActive != stamp.UnixMilli() {
		t.Fatalf("after restart: %+v", d)
	}
}

func TestGonePanesAreForgotten(t *testing.T) {
	tr := New(t.TempDir(), nil)
	tr.Observe("m", snap(coreapi.StatusWorking, false), time.Now())
	tr.Observe("m", &coreapi.Snapshot{}, time.Now())
	if _, ok := tr.panes["m|p1"]; ok {
		t.Fatal("closed pane kept")
	}
}

func TestSeenHoldsWhileHerdrStillSaysDone(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusWorking, false), now)
	// herdr keeps reporting done for hours after a finish
	for i := 0; i < 3; i++ {
		tr.Observe("m", snap(coreapi.StatusDone, false), now.Add(time.Duration(5+i)*time.Second))
	}
	tr.Seen("m", "p1")
	for i := 0; i < 5; i++ {
		s := snap(coreapi.StatusDone, false)
		tr.Observe("m", s, now.Add(time.Duration(20+i)*time.Second))
		if d := display(tr, s); d.State != coreapi.StatusIdle {
			t.Fatalf("poll %d after seen: %s, want idle", i, d.State)
		}
	}
	tr.Observe("m", snap(coreapi.StatusWorking, false), now.Add(40*time.Second))
	s := snap(coreapi.StatusDone, false)
	tr.Observe("m", s, now.Add(45*time.Second))
	if d := display(tr, s); d.State != coreapi.StatusDone {
		t.Fatalf("a new finish: %s, want done", d.State)
	}
}

func TestRestartKeepsTicksAndRaisesNone(t *testing.T) {
	dir := t.TempDir()
	tr := New(dir, nil)
	now := time.Now()
	two := &coreapi.Snapshot{Panes: []coreapi.PaneInfo{
		{PaneID: "p1", Agent: "claude", AgentStatus: coreapi.StatusWorking},
		{PaneID: "p2", Agent: "claude", AgentStatus: coreapi.StatusWorking},
	}}
	tr.Observe("m", two, now)
	two.Panes[0].AgentStatus, two.Panes[1].AgentStatus = coreapi.StatusDone, coreapi.StatusDone
	tr.Observe("m", two, now.Add(5*time.Second))
	tr.Seen("m", "p2")
	tr.Flush()

	tr2 := New(dir, nil)
	three := &coreapi.Snapshot{Panes: []coreapi.PaneInfo{
		{PaneID: "p1", Agent: "claude", AgentStatus: coreapi.StatusDone},
		{PaneID: "p2", Agent: "claude", AgentStatus: coreapi.StatusDone},
		{PaneID: "p3", Agent: "claude", AgentStatus: coreapi.StatusDone},
	}}
	tr2.Observe("m", three, now.Add(time.Minute))
	if d := tr2.Display("m", &three.Panes[0]); d.State != coreapi.StatusDone {
		t.Fatalf("p1 (unseen before the restart): %s, want done held", d.State)
	}
	if d := tr2.Display("m", &three.Panes[1]); d.State != coreapi.StatusIdle {
		t.Fatalf("p2 (seen before the restart): %s, want idle", d.State)
	}
	if d := tr2.Display("m", &three.Panes[2]); d.State != coreapi.StatusIdle {
		t.Fatalf("p3 (finished before remuda ran): %s, want idle", d.State)
	}
	three.Panes[2].AgentStatus = coreapi.StatusWorking
	tr2.Observe("m", three, now.Add(2*time.Minute))
	three.Panes[2].AgentStatus = coreapi.StatusDone
	tr2.Observe("m", three, now.Add(3*time.Minute))
	if d := tr2.Display("m", &three.Panes[2]); d.State != coreapi.StatusDone {
		t.Fatalf("p3 new finish: %s, want done", d.State)
	}
}

// A finish looked at through remuda tells its ear once, as the tick comes down, and stays looked at until the agent
// works again; herdr's own focus brings the tick down without counting as a look here.
func TestAFinishLookedAtThroughRemudaIsTold(t *testing.T) {
	tr := New(t.TempDir(), nil)
	var told []string
	tr.OnSeen = func(machineID, paneID string) { told = append(told, machineID+"|"+paneID) }
	now := time.Now()
	tr.Observe("m", snap(coreapi.StatusWorking, false), now)
	tr.Seen("m", "p1")
	if len(told) != 0 || tr.Looked("m", "p1") {
		t.Fatalf("a look while it works: told %v, looked %v", told, tr.Looked("m", "p1"))
	}
	tr.Observe("m", snap(coreapi.StatusDone, false), now.Add(5*time.Second))
	tr.Seen("m", "p1")
	tr.Seen("m", "p1")
	if len(told) != 1 || told[0] != "m|p1" || !tr.Looked("m", "p1") {
		t.Fatalf("told %v, looked %v; want one word and looked", told, tr.Looked("m", "p1"))
	}
	tr.Observe("m", snap(coreapi.StatusWorking, false), now.Add(10*time.Second))
	if tr.Looked("m", "p1") {
		t.Fatal("still looked at once the agent works again")
	}
	tr.Observe("m", snap(coreapi.StatusDone, true), now.Add(15*time.Second))
	if tr.Looked("m", "p1") || len(told) != 1 {
		t.Fatalf("herdr's own focus: looked %v, told %v", tr.Looked("m", "p1"), told)
	}
	// a headless herdr keeps one pane focused for good: its finish, the tick down already, is still looked at here
	tr.Seen("m", "p1")
	if len(told) != 2 || !tr.Looked("m", "p1") {
		t.Fatalf("a look at herdr's focused pane: told %v, looked %v", told, tr.Looked("m", "p1"))
	}
	tr.Seen("m", "p1")
	if len(told) != 2 {
		t.Fatalf("told again: %v", told)
	}
}

func TestSeenStampsTheLookTime(t *testing.T) {
	tr := New(t.TempDir(), nil)
	now := time.Now()
	if !tr.LookedAt("m", "p1").IsZero() {
		t.Fatal("an untracked pane was looked at")
	}
	tr.Observe("m", snap(coreapi.StatusIdle, false), now)
	if !tr.LookedAt("m", "p1").IsZero() {
		t.Fatal("a pane not looked at carries a look time")
	}
	before := time.Now()
	tr.Seen("m", "p1")
	got := tr.LookedAt("m", "p1")
	if got.Before(before) || got.After(time.Now()) {
		t.Fatalf("LookedAt %v, want within the Seen call", got)
	}
}
