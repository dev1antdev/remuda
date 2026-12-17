// Package progress keeps each agent pane's own progress line, written by the agent through the cockpit's door and read
// by the roster for its workspace's card. One update per pane, one line; it lives only with the terminal it was
// written on and turns outdated when the agent session in that terminal ends.
package progress

import (
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/state"
)

const file = "progress.json"

// MaxText is the most a progress update holds, in characters.
const MaxText = 200

var (
	ErrNoAgent = errors.New("no agent runs in this pane")
	ErrTooLong = fmt.Errorf("a progress update holds %d characters at most", MaxText)
	ErrNotText = errors.New("a progress update holds text only")
)

// Update is one agent's latest progress update as the roster carries it.
type Update struct {
	Pane     string    `json:"pane"`
	Agent    string    `json:"agent"`
	Text     string    `json:"text"`
	At       time.Time `json:"at"`
	Outdated bool      `json:"outdated,omitempty"`
}

// record is an update as the store keeps it: the workspace and the terminal it was written on (the pane's id is given
// out again to later terminals), and the conversation in it when the cockpit knew one.
type record struct {
	Machine   string `json:"machine"`
	Workspace string `json:"workspace"`
	Terminal  int64  `json:"terminal,omitempty"`
	Session   string `json:"session,omitempty"`
	Update
}

// Store holds the updates by machine and pane.
type Store struct {
	mu      sync.Mutex
	dir     string
	records map[string]record
	now     func() time.Time
}

// Open reads the updates kept in dir; a damaged file is logged once and read as none.
func Open(dir string) *Store {
	s := &Store{dir: dir, records: map[string]record{}, now: time.Now}
	var stored []record
	if err := state.LoadJSON(dir, file, &stored); err != nil {
		log.Printf("progress: %s unreadable, starting empty: %v", file, err)
	}
	for _, rec := range stored {
		if rec.Machine != "" && rec.Pane != "" && rec.Workspace != "" && rec.Text != "" {
			s.records[rec.Machine+"|"+rec.Pane] = rec
		}
	}
	return s
}

// Text is an update as it is kept: one line with its ends trimmed and its whitespace folded; refused past MaxText
// characters or holding anything but text. "" is valid and clears.
func Text(text string) (string, error) {
	if !utf8.ValidString(text) {
		return "", ErrNotText
	}
	text = strings.NewReplacer("\r\n", " ", "\r", " ", "\n", " ", "\t", " ").Replace(text)
	for _, r := range text {
		if unicode.IsControl(r) || r == '\u2028' || r == '\u2029' {
			return "", ErrNotText
		}
	}
	text = strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(text) > MaxText {
		return "", ErrTooLong
	}
	return text, nil
}

func sessionOf(pane *coreapi.PaneInfo) string {
	if pane.AgentSession == nil {
		return ""
	}
	return pane.AgentSession.Value
}

func sameTerminal(rec record, pane *coreapi.PaneInfo) bool {
	return pane != nil && pane.PaneID == rec.Pane && pane.WorkspaceID == rec.Workspace && pane.CreatedMs == rec.Terminal
}

func paneOf(snap *coreapi.Snapshot, id string) *coreapi.PaneInfo {
	if snap == nil {
		return nil
	}
	for i := range snap.Panes {
		if snap.Panes[i].PaneID == id {
			return &snap.Panes[i]
		}
	}
	return nil
}

