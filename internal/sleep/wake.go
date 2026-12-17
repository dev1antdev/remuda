package sleep

import (
	"errors"
	"fmt"
	"strings"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// Wake starts every agent a sleep stopped in the workspace again on its session, in a job: each in its own shell
// when that stands free in the same folder, a new tab of the workspace for a pane gone, never in a shell that runs
// something. What does not start stays asleep for the next wake, and the job says why.
func (s *Service) Wake(mc *machines.Machine, workspaceID string) (Started, error) {
	if err := s.claim(mc.ID(), workspaceID, "wake"); err != nil {
		return Started{}, err
	}
	claimed := true
	defer func() {
		if claimed {
			s.release(mc.ID(), workspaceID)
		}
	}()
	// the record is read after the claim: an agent put to sleep meanwhile is in it too
	w, ok := s.Store.Of(mc.ID(), workspaceID)
	if !ok {
		return Started{}, ErrNotAsleep
	}
	if !w.Core && s.Store.Core != nil && s.Store.Core() {
		return Started{}, ErrSleptInHerdr
	}
	client, _, err := mc.Ready()
	if err != nil {
		return Started{}, err
	}
	var lines []string
	for _, a := range w.Agents {
		lines = append(lines, fmt.Sprintf("%s in %s   (%s)", restart.Title(a.Kind), a.Pane, restart.ResumeLine(a.Kind, a.Session, a.Launch)))
		if sw := restart.Switched(a.Launch); sw != "" {
			lines = append(lines, "  "+sw)
		}
		if nc := restart.NotCarried(a.Kind, a.Launch); nc != "" {
			lines = append(lines, "  ! "+nc)
		}
	}
	command := "# on " + mc.Label() + ", through remuda-core: each agent started again on its session, in its own shell or a new tab\n" + strings.Join(lines, "\n")
	checks := func(a Agent) error { return restart.CanResume(mc, a.Kind, a.Session, a.Dir) }
	claimed = false // the job releases it
	job := s.Jobs.Run(mc, "Wake "+w.Name, command, func(say func(string)) error {
		defer s.release(mc.ID(), workspaceID)
		defer s.refresh(mc)
		return s.wakeAll(client, mc.ID(), workspaceID, w, checks, say)
	})
	return Started{Job: job.ID, Agents: len(w.Agents)}, nil
}

// WakePane starts one agent an idle sleep put to sleep again on its session, a job the page follows: the same shell
// when it stands free, a new tab of its workspace for a pane gone, never in a shell that runs something. What does
// not come back stays asleep for the next press, and the job says why.
func (s *Service) WakePane(mc *machines.Machine, paneID string) (Started, error) {
	client, _, err := mc.Ready()
	if err != nil {
		return Started{}, err
	}
	workspaceID, _, ok := s.Store.IdleAgent(mc.ID(), paneID)
	if !ok {
		return Started{}, ErrNotAsleep
	}
	if err := s.claim(mc.ID(), workspaceID, "wake"); err != nil {
		return Started{}, err
	}
	claimed := true
	defer func() {
		if claimed {
			s.release(mc.ID(), workspaceID)
		}
	}()
	var a Agent
	workspaceID, a, ok = s.Store.IdleAgent(mc.ID(), paneID)
	if !ok {
		return Started{}, ErrNotAsleep
	}
	w, _ := s.Store.Of(mc.ID(), workspaceID)
	title := restart.Title(a.Kind)
	lines := []string{fmt.Sprintf("%s in %s   (%s)", title, a.Pane, restart.ResumeLine(a.Kind, a.Session, a.Launch))}
	if sw := restart.Switched(a.Launch); sw != "" {
		lines = append(lines, "  "+sw)
	}
	if nc := restart.NotCarried(a.Kind, a.Launch); nc != "" {
		lines = append(lines, "  ! "+nc)
	}
	command := "# on " + mc.Label() + ", through remuda-core: " + title + " started again on its session, in its own shell or a new tab\n" +
		strings.Join(lines, "\n")
	checks := func(a Agent) error { return restart.CanResume(mc, a.Kind, a.Session, a.Dir) }
	claimed = false // the job releases it
	job := s.Jobs.Run(mc, "Wake "+title+" in "+w.Name, command, func(say func(string)) error {
		defer s.release(mc.ID(), workspaceID)
		defer s.refresh(mc)
		return s.wakePane(client, mc.ID(), workspaceID, w.Name, a, checks, say)
	})
	return Started{Job: job.ID, Agents: 1}, nil
}

// wakePane wakes one agent and settles the record: back or forgotten takes it off, kept replaces it. The job says
// why it stayed asleep or could not come back.
func (s *Service) wakePane(client Client, machineID, workspaceID, name string, a Agent, checks func(Agent) error, say func(string)) error {
	o := s.wakeOne(client, machineID, workspaceID, a, checks, say)
	s.Store.settle(machineID, workspaceID, a.Pane, o.kept)
	title := restart.Title(a.Kind)
	switch {
	case o.back:
		if o.warn != "" && s.Note != nil {
			s.Note(machineID, fmt.Sprintf("%s woke · %s without all of its options", name, title), fmt.Sprintf("%s in %s: %s", title, a.Pane, o.warn))
		}
		say(fmt.Sprintf("%s in %s is back on its conversation", title, name))
		return nil
	case o.kept != nil:
		return fmt.Errorf("%s in %s is still asleep: %s", title, name, o.why)
	default:
		return fmt.Errorf("%s in %s cannot come back: %s", title, name, o.why)
	}
}

// outcome is what a wake did with one agent: back, still asleep (with the agent as it stands now: a new tab's pane),
// or forgotten, since it can never come back.
type outcome struct {
	back bool
	kept *Agent
	why  string
	warn string // what a started and confirmed wake left out, for the activity row
}

// wakeAll wakes the agents one after another and settles each on the record: back or gone takes it off, kept
// replaces it. An agent recorded meanwhile is left as the record has it.
func (s *Service) wakeAll(client Client, machineID, workspaceID string, w Workspace, checks func(Agent) error, say func(string)) error {
	var still, gone []string
	var warned []string
	back := 0
	for _, a := range w.Agents {
		o := s.wakeOne(client, machineID, workspaceID, a, checks, say)
		switch {
		case o.back:
			s.Store.settle(machineID, workspaceID, a.Pane, nil)
			back++
			if o.warn != "" {
				warned = append(warned, fmt.Sprintf("%s in %s: %s", restart.Title(a.Kind), a.Pane, o.warn))
			}
		case o.kept != nil:
			s.Store.settle(machineID, workspaceID, a.Pane, o.kept)
			still = append(still, fmt.Sprintf("%s in %s (%s)", restart.Title(a.Kind), a.Pane, o.why))
		default:
			s.Store.settle(machineID, workspaceID, a.Pane, nil)
			gone = append(gone, fmt.Sprintf("%s in %s (%s)", restart.Title(a.Kind), a.Pane, o.why))
		}
	}
	if len(warned) > 0 && s.Note != nil {
		s.Note(machineID, fmt.Sprintf("%s woke · %d agent(s) without all of their options", w.Name, len(warned)), strings.Join(warned, "\n"))
	}
	if len(gone) > 0 {
		say("forgotten, since they cannot come back: " + strings.Join(gone, ", "))
	}
	if len(still) > 0 {
		return fmt.Errorf("%s is still partly asleep · not restarted (busy or gone): %s", w.Name, strings.Join(still, ", "))
	}
	if back == 0 {
		return fmt.Errorf("%s woke with nothing to resume: %s", w.Name, strings.Join(gone, ", "))
	}
	say(fmt.Sprintf("%s is awake: %s resumed", w.Name, agentsWord(back)))
	return nil
}

// wakeOne brings one agent back under its pane's lock: a fresh look at the pane, then its shell or a new tab.
func (s *Service) wakeOne(client Client, machineID, workspaceID string, a Agent, checks func(Agent) error, say func(string)) outcome {
	if s.Lock != nil {
		l := s.Lock(machineID, a.Pane)
		l.Lock()
		defer l.Unlock()
	}
	title := restart.Title(a.Kind)
	keep := func(why string, as Agent) outcome {
		say(fmt.Sprintf("  ✗ %s — still asleep", why))
		return outcome{kept: &as, why: why}
	}
	snap, err := client.SessionSnapshot()
	if err != nil {
		say(fmt.Sprintf("· %s (%s): herdr did not answer", title, a.Pane))
		return keep("herdr did not answer: "+err.Error(), a)
	}
	p, found := restart.Lookup(snap, a.Pane)
	switch {
	case found && p.Agent == a.Kind && restart.SessionOf(&p) == a.Session:
		if a.Exit == "pending" {
			say(fmt.Sprintf("· %s (%s): it is still leaving", title, a.Pane))
			return keep("it is still leaving", a)
		}
		say(fmt.Sprintf("· %s (%s): back already", title, a.Pane))
		return outcome{back: true}
	case found && p.Agent != "":
		say(fmt.Sprintf("· %s (%s): %s runs there now", title, a.Pane, restart.Title(p.Agent)))
		return keep(restart.Title(p.Agent)+" runs in its pane now", a)
	case found && p.Dir() != a.Dir:
		say(fmt.Sprintf("· %s (%s): its shell is in %s now, not %s", title, a.Pane, p.Dir(), a.Dir))
		return keep("its shell is in another folder now", a)
	}
	// another pane may hold the conversation already — a resume in a new tab, or a sleep whose wake raced this one:
	// starting it here too would have two agents writing the same session file
	if other := restart.PaneOnSession(snap, a.Session); other != nil && other.PaneID != a.Pane {
		say(fmt.Sprintf("· %s (%s): its conversation runs in %s already", title, a.Pane, other.PaneID))
		return outcome{back: true}
	}
	if err := checks(a); errors.Is(err, restart.ErrUnasked) {
		say(fmt.Sprintf("· %s (%s): %v", title, a.Pane, err))
		return keep(err.Error(), a)
	} else if err != nil {
		say(fmt.Sprintf("· %s (%s): %v", title, a.Pane, err))
		return outcome{why: err.Error()}
	}
	if !found {
		return s.wakeInTab(client, snap, workspaceID, a, say, keep)
	}
	if free, err := client.PaneAtPrompt(a.Pane); err != nil || !free {
		say(fmt.Sprintf("· %s (%s): something runs in its shell", title, a.Pane))
		if err != nil {
			return keep("the core could not say its shell is free: "+err.Error(), a)
		}
		return keep("something runs in its shell", a)
	}
	return start(client, a, say, keep)
}

// wakeInTab starts an agent whose pane is gone in a new tab of its workspace, on its folder, else wherever a workspace
// stands on that folder or a new one; the tab's shell is the agent's from then on, so a start that fails there is
// tried in that same shell next time.
func (s *Service) wakeInTab(client Client, snap *coreapi.Snapshot, workspaceID string, a Agent, say func(string), keep func(string, Agent) outcome) outcome {
	title := restart.Title(a.Kind)
	if ws := snap.Workspace(workspaceID); ws != nil && snap.WorkspaceDir(ws) == a.Dir {
		res, err := client.TabCreate(workspaceID, a.TabName)
		if err != nil {
			say(fmt.Sprintf("· %s (%s): its pane is gone, and no tab could be made: %v", title, a.Pane, err))
			return keep("its pane is gone and no tab could be made: "+err.Error(), a)
		}
		say(fmt.Sprintf("· %s (%s): its pane is gone — a new tab, %s", title, a.Pane, res.RootPane.PaneID))
		a.Pane, a.Tab = res.RootPane.PaneID, res.Tab.TabID
		return start(client, a, say, keep)
	}
	say(fmt.Sprintf("· %s (%s): its pane is gone — %s", title, a.Pane, restart.ResumeLine(a.Kind, a.Session, a.Launch)))
	if sw := restart.Switched(a.Launch); sw != "" {
		say("  " + sw)
	}
	if nc := restart.NotCarried(a.Kind, a.Launch); nc != "" {
		say("  ! " + nc)
	}
	place, err := sessions.StartIn(client, snap, a.Dir, "", a.TabName, a.Kind, a.Launch.Start(a.Session))
	if place.Pane != "" {
		a.Pane, a.Tab = place.Pane, place.Tab
	}
	if err != nil {
		say(fmt.Sprintf("· %s: its pane is gone, and it did not start in %s: %v", title, a.Dir, err))
		if place.Pane != "" {
			return keep("it did not start in its new tab: "+err.Error(), a)
		}
		return keep("its pane is gone and no place could be made for it: "+err.Error(), a)
	}
	if err := restart.Confirm(client, place.Pane, a.Kind, a.Session); err != nil {
		say(fmt.Sprintf("  ✗ %s: %v", title, err))
		return keep("it left right after it started: "+err.Error(), a)
	}
	say(fmt.Sprintf("· %s: its pane is gone — back in %s, session %s resumed", title, place.Pane, short(a.Session)))
	return outcome{back: true, warn: restart.NotCarried(a.Kind, a.Launch)}
}

// start is the agent on its session in the pane's shell.
func start(client Client, a Agent, say func(string), keep func(string, Agent) outcome) outcome {
	say(fmt.Sprintf("· %s (%s): %s", restart.Title(a.Kind), a.Pane, restart.ResumeLine(a.Kind, a.Session, a.Launch)))
	if sw := restart.Switched(a.Launch); sw != "" {
		say("  " + sw)
	}
	if nc := restart.NotCarried(a.Kind, a.Launch); nc != "" {
		say("  ! " + nc)
	}
	if err := sessions.StartAgentWith(client, a.Pane, a.Kind, a.Launch.Start(a.Session)); err != nil {
		return keep("it did not start: "+err.Error(), a)
	}
	if err := restart.Confirm(client, a.Pane, a.Kind, a.Session); err != nil {
		return keep("it left right after it started: "+err.Error(), a)
	}
	say(fmt.Sprintf("  ✓ back, session %s resumed", short(a.Session)))
	return outcome{back: true, warn: restart.NotCarried(a.Kind, a.Launch)}
}
