package sleep

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/machines"
)

// idleHarness is an idle sleep over the fake core with every Idle reading answerable: one pane's reading stands for
// all unless rests names another.
type idleHarness struct {
	f             *fakeHerdr
	s             *Service
	now           time.Time
	after         time.Duration
	rests         map[string]Rest
	viewers       int
	limited       bool
	scheduled     bool
	background    string
	backgroundErr error
	draft         bool
	draftErr      error
	canResume     func(Agent) error
	typed         []string
}

func newIdleHarness(t *testing.T, panes ...coreapi.PaneInfo) *idleHarness {
	t.Helper()
	quick(t)
	h := &idleHarness{
		f:     newFake(panes...),
		now:   time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC),
		after: 15 * time.Minute,
		rests: map[string]Rest{},
	}
	h.s = &Service{Store: Open(""), Typed: func(machineID, paneID, text string, keys bool) { h.typed = append(h.typed, text) }}
	h.s.Idle = Idle{
		Machines: func() []*machines.Machine { return nil },
		Snapshot: func(string) *coreapi.Snapshot { snap, _ := h.f.SessionSnapshot(); return snap },
		Rest: func(_ string, p *coreapi.PaneInfo) Rest {
			if r, ok := h.rests[p.PaneID]; ok {
				return r
			}
			return Rest{State: coreapi.StatusIdle, LastWork: h.now.Add(-time.Hour)}
		},
		Viewers:   func(string, string) int { return h.viewers },
		Limited:   func(string, string) bool { return h.limited },
		Scheduled: func(string, string, string) bool { return h.scheduled },
		Background: func(string, string) (string, error) {
			return h.background, h.backgroundErr
		},
		Draft: func(string, string) (bool, error) { return h.draft, h.draftErr },
	}
	return h
}

func (h *idleHarness) sweep() int {
	snap, _ := h.f.SessionSnapshot()
	canResume := h.canResume
	if canResume == nil {
		canResume = noChecks
	}
	return h.s.sweepIdle(h.f, "local", snap, h.after, h.now, canResume)
}

func (h *idleHarness) holds(pane string) bool { return h.s.Store.HoldsPane("local", pane) }

func manyIdle(t *testing.T, panes ...coreapi.PaneInfo) *idleHarness {
	return newIdleHarness(t, panes...)
}

func TestSweepIdleSleepsAnEligibleClaudeCodeAlone(t *testing.T) {
	h := manyIdle(t,
		agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusDone, "/work/api"),
		agentPane("w1:p2", "w1:t1", "claude", sidB, coreapi.StatusWorking, "/work/api"), // at work: left as it is
		agentPane("w1:p3", "w1:t1", "codex", sidC, coreapi.StatusIdle, "/work/api"),     // another agent: never slept
		shellPane("w1:p4", "w1:t1", "/work/api"),
	)
	h.rests["w1:p2"] = Rest{State: coreapi.StatusWorking, LastWork: h.now}
	h.rests["w1:p1"] = Rest{State: coreapi.StatusDone, LastWork: h.now.Add(-time.Hour)}
	if n := h.sweep(); n != 1 {
		t.Fatalf("swept %d, want 1", n)
	}
	if len(h.f.exits) != 1 || h.f.exits[0] != "w1:p1 /exit" {
		t.Fatalf("exits: %v", h.f.exits)
	}
	if len(h.f.typed) != 0 {
		t.Fatalf("a key or a prompt was typed: %v", h.f.typed)
	}
	if len(h.typed) != 1 || h.typed[0] != "/exit" {
		t.Fatalf("the activity heard: %v", h.typed)
	}
	_, a, ok := h.s.Store.IdleAgent("local", "w1:p1")
	if !ok || !a.Idle || !a.Unseen || a.Exit != "" || a.Kind != "claude" || a.Session != sidA || a.Dir != "/work/api" || a.Title != "✳ claude" {
		t.Fatalf("the record: %+v %v", a, ok)
	}
	if h.holds("w1:p2") || h.holds("w1:p3") || h.holds("w1:p4") || !h.holds("w1:p1") {
		t.Fatal("the record holds more than the one sleeper")
	}
	if h.s.Store.Status("local", "w1") != nil {
		t.Fatal("a workspace whose only sleeper went by itself reads asleep")
	}
	if p := h.f.pane("w1:p2"); p == nil || p.Agent != "claude" || p.AgentStatus != coreapi.StatusWorking {
		t.Fatalf("the working sibling: %+v", p)
	}
	if p := h.f.pane("w1:p3"); p == nil || p.Agent != "codex" {
		t.Fatalf("the codex sibling: %+v", p)
	}
	if p := h.f.pane("w1:p4"); p == nil || p.Agent != "" {
		t.Fatalf("the shell: %+v", p)
	}
	if got := h.s.Store.PaneStatus("local", "w1", "w1:p1"); got == nil || got.Agent != "claude" || !got.Unseen || !got.At.Equal(h.now) || got.Title != "✳ claude" {
		t.Fatalf("PaneStatus: %+v", got)
	}
}