// Publish keeps the pane's agent's progress line, or removes it when the text is empty; it answers the update as kept.
func (s *Store) Publish(machine string, pane *coreapi.PaneInfo, text string) (Update, error) {
	if machine == "" || pane == nil || pane.PaneID == "" {
		return Update{}, errors.New("a progress update needs a machine and a pane")
	}
	if strings.TrimSpace(pane.AgentName()) == "" {
		return Update{}, ErrNoAgent
	}
	kept, err := Text(text)
	if err != nil {
		return Update{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	k := machine + "|" + pane.PaneID
	old, had := s.records[k]
	cleared := Update{Pane: pane.PaneID}
	if kept == "" {
		if !had {
			return cleared, nil
		}
		delete(s.records, k)
		if err := s.saveLocked(); err != nil {
			s.records[k] = old
			return Update{}, err
		}
		return cleared, nil
	}
	session := sessionOf(pane)
	if had && old.Text == kept && !old.Outdated && old.Session == session && old.Terminal == pane.CreatedMs &&
		old.Workspace == pane.WorkspaceID && old.Agent == pane.AgentName() {
		return old.Update, nil
	}
	rec := record{
		Machine: machine, Workspace: pane.WorkspaceID, Terminal: pane.CreatedMs, Session: session,
		Update: Update{Pane: pane.PaneID, Agent: pane.AgentName(), Text: kept, At: s.now().UTC()},
	}
	s.records[k] = rec
	if err := s.saveLocked(); err != nil {
		if had {
			s.records[k] = old
		} else {
			delete(s.records, k)
		}
		return Update{}, err
	}
	return rec.Update, nil
}

// Observe follows a machine's snapshot: an update whose terminal is gone (closed, its address given to another
// terminal, or moved to another workspace) is deleted; one whose agent session in the same terminal ended is marked
// outdated, and an update without a conversation id is outdated at any gap the watcher did not see across.
func (s *Store) Observe(machine string, snap *coreapi.Snapshot, first bool) {
	if s == nil || snap == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	for k, rec := range s.records {
		if rec.Machine != machine {
			continue
		}
		pane := paneOf(snap, rec.Pane)
		if !sameTerminal(rec, pane) {
			delete(s.records, k)
			changed = true
			continue
		}
		agent := pane.AgentName()
		dirty := false
		switch {
		case agent == "" || agent != rec.Agent:
			if !rec.Outdated {
				rec.Outdated, dirty = true, true
			}
		case rec.Session != "" && pane.AgentSession != nil && pane.AgentSession.Value != "" && pane.AgentSession.Value != rec.Session:
			if !rec.Outdated {
				rec.Outdated, dirty = true, true
			}
		case !rec.Outdated && rec.Session == "":
			if first {
				rec.Outdated, dirty = true, true
			} else if pane.AgentSession != nil && pane.AgentSession.Value != "" {
				rec.Session, dirty = pane.AgentSession.Value, true
			}
		}
		if dirty {
			s.records[k] = rec
			changed = true
		}
	}
	if changed {
		if err := s.saveLocked(); err != nil {
			log.Printf("progress: %v", err)
		}
	}
}

// Of is the workspace's updates whose own terminal stands in snap, current first and newest first in each group.
func (s *Store) Of(machine string, snap *coreapi.Snapshot, workspace string) []Update {
	if s == nil || snap == nil || workspace == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []Update
	for _, rec := range s.records {
		if rec.Machine != machine || rec.Workspace != workspace {
			continue
		}
		if !sameTerminal(rec, paneOf(snap, rec.Pane)) {
			continue
		}
		out = append(out, rec.Update)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Outdated != out[j].Outdated {
			return !out[i].Outdated
		}
		if !out[i].At.Equal(out[j].At) {
			return out[i].At.After(out[j].At)
		}
		return out[i].Pane < out[j].Pane
	})
	return out
}

// Forget drops every update of a machine.
func (s *Store) Forget(machine string) {
	if s == nil || machine == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	for k, rec := range s.records {
		if rec.Machine == machine {
			delete(s.records, k)
			changed = true
		}
	}
	if changed {
		if err := s.saveLocked(); err != nil {
			log.Printf("progress: %v", err)
		}
	}
}

func (s *Store) saveLocked() error {
	if s.dir == "" {
		return nil
	}
	list := make([]record, 0, len(s.records))
	for _, rec := range s.records {
		list = append(list, rec)
	}
	sort.Slice(list, func(i, j int) bool {
		return list[i].Machine+"|"+list[i].Pane < list[j].Machine+"|"+list[j].Pane
	})
	return state.SaveJSON(s.dir, file, list)
}
