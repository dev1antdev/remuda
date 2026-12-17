package sleep

import (
	"errors"
	"log"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/restart"
)

// The sweep that puts an idle Claude Code to sleep by itself: a pane that finished, that nobody attends, with
// nothing pending to it and nothing running in its background, leaves on its own /exit once the person chose a
// timeout in Settings › Sleep and resume. Its record is the workspace sleep's own, an agent marked Idle, and only a
// bare shell or the agent seen working settles it.

// IdleEvery is how often the sweep runs; a var so a test need not wait.
var IdleEvery = 2 * time.Minute

// Rest is what the radar says of a pane's agent: its shown state, when it last worked and when it was last looked at.
type Rest struct {
	State    string
	LastWork time.Time
	LookedAt time.Time
}

// Idle is what the sweep reads of the machines and the cockpit, wired in internal/app. Every field is required: a
// nil one makes the sweep do nothing at all.
type Idle struct {
	// Machines are the fleet's machines.
	Machines func() []*machines.Machine
	// Snapshot is the watcher's cached snapshot of a machine, nil when it has none.
	Snapshot func(machineID string) *coreapi.Snapshot
	// Rest is the radar's reading of a pane: working, blocked, done or idle, its last work and its last look.
	Rest func(machineID string, p *coreapi.PaneInfo) Rest
	// Viewers is how many of the person's viewers have the terminal open through this remuda now.
	Viewers func(machineID, terminalID string) int
	// Limited says whether a plan limit stopped the pane's agent or the person booked it to continue.
	Limited func(machineID, paneID string) bool
	// Scheduled says whether an enabled prompt schedule delivers to the folder, or a schedule's last run follows the
	// pane.
	Scheduled func(machineID, dir, paneID string) bool
	// Background says what the agent runs off its own loop (background tasks not reported back, subagents not done)
	// in a few words — "" for none — and an error when the look could not be sure.
	Background func(machineID, paneID string) (string, error)
	// Draft says whether the agent's input box on its screen holds something typed; an error is a box not read.
	Draft func(machineID, paneID string) (bool, error)
}

// idleWired says every Idle field is set.
func (s *Service) idleWired() bool {
	i := s.Idle
	return i.Machines != nil && i.Snapshot != nil && i.Rest != nil && i.Viewers != nil && i.Limited != nil &&
		i.Scheduled != nil && i.Background != nil && i.Draft != nil
}

// IdleLoop runs SweepIdle every ticker until done closes.
func (s *Service) IdleLoop(every time.Duration, done <-chan struct{}) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-done:
			return
		case <-t.C:
			s.SweepIdle(time.Now())
		}
	}
}

// SweepIdle is one tick: with a timeout chosen, it puts every eligible Claude Code agent of every connected machine
// to sleep, one by one. It does nothing while the wiring is incomplete (said once), while a sweep runs, or with the
// timeout off.
func (s *Service) SweepIdle(now time.Time) {
	if !s.idleWired() {
		s.mu.Lock()
		warned := s.idleWarned
		s.idleWarned = true
		s.mu.Unlock()
		if !warned {
			log.Print("the idle sleep does nothing: its wiring is incomplete")
		}
		return
	}
	if s.Store.Settings().IdleMinutes <= 0 {
		return
	}
	s.mu.Lock()
	if s.sweeping {
		s.mu.Unlock()
		return
	}
	s.sweeping = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.sweeping = false
		s.mu.Unlock()
	}()
	after := time.Duration(s.Store.Settings().IdleMinutes) * time.Minute
	s.mu.Lock()
	if s.viewed == nil {
		s.viewed = map[string]time.Time{}
	}
	s.mu.Unlock()
	for _, mc := range s.Idle.Machines() {
		if state, _ := mc.State(); state != machines.StateConnected {
			continue
		}
		client, _, err := mc.Ready()
		if err != nil {
			continue
		}
		snap := s.Idle.Snapshot(mc.ID())
		if snap == nil {
			continue
		}
		canResume := func(a Agent) error { return restart.CanResume(mc, a.Kind, a.Session, a.Dir) }
		if s.sweepIdle(client, mc.ID(), snap, after, now, canResume) > 0 {
			s.refresh(mc)
		}
	}
}