func TestSweepIdleSkipsWhatIsNotEligible(t *testing.T) {
	claude := agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api")
	cases := []struct {
		name  string
		setup func(h *idleHarness)
	}{
		{"a working agent", func(h *idleHarness) {
			h.rests["w1:p1"] = Rest{State: coreapi.StatusWorking, LastWork: h.now.Add(-time.Hour)}
		}},
		{"an asking agent", func(h *idleHarness) {
			h.rests["w1:p1"] = Rest{State: coreapi.StatusBlocked, LastWork: h.now.Add(-time.Hour)}
		}},
		{"a finish never looked at and the agent not at rest", func(h *idleHarness) {
			h.rests["w1:p1"] = Rest{State: coreapi.StatusUnknown, LastWork: h.now.Add(-time.Hour)}
		}},
		{"an agent that just worked", func(h *idleHarness) {
			h.rests["w1:p1"] = Rest{State: coreapi.StatusIdle, LastWork: h.now.Add(-5 * time.Minute)}
		}},
		{"an agent looked at just now", func(h *idleHarness) {
			h.rests["w1:p1"] = Rest{State: coreapi.StatusIdle, LastWork: h.now.Add(-time.Hour), LookedAt: h.now.Add(-5 * time.Minute)}
		}},
		{"a viewer has it open", func(h *idleHarness) { h.viewers = 1 }},
		{"a plan limit or a booking", func(h *idleHarness) { h.limited = true }},
		{"a prompt schedule on its folder", func(h *idleHarness) { h.scheduled = true }},
		{"a background task running", func(h *idleHarness) { h.background = "1 background task running" }},
		{"background work unreadable", func(h *idleHarness) { h.backgroundErr = errors.New("ssh lost") }},
		{"a draft in its box", func(h *idleHarness) { h.draft = true }},
		{"its box unreadable", func(h *idleHarness) { h.draftErr = errors.New("no box") }},
		{"no resumable session", func(h *idleHarness) { h.canResume = func(Agent) error { return errors.New("session file gone") } }},
		{"already held", func(h *idleHarness) {
			h.s.Store.put("local", "w1", asleep(sleeper("w1:p1", "w1:t1", "claude", sidA)))
		}},
		{"its workspace claimed", func(h *idleHarness) {
			if err := h.s.claim("local", "w1", "sleep"); err != nil {
				h.s = nil
			}
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := manyIdle(t, claude)
			c.setup(h)
			if h.s == nil {
				t.Fatal("claim")
			}
			h.sweep()
			if len(h.f.exits) != 0 || len(h.f.typed) != 0 {
				t.Fatalf("exits %v, typed %v", h.f.exits, h.f.typed)
			}
			if c.name != "already held" && h.holds("w1:p1") {
				t.Fatalf("a record was written")
			}
		})
	}
	// another agent kind, and a Claude Code with no session id
	for _, pane := range []coreapi.PaneInfo{
		agentPane("w1:p1", "w1:t1", "codex", sidB, coreapi.StatusIdle, "/work/api"),
		agentPane("w1:p1", "w1:t1", "claude", "", coreapi.StatusIdle, "/work/api"),
	} {
		h := manyIdle(t, pane)
		h.sweep()
		if len(h.f.exits) != 0 || h.holds("w1:p1") {
			t.Fatalf("%s: exits %v", pane.Agent, h.f.exits)
		}
	}
}

