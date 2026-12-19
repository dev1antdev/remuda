// Package sleep puts a workspace to sleep and wakes it, after Orca's hibernate mod: every agent of the workspace
// with a session is recorded in <state>/asleep.json and asked to leave the way a restart leaves one, its shell, pane
// and tab left standing; waking starts each again on its session in its own shell, a new tab for a pane gone, and
// never in a shell that runs something. An idle Claude Code may also leave by itself after the person's timeout
// (idle.go), its agent marked idle in the same record. The person's two switches — wake a workspace when it is
// opened, resume the chats a reboot stopped by themselves — and that timeout are kept beside it.
package sleep

import (
	"cmp"
	"fmt"
	"log"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/state"
)

const (
	asleepFile   = "asleep.json"
	settingsFile = "sleep-settings.json"
)

// Agent is one agent a sleep stopped: enough to bring it back on its session, where it stood.
type Agent struct {
	Pane    string `json:"pane"`
	Tab     string `json:"tab"`
	TabName string `json:"tab_name,omitempty"` // the tab's own name, when the person gave it one
	Kind    string `json:"kind"`
	Session string `json:"session"`
	Dir     string `json:"dir"`
	Title   string `json:"title,omitempty"`
	// Idle marks an agent put to sleep by itself, its workspace awake; Unseen, its finish was not looked at when it
	// went; At, when it went; Exit is "pending" while an exit it left by may still be on its way, "" once a bare shell
	// confirmed it.
	Idle   bool      `json:"idle,omitempty"`
	Unseen bool      `json:"unseen,omitempty"`
	At     time.Time `json:"at,omitzero"`
	Exit   string    `json:"exit,omitempty"`
	// Launch is the model and safe arguments the agent ran with, for its resume; nil when not recorded.
	Launch *sessions.Launch `json:"launch,omitempty"`
}

// Workspace is a workspace asleep: its name and folder when it went to sleep, when, and the agents it stopped.
type Workspace struct {
	Name   string    `json:"name"`
	Dir    string    `json:"dir"`
	At     time.Time `json:"at"`
	Agents []Agent   `json:"agents"`
	// Core marks a workspace put to sleep on remuda-core; one without it, on a fleet moved to the core, slept in herdr
	Core bool `json:"core,omitempty"`
}

// Status is what the roster says of a workspace asleep: since when, and how many agents wait to be woken.
type Status struct {
	At     time.Time `json:"at"`
	Agents int       `json:"agents"`
}

// PaneStatus is what the roster says of a bare shell an idle agent left: who slept there, its title, since when, and
// whether its finish was never looked at.
type PaneStatus struct {
	Agent  string    `json:"agent"`
	Title  string    `json:"title,omitempty"`
	At     time.Time `json:"at"`
	Unseen bool      `json:"unseen,omitempty"`
}

// Settings are the person's two switches — wake a sleeping workspace when it is opened on the page, and resume the
// chats a reboot stopped without asking — and the timeout after which an idle Claude Code is put to sleep by itself
// (minutes; 0, the default, is off).
type Settings struct {
	WakeOnOpen          bool `json:"wake_on_open"`
	ResumeAutomatically bool `json:"resume_automatically"`
	IdleMinutes         int  `json:"idle_minutes"`
}

// IdleChoices are the timeouts the idle sleep offers, in minutes; 0 is off.
var IdleChoices = []int{0, 15, 30, 60, 120}

// Check refuses an idle timeout that is not one of IdleChoices.
func (s Settings) Check() error {
	for _, n := range IdleChoices {
		if s.IdleMinutes == n {
			return nil
		}
	}
	return fmt.Errorf("idle_minutes must be 0, 15, 30, 60 or 120")
}

// Store keeps the workspaces asleep, by machine and workspace id, and the settings.
type Store struct {
	dir string
	// Core says the fleet is reached through remuda-core: a workspace asleep in herdr is then kept for Resume after
	// restart to carry its agents on (SleptInHerdr, Woke), whatever the core's snapshot shows.
	Core func() bool

	mu       sync.Mutex
	asleep   map[string]map[string]Workspace
	settings Settings
}

// Open reads what dir keeps; "" keeps it in memory alone. A damaged file is said once and read as nothing.
func Open(dir string) *Store {
	s := &Store{dir: dir, asleep: map[string]map[string]Workspace{}}
	if dir == "" {
		return s
	}
	if err := state.LoadJSON(dir, asleepFile, &s.asleep); err != nil {
		log.Printf("%s: %v — starting with no workspace asleep", asleepFile, err)
		s.asleep = map[string]map[string]Workspace{}
	}
	if s.asleep == nil {
		s.asleep = map[string]map[string]Workspace{}
	}
	if err := state.LoadJSON(dir, settingsFile, &s.settings); err != nil {
		log.Printf("%s: %v — the switches start off", settingsFile, err)
		s.settings = Settings{}
	}
	return s
}

// Of is the record of a workspace asleep.
func (s *Store) Of(machineID, workspaceID string) (Workspace, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	w, ok := s.asleep[machineID][workspaceID]
	return w, ok
}

// Status is the roster's word on a workspace: nil while it is awake; an agent put to sleep by itself leaves its
// workspace awake.
func (s *Store) Status(machineID, workspaceID string) *Status {
	w, ok := s.Of(machineID, workspaceID)
	if !ok {
		return nil
	}
	n := 0
	for _, a := range w.Agents {
		if !a.Idle {
			n++
		}
	}
	if n == 0 {
		return nil
	}
	return &Status{At: w.At, Agents: n}
}

// Holds says whether the pane is one a sleep stopped and a wake has not brought back yet.
func (s *Store) Holds(machineID, workspaceID, paneID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, a := range s.asleep[machineID][workspaceID].Agents {
		if a.Pane == paneID {
			return true
		}
	}
	return false
}

