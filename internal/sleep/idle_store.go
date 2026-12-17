package sleep

import (
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
)

// The agents put to sleep by themselves, one at a time, in the workspace sleep's own record: an agent marked Idle is
// one whose workspace stayed awake; its Exit stays "pending" until a bare shell confirms the exit.

// putIdle records one agent put to sleep by itself (its Exit is set "pending"), creating the workspace's record when
// there is none; the record is on disk before the exit is asked for.
func (s *Store) putIdle(machineID, workspaceID, name, dir string, a Agent, at time.Time) error {
	a.Idle, a.At, a.Exit = true, at, "pending"
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.asleep[machineID] == nil {
		s.asleep[machineID] = map[string]Workspace{}
	}
	w, ok := s.asleep[machineID][workspaceID]
	if !ok {
		w = Workspace{Name: name, Dir: dir, At: at, Core: s.Core != nil && s.Core()}
	}
	replaced := false
	for i := range w.Agents {
		if w.Agents[i].Pane == a.Pane {
			w.Agents[i], replaced = a, true
			break
		}
	}
	if !replaced {
		w.Agents = append(w.Agents, a)
	}
	s.asleep[machineID][workspaceID] = w
	return s.saveLocked()
}

// leftIdle settles what became of the exit asked for: not typed at all (the agent was never asked, or refused before
// any text went) takes it off the record; typed and a bare shell back confirms it; typed with anything else known
// leaves the Exit pending for the watched snapshots to settle.
func (s *Store) leftIdle(machineID, workspaceID, paneID string, typed, left bool) {
	if typed && !left {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	w, ok := s.asleep[machineID][workspaceID]
	if !ok {
		return
	}
	var kept []Agent
	changed := false
	for _, a := range w.Agents {
		if a.Pane != paneID {
			kept = append(kept, a)
			continue
		}
		if !typed {
			changed = true
			continue
		}
		if a.Exit != "" {
			a.Exit, changed = "", true
		}
		kept = append(kept, a)
	}
	if !changed {
		return
	}
	if len(kept) == 0 {
		s.dropLocked(machineID, workspaceID)
	} else {
		w.Agents = kept
		s.asleep[machineID][workspaceID] = w
	}
	_ = s.saveLocked()
}

// IdleAgent is the agent put to sleep by itself in this pane, and its workspace's id.
func (s *Store) IdleAgent(machineID, paneID string) (workspaceID string, a Agent, ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for wsID, w := range s.asleep[machineID] {
		for _, a := range w.Agents {
			if a.Pane == paneID && a.Idle {
				return wsID, a, true
			}
		}
	}
	return "", Agent{}, false
}

// PaneStatus is the roster's word on a bare shell an idle agent left: nil when the record names no idle agent there.
func (s *Store) PaneStatus(machineID, workspaceID, paneID string) *PaneStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, a := range s.asleep[machineID][workspaceID].Agents {
		if a.Pane == paneID && a.Idle {
			return &PaneStatus{Agent: a.Kind, Title: a.Title, At: a.At, Unseen: a.Unseen}
		}
	}
	return nil
}

// HoldsPane says whether a sleep of any workspace of the machine holds this pane (Holds without the workspace).
func (s *Store) HoldsPane(machineID, paneID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, w := range s.asleep[machineID] {
		for _, a := range w.Agents {
			if a.Pane == paneID {
				return true
			}
		}
	}
	return false
}

// settle records what a wake of one agent did with it: kept nil takes it off the record (it is back, or can never
// come back); kept replaces the agent as it now stands (still asleep, its pane perhaps another).
func (s *Store) settle(machineID, workspaceID, paneID string, kept *Agent) {
	s.mu.Lock()
	defer s.mu.Unlock()
	w, ok := s.asleep[machineID][workspaceID]
	if !ok {
		return
	}
	var out []Agent
	replaced := false
	for _, a := range w.Agents {
		if a.Pane != paneID {
			out = append(out, a)
			continue
		}
		if kept != nil {
			out, replaced = append(out, *kept), true
		}
	}
	if !replaced && kept == nil && len(out) == len(w.Agents) {
		return
	}
	if len(out) == 0 {
		s.dropLocked(machineID, workspaceID)
	} else {
		w.Agents = out
		s.asleep[machineID][workspaceID] = w
	}
	_ = s.saveLocked()
}

// settleIdleLocked settles the agents put to sleep by themselves from a watched snapshot: a pending exit is
// confirmed asleep by a bare shell, and taken back off the record when the agent is seen working; a confirmed sleeper
// is dropped when the pane runs an agent again; an agent whose pane is gone is dropped either way. An agent at rest
// in a pending pane settles nothing.
func (s *Store) settleIdleLocked(e events.Snapshot) bool {
	panes := map[string]*coreapi.PaneInfo{}
	for i := range e.Snap.Panes {
		p := &e.Snap.Panes[i]
		panes[p.PaneID] = p
	}
	changed := false
	for workspaceID, w := range s.asleep[e.Machine] {
		if e.Snap.Workspace(workspaceID) == nil {
			continue // a herdr record kept for Resume after restart; it names no idle agent
		}
		dirty := false
		var kept []Agent
		for _, a := range w.Agents {
			if !a.Idle {
				kept = append(kept, a)
				continue
			}
			p, found := panes[a.Pane]
			switch {
			case !found:
				dirty = true
			case p.Agent == "":
				if a.Exit != "" {
					a.Exit, dirty = "", true
				}
				kept = append(kept, a)
			case a.Exit == "pending":
				if p.AgentStatus == coreapi.StatusWorking {
					dirty = true // the exit was not taken: it works there
				} else {
					kept = append(kept, a)
				}
			default:
				dirty = true // a confirmed sleeper with an agent running in its pane again
			}
		}
		if !dirty {
			continue
		}
		changed = true
		if len(kept) == 0 {
			s.dropLocked(e.Machine, workspaceID)
		} else {
			w.Agents = kept
			s.asleep[e.Machine][workspaceID] = w
		}
	}
	return changed
}