func TestSweepIdleAsksAgainUnderTheHoldBeforeTheExit(t *testing.T) {
	claude := agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api")
	for _, c := range []struct {
		name string
		wrap func(h *idleHarness)
	}{
		{"a draft appeared", func(h *idleHarness) {
			calls, orig := 0, h.s.Idle.Draft
			h.s.Idle.Draft = func(m, p string) (bool, error) {
				calls++
				if calls > 1 {
					return true, nil
				}
				return orig(m, p)
			}
		}},
		{"the box became unreadable", func(h *idleHarness) {
			calls, orig := 0, h.s.Idle.Draft
			h.s.Idle.Draft = func(m, p string) (bool, error) {
				calls++
				if calls > 1 {
					return false, errors.New("no box")
				}
				return orig(m, p)
			}
		}},
		{"a viewer opened it", func(h *idleHarness) {
			calls := 0
			h.s.Idle.Viewers = func(string, string) int {
				calls++
				if calls > 1 {
					return 1
				}
				return 0
			}
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			h := manyIdle(t, claude)
			c.wrap(h)
			h.sweep()
			if len(h.f.exits) != 0 || len(h.typed) != 0 || h.holds("w1:p1") {
				t.Fatalf("exits %v, typed %v, held %v", h.f.exits, h.typed, h.holds("w1:p1"))
			}
		})
	}
}

type holdLock struct {
	mu   sync.Mutex
	held *bool
}

func (l *holdLock) Lock() {
	l.mu.Lock()
	if l.held != nil {
		*l.held = true
	}
	l.mu.Unlock()
}

func (l *holdLock) Unlock() {
	l.mu.Lock()
	if l.held != nil {
		*l.held = false
	}
	l.mu.Unlock()
}

func TestTheRecheckRunsUnderTheHold(t *testing.T) {
	h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	var held bool
	var seen []bool
	orig := h.s.Idle.Draft
	calls := 0
	h.s.Idle.Draft = func(m, p string) (bool, error) {
		calls++
		seen = append(seen, held)
		if calls > 1 {
			return true, nil // a draft appeared: no exit from here
		}
		return orig(m, p)
	}
	h.s.Lock = func(machineID, paneID string) sync.Locker { return &holdLock{held: &held} }
	h.sweep()
	if len(seen) != 2 || seen[0] || !seen[1] {
		t.Fatalf("the draft checks: %v (want the sweep's outside the hold, the recheck inside it)", seen)
	}
	if len(h.f.exits) != 0 || h.holds("w1:p1") {
		t.Fatalf("exits %v, held %v", h.f.exits, h.holds("w1:p1"))
	}
}

func TestAnUntypedRefusalTakesTheAgentOffTheRecord(t *testing.T) {
	for _, code := range []string{"agent_blocked", "agent_working", "agent_not_ready", "agent_not_found", "agent_left", "pane_not_found", "invalid_request"} {
		t.Run(code, func(t *testing.T) {
			h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
			h.f.exitErr = &coreapi.Error{Code: code, Message: "refused"}
			h.sweep()
			if len(h.f.exits) != 1 {
				t.Fatalf("exits: %v", h.f.exits)
			}
			if len(h.typed) != 0 {
				t.Fatalf("typed %v on a refusal that typed nothing", h.typed)
			}
			if h.holds("w1:p1") {
				t.Fatal("an untyped refusal kept the record")
			}
		})
	}
}

// A client without the single-attempt exit (an older machine) refuses before typing anything: the agent is taken
// off the record, not left pending.
type plainLeaver struct {
	f *fakeHerdr
}

func (p plainLeaver) SessionSnapshot() (*coreapi.Snapshot, error) { return p.f.SessionSnapshot() }
func (p plainLeaver) AgentPrompt(target, text string) error       { return p.f.AgentPrompt(target, text) }
func (p plainLeaver) PaneSendKeys(pane string, keys []string) error {
	return p.f.PaneSendKeys(pane, keys)
}

func TestAMachineWithoutSingleExitLeavesNoRecord(t *testing.T) {
	h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	snap, _ := h.f.SessionSnapshot()
	client := plainLeaver{f: h.f}
	h.s.sweepIdle(client, "local", snap, h.after, h.now, noChecks)
	if len(h.f.exits) != 0 || len(h.f.typed) != 0 || len(h.typed) != 0 {
		t.Fatalf("exits %v, fake keys %v, typed %v", h.f.exits, h.f.typed, h.typed)
	}
	if h.holds("w1:p1") {
		_, a, _ := h.s.Store.IdleAgent("local", "w1:p1")
		t.Fatalf("a machine that cannot exit once left a record: %+v", a)
	}
}