// put records a workspace asleep; the agents a record of it held already stay, the newer word for a pane winning.
// An agent that went to sleep by itself becomes an ordinary sleeper of the workspace sleep.
func (s *Store) put(machineID, workspaceID string, w Workspace) error {
	w.Core = s.Core != nil && s.Core()
	s.mu.Lock()
	defer s.mu.Unlock()
	if old, ok := s.asleep[machineID][workspaceID]; ok {
		if hadSleeper(old.Agents) {
			w.At = old.At
		}
		old.Agents = sleepers(old.Agents)
		w.Agents = merged(old.Agents, w.Agents)
	}
	if s.asleep[machineID] == nil {
		s.asleep[machineID] = map[string]Workspace{}
	}
	s.asleep[machineID][workspaceID] = w
	return s.saveLocked()
}

// hadSleeper says whether the record holds an agent a workspace sleep stopped (not one asleep by itself): its start
// is then kept when another sleep of the workspace comes.
func hadSleeper(agents []Agent) bool {
	for _, a := range agents {
		if !a.Idle {
			return true
		}
	}
	return false
}

// sleepers are the record's agents as a workspace sleep's own: idle and unseen cleared, an exit still pending kept.
func sleepers(agents []Agent) []Agent {
	out := make([]Agent, len(agents))
	for i, a := range agents {
		a.Idle, a.Unseen = false, false
		out[i] = a
	}
	return out
}

// merged is the agents of both lists, one per pane, the later list's word for a pane kept.
func merged(old, now []Agent) []Agent {
	out := append([]Agent(nil), now...)
	have := map[string]bool{}
	for _, a := range now {
		have[a.Pane] = true
	}
	for _, a := range old {
		if !have[a.Pane] {
			out = append(out, a)
		}
	}
	return out
}

// awake takes these panes off the workspace's record, the others staying asleep; none left wakes it.
func (s *Store) awake(machineID, workspaceID string, panes map[string]bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.awakeLocked(machineID, workspaceID, panes)
}

func (s *Store) awakeLocked(machineID, workspaceID string, panes map[string]bool) {
	w, ok := s.asleep[machineID][workspaceID]
	if !ok {
		return
	}
	var kept []Agent
	for _, a := range w.Agents {
		if !panes[a.Pane] {
			kept = append(kept, a)
		}
	}
	if len(kept) == 0 {
		s.dropLocked(machineID, workspaceID)
	} else {
		w.Agents = kept
		s.asleep[machineID][workspaceID] = w
	}
	_ = s.saveLocked()
}

func (s *Store) dropLocked(machineID, workspaceID string) {
	delete(s.asleep[machineID], workspaceID)
	if len(s.asleep[machineID]) == 0 {
		delete(s.asleep, machineID)
	}
}

// Observe forgets a workspace asleep that a watched snapshot no longer shows: it was closed. A machine's first
// snapshot after it was away decides nothing, since herdr may still be restoring what it had. On a fleet moved to
// remuda-core a workspace that slept in herdr is no snapshot's to forget: its agents wait in Resume after restart.
// It settles the agents put to sleep by themselves (settleIdleLocked).
func (s *Store) Observe(e events.Snapshot) bool {
	if e.Snap == nil || e.First {
		return false
	}
	onCore := s.Core != nil && s.Core()
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	for workspaceID, w := range s.asleep[e.Machine] {
		if e.Snap.Workspace(workspaceID) == nil && (w.Core || !onCore) {
			s.dropLocked(e.Machine, workspaceID)
			changed = true
		}
	}
	if s.settleIdleLocked(e) {
		changed = true
	}
	if changed {
		_ = s.saveLocked()
	}
	return changed
}

// SleptInHerdr is, by pane, the agents of the machine's workspaces put to sleep in herdr — the records without the
// core mark — for Resume after restart to carry on once the fleet is on remuda-core (restart.Memory.Sleepers).
func (s *Store) SleptInHerdr(machineID string) map[string]restart.Chat {
	s.mu.Lock()
	defer s.mu.Unlock()
	chats := map[string]restart.Chat{}
	for _, w := range s.asleep[machineID] {
		if w.Core {
			continue
		}
		for _, a := range w.Agents {
			chats[a.Pane] = restart.Chat{Kind: a.Kind, Session: a.Session, Dir: a.Dir, Title: cmp.Or(w.Name, a.Title), Launch: a.Launch}
		}
	}
	return chats
}

// Woke takes a pane off the machine's records once its agent is back, or can never come back; its workspace wakes with
// its last agent (restart.Memory.Woken).
func (s *Store) Woke(machineID, paneID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for workspaceID, w := range s.asleep[machineID] {
		for _, a := range w.Agents {
			if a.Pane == paneID {
				s.awakeLocked(machineID, workspaceID, map[string]bool{paneID: true})
				return
			}
		}
	}
}

// Forget drops a machine's workspaces asleep (it left the registry).
func (s *Store) Forget(machineID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.asleep[machineID]; ok {
		delete(s.asleep, machineID)
		_ = s.saveLocked()
	}
}

func (s *Store) saveLocked() error {
	if s.dir == "" {
		return nil
	}
	if err := state.SaveJSON(s.dir, asleepFile, s.asleep); err != nil {
		log.Printf("%s: %v", asleepFile, err)
		return fmt.Errorf("the workspace's sleep could not be kept: %w", err)
	}
	return nil
}

// Settings are the two switches as they stand.
func (s *Store) Settings() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.settings
}

// SetSettings keeps both switches.
func (s *Store) SetSettings(settings Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dir != "" {
		if err := state.SaveJSON(s.dir, settingsFile, settings); err != nil {
			return err
		}
	}
	s.settings = settings
	return nil
}