// sweepIdle walks the snapshot's panes and puts each eligible Claude Code agent to sleep in turn; it answers how
// many it went through (a machine's watcher is refreshed once when it did any).
func (s *Service) sweepIdle(client restart.Leaver, machineID string, snap *coreapi.Snapshot, after time.Duration, now time.Time, canResume func(Agent) error) int {
	tabs := map[string]coreapi.TabInfo{}
	for _, tab := range snap.Tabs {
		tabs[tab.TabID] = tab
	}
	labels := map[string]string{}
	dirs := map[string]string{}
	for i := range snap.Workspaces {
		w := &snap.Workspaces[i]
		labels[w.WorkspaceID] = w.Label
		dirs[w.WorkspaceID] = snap.WorkspaceDir(w)
	}
	done := 0
	for i := range snap.Panes {
		p := &snap.Panes[i]
		if p.Agent != "claude" || !restart.Knows(p.Agent) || restart.SessionOf(p) == "" {
			continue
		}
		if s.Store.Holds(machineID, p.WorkspaceID, p.PaneID) || s.isDoing(machineID, p.WorkspaceID) {
			continue
		}
		rest := s.Idle.Rest(machineID, p)
		if rest.State != coreapi.StatusDone && rest.State != coreapi.StatusIdle {
			continue
		}
		if rest.LastWork.IsZero() || now.Sub(rest.LastWork) < after {
			continue
		}
		if last := s.lastLook(machineID, p.PaneID, rest.LookedAt); !last.IsZero() && now.Sub(last) < after {
			continue
		}
		if s.Idle.Viewers(machineID, p.TerminalID) > 0 {
			s.markViewed(machineID, p.PaneID, now)
			continue
		}
		if s.Idle.Limited(machineID, p.PaneID) {
			continue
		}
		dir := dirs[p.WorkspaceID]
		if s.Idle.Scheduled(machineID, dir, p.PaneID) {
			continue
		}
		if words, err := s.Idle.Background(machineID, p.PaneID); err != nil || words != "" {
			continue
		}
		if draft, err := s.Idle.Draft(machineID, p.PaneID); err != nil || draft {
			continue
		}
		a := planAgent(tabs, p, dir)
		ans := ""
		if s.Answered != nil {
			ans = s.Answered(machineID, p.PaneID, restart.SessionOf(p))
		}
		a.Launch = restart.LaunchOf(p, ans)
		a.Unseen = rest.State == coreapi.StatusDone
		if err := canResume(a); err != nil {
			continue
		}
		recheck := func() string {
			if s.Idle.Viewers(machineID, p.TerminalID) > 0 {
				s.markViewed(machineID, p.PaneID, time.Now())
				return "a viewer has it open"
			}
			draft, err := s.Idle.Draft(machineID, p.PaneID)
			if err != nil {
				return "its input box could not be read: " + err.Error()
			}
			if draft {
				return "something is typed in its input box"
			}
			return ""
		}
		s.sleepIdle(client, machineID, p.WorkspaceID, labels[p.WorkspaceID], dir, a, recheck, now, after)
		done++
	}
	return done
}

// sleepIdle puts one eligible agent to sleep: the claim, the leave under its pane's hold, and one log line.
func (s *Service) sleepIdle(client restart.Leaver, machineID, workspaceID, name, dir string, a Agent, recheck func() string, now time.Time, after time.Duration) {
	if err := s.claim(machineID, workspaceID, "sleep"); err != nil {
		return
	}
	defer s.release(machineID, workspaceID)
	why, typed, left := s.leaveIdle(client, machineID, workspaceID, name, dir, a, recheck, now)
	outcome := "asleep"
	switch {
	case !typed:
		outcome = why
	case !left:
		outcome = "pending"
		if why != "" {
			outcome = "pending: " + why
		}
	}
	log.Printf("idle sleep on %s: %s in %s (%s) after %s: %s", machineID, restart.Title(a.Kind), name, a.Pane, after, outcome)
}