func TestATypedExitWhoseOutcomeIsUnknownStaysPending(t *testing.T) {
	cases := []struct {
		name string
		err  error
	}{
		{"the Enter was held back", &coreapi.Error{Code: "not_submitted", Message: "pasted"}},
		{"deadline", errors.New("terminal.send: context deadline exceeded")},
		{"transport", errors.New("connection reset")},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
			h.f.exitErr = c.err
			h.sweep()
			if len(h.f.exits) != 1 || len(h.typed) != 1 || h.typed[0] != "/exit" {
				t.Fatalf("exits %v, typed %v", h.f.exits, h.typed)
			}
			_, a, ok := h.s.Store.IdleAgent("local", "w1:p1")
			if !ok || a.Exit != "pending" || !a.Idle {
				t.Fatalf("the record: %+v %v", a, ok)
			}
		})
	}
	// an agent that lingered after the exit: the record stays pending too, and no key is pressed
	h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	h.f.stubborn["w1:p1"] = true
	h.sweep()
	if len(h.f.exits) != 1 || len(h.f.typed) != 0 {
		t.Fatalf("exits %v, keys %v", h.f.exits, h.f.typed)
	}
	if _, a, ok := h.s.Store.IdleAgent("local", "w1:p1"); !ok || a.Exit != "pending" {
		t.Fatalf("a lingering agent: %+v %v", a, ok)
	}
}

func TestAViewerDefersTheIdleSleepByTheTimeout(t *testing.T) {
	h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	h.viewers = 1
	h.sweep()
	if len(h.f.exits) != 0 {
		t.Fatalf("a viewed pane was slept: %v", h.f.exits)
	}
	h.viewers = 0
	h.now = h.now.Add(5 * time.Minute)
	h.sweep()
	if len(h.f.exits) != 0 {
		t.Fatalf("slept %v after its viewer left 5 min ago", h.f.exits)
	}
	h.now = h.now.Add(11 * time.Minute)
	h.sweep()
	if len(h.f.exits) != 1 {
		t.Fatalf("never slept after the timeout from its viewer: %v", h.f.exits)
	}
}

func TestSweepIdleDoesNothingWhenUnwiredOrOff(t *testing.T) {
	s := &Service{Store: Open("")}
	s.SweepIdle(time.Now()) // nil Idle: logged once, nothing done
	s.SweepIdle(time.Now())
	h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	if err := h.s.Store.SetSettings(Settings{IdleMinutes: 0}); err != nil {
		t.Fatal(err)
	}
	h.s.SweepIdle(h.now)
	swept := 0
	h.s.Idle.Machines = func() []*machines.Machine { swept++; return nil }
	h.s.SweepIdle(h.now)
	if swept != 0 {
		t.Fatalf("a sweep ran with the timeout off (%d reads of the machines)", swept)
	}
}