// leaveIdle asks one agent to leave under its pane's hold: the fresh look, the rechecks, the record and the one
// exit. why is "" once it left, else why it still runs; typed says the exit may have reached the agent; left says a
// bare shell (or the pane gone) stands where it was.
func (s *Service) leaveIdle(client restart.Leaver, machineID, workspaceID, name, dir string, a Agent, recheck func() string, now time.Time) (why string, typed, left bool) {
	if s.Lock != nil {
		l := s.Lock(machineID, a.Pane)
		l.Lock()
		defer l.Unlock()
	}
	if err := restart.Reread(client); err != nil {
		return "its session could not be read: " + err.Error(), false, false
	}
	p, found, err := restart.Look(client, a.Pane)
	switch {
	case err != nil:
		return "the core did not answer: " + err.Error(), false, false
	case !found:
		return "the pane is gone", false, false
	case p.Agent == "":
		return "it has left already", false, false
	case p.Agent != a.Kind || restart.SessionOf(&p) != a.Session:
		return "it runs another conversation now", false, false
	case busy(p.AgentStatus):
		if p.AgentStatus == coreapi.StatusBlocked {
			return "it is asking something", false, false
		}
		return "it is working", false, false
	}
	if why := recheck(); why != "" {
		return why, false, false
	}
	if err := s.Store.putIdle(machineID, workspaceID, name, dir, a, now); err != nil {
		return "its sleep could not be kept: " + err.Error(), false, false
	}
	recorded := false
	record := func(text string) {
		recorded = true
		if s.Typed != nil {
			s.Typed(machineID, a.Pane, text, false)
		}
	}
	state, err := restart.LeaveOnce(client, a.Pane, a.Kind, record)
	if err != nil {
		typed = !isUntyped(err)
		if typed && !recorded {
			record(restart.Exit(a.Kind))
		}
		s.Store.leftIdle(machineID, workspaceID, a.Pane, typed, false)
		return err.Error(), typed, false
	}
	switch state {
	case restart.LeftShell:
		s.Store.leftIdle(machineID, workspaceID, a.Pane, true, true)
		return "", true, true
	case restart.LeftGone:
		s.Store.leftIdle(machineID, workspaceID, a.Pane, true, true)
		return "", true, true
	case restart.LeftOther:
		return "something else runs in the pane now", true, false
	case restart.LeftUnseen:
		return "the core did not show the pane after the exit", true, false
	}
	return restart.Title(a.Kind) + " did not leave", true, false
}

// untypedRefusals are the codes of the refusals an exit comes back with before anything was typed (the source:
// core.Adapter.AgentExit — its look's own codes, and inputRefusal's mappings agent_not_ready for the core's
// unavailable and status_mismatch, agent_blocked for blocked, pane_not_found for finished; sendAs's invalid_request
// for a core that holds no prompt for the status it saw). not_submitted is not one: it was pasted.
var untypedRefusals = []string{"agent_left", "agent_not_found", "agent_not_ready", "agent_blocked", "agent_working", "pane_not_found", "invalid_request"}

// isUntyped says whether an exit's error is a refusal that typed nothing.
func isUntyped(err error) bool {
	var refused *coreapi.Error
	if !errors.As(err, &refused) {
		return false
	}
	for _, code := range untypedRefusals {
		if refused.Code == code {
			return true
		}
	}
	return false
}

func (s *Service) isDoing(machineID, workspaceID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.doing[machineID+"|"+workspaceID] != ""
}

// lastLook is the later of the radar's last look at the pane and the last moment a viewer kept it awake.
func (s *Service) lastLook(machineID, paneID string, radar time.Time) time.Time {
	s.mu.Lock()
	viewed := s.viewed[machineID+"|"+paneID]
	s.mu.Unlock()
	if viewed.After(radar) {
		return viewed
	}
	return radar
}

func (s *Service) markViewed(machineID, paneID string, at time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.viewed == nil {
		s.viewed = map[string]time.Time{}
	}
	s.viewed[machineID+"|"+paneID] = at
}