func TestSweepIdleOnlyRunsOneAtATime(t *testing.T) {
	h := manyIdle(t, agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	h.s.Store.SetSettings(Settings{IdleMinutes: 15})
	started := make(chan struct{})
	release := make(chan struct{})
	h.s.Idle.Machines = func() []*machines.Machine { return nil }
	var wg sync.WaitGroup
	wg.Add(1)
	h.s.mu.Lock()
	h.s.sweeping = true // a sweep stands: a second does nothing
	h.s.mu.Unlock()
	go func() { defer wg.Done(); h.s.SweepIdle(h.now); close(started) }()
	<-started
	h.s.mu.Lock()
	still := h.s.sweeping
	h.s.mu.Unlock()
	if !still {
		t.Fatal("the running sweep was cleared by another tick")
	}
	close(release)
	wg.Wait()
}

func TestWakeKeepsAnAgentWhoseExitIsStillPending(t *testing.T) {
	f := newFake(agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api"))
	s := &Service{Store: Open("")}
	a := idleAgent("w1:p1", "claude", sidA)
	if err := s.Store.putIdle("local", "w1", "api", "/work/api", a, time.Now()); err != nil {
		t.Fatal(err)
	}
	_, kept, _ := s.Store.IdleAgent("local", "w1:p1")
	var log []string
	o := s.wakeOne(f, "local", "w1", kept, noChecks, func(line string) { log = append(log, line) })
	if o.back || o.kept == nil || o.why != "it is still leaving" || len(f.started) != 0 {
		t.Fatalf("a pending exit counted as back: %+v, started %v, log %v", o, f.started, log)
	}
	// confirmed asleep: back already
	s.Store.leftIdle("local", "w1", "w1:p1", true, true)
	_, confirmed, _ := s.Store.IdleAgent("local", "w1:p1")
	o = s.wakeOne(f, "local", "w1", confirmed, noChecks, func(string) {})
	if !o.back || len(f.started) != 0 {
		t.Fatalf("an agent back already: %+v", o)
	}
}

func TestWakePaneWakesTheSleeperAndSettlesItsRecord(t *testing.T) {
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"), shellPane("w1:p2", "w1:t1", "/work/api"))
	s := &Service{Store: Open("")}
	at := time.Now()
	// two idle sleepers: only the one asked for wakes
	if err := s.Store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at); err != nil {
		t.Fatal(err)
	}
	if err := s.Store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p2", "claude", sidB), at); err != nil {
		t.Fatal(err)
	}
	_, a, _ := s.Store.IdleAgent("local", "w1:p1")
	var log []string
	if err := s.wakePane(f, "local", "w1", "api", a, noChecks, func(line string) { log = append(log, line) }); err != nil {
		t.Fatalf("wakePane: %v, log %v", err, log)
	}
	if len(f.started) != 1 || f.started[0] != "w1:p1 claude --resume "+sidA {
		t.Fatalf("started: %v", f.started)
	}
	if s.Store.HoldsPane("local", "w1:p1") {
		t.Fatal("the woken agent stayed on the record")
	}
	if _, b, ok := s.Store.IdleAgent("local", "w1:p2"); !ok || b.Pane != "w1:p2" {
		t.Fatal("the other sleeper woke too")
	}
	if !strings.Contains(strings.Join(log, "\n"), "Claude Code in api is back on its conversation") {
		t.Fatalf("log: %v", log)
	}
	// a shell that refused the start keeps its sleeper and the job says why
	if err := s.Store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at); err != nil {
		t.Fatal(err)
	}
	f2 := newFake(shellPane("w1:p1", "w1:t1", "/work/api"))
	f2.refuse["w1:p1"] = errors.New("no such binary")
	err := s.wakePane(f2, "local", "w1", "api", a, noChecks, func(string) {})
	if err == nil || !strings.Contains(err.Error(), "Claude Code in api is still asleep: it did not start") {
		t.Fatalf("a refused start: %v", err)
	}
	if _, b, ok := s.Store.IdleAgent("local", "w1:p1"); !ok || b.Pane != "w1:p1" {
		t.Fatal("a refused start lost its sleeper")
	}
	// its session file gone: forgotten, said so
	if err := s.Store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at); err != nil {
		t.Fatal(err)
	}
	f3 := newFake(shellPane("w1:p1", "w1:t1", "/work/api"))
	err = s.wakePane(f3, "local", "w1", "api", a, func(Agent) error { return errors.New("its session file is gone — nothing to resume") }, func(string) {})
	if err == nil || !strings.Contains(err.Error(), "Claude Code in api cannot come back: its session file is gone") {
		t.Fatalf("a gone session: %v", err)
	}
	if s.Store.HoldsPane("local", "w1:p1") {
		t.Fatal("a gone session stayed on the record")
	}
}

func TestAWorkspaceWakeWakesIdleAgentsAndKeepsASleeperRecordedMeanwhile(t *testing.T) {
	at := time.Now()
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"))
	s := &Service{Store: Open("")}
	// a workspace's ordinary sleeper and one asleep by itself
	if err := s.Store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p1", "claude", sidA), at); err != nil {
		t.Fatal(err)
	}
	w, _ := s.Store.Of("local", "w1")
	// while p1 starts, another agent of the workspace is put to sleep by itself
	f.onStart = func(paneID string) {
		_ = s.Store.putIdle("local", "w1", "api", "/work/api", idleAgent("w1:p9", "claude", sidC), at.Add(time.Second))
	}
	if err := s.wakeAll(f, "local", "w1", w, noChecks, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if len(f.started) != 1 || f.started[0] != "w1:p1 claude --resume "+sidA {
		t.Fatalf("started: %v", f.started)
	}
	if s.Store.HoldsPane("local", "w1:p1") {
		t.Fatal("the woken idle agent stayed on the record")
	}
	if _, kept, ok := s.Store.IdleAgent("local", "w1:p9"); !ok || kept.Pane != "w1:p9" || !kept.Idle {
		t.Fatalf("a sleeper recorded while the wake ran was overwritten: %v, %+v", ok, kept)
	}
}
