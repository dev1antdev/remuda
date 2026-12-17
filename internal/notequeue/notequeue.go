// Package notequeue keeps the notes a person queues for a pane's agent, one queue for every device of the person:
// stored per machine, folder and pane in notequeue.json in the state dir. Every change carries the revision or the
// note text the device saw; a send is reserved on disk before the agent gets the text, and a note whose delivery may
// have gone is never sendable from the queue again.
package notequeue

import (
	"errors"
	"fmt"
	"log"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/state"
)

const file = "notequeue.json"

// MaxNotes is how many notes a pane's queue holds.
const MaxNotes = 50

// MaxText is how many bytes one note may hold, after trimming, in UTF-8.
const MaxText = 64 << 10

// MaxGone is how many sent or dropped ids a queue keeps as tombstones, newest last.
const MaxGone = 200

const (
	Sending   = "sending"   // reserved by a send under way
	Uncertain = "uncertain" // a send's delivery may have gone: never sent or edited from the queue again
)

// Note is one queued note; State is Sending while a send is under way, Uncertain once a delivery may have gone.
type Note struct {
	ID    string    `json:"id"`
	Text  string    `json:"text"`
	At    time.Time `json:"at"`              // when it was added; kept on edit
	State string    `json:"state,omitempty"` // "", Sending or Uncertain
}

// Key is a pane's queue: the machine's id, the pane's folder (cleaned by the store) and the pane id.
type Key struct{ Machine, Dir, Pane string }

// Queue is what a device reads: the notes in order and the revision they are at.
type Queue struct {
	Version string `json:"version"` // the queue's revision as a decimal string; "0" for a queue never written
	Notes   []Note `json:"notes"`   // never nil in JSON
}

var (
	ErrNoPane    = errors.New("a queued note needs a machine and a pane")
	ErrBadID     = errors.New("a queued note needs an id of letters, digits, - and _")
	ErrEmpty     = errors.New("a queued note needs some text")
	ErrTooLong   = fmt.Errorf("a queued note holds %d KB at most", MaxText>>10)
	ErrStale     = errors.New("the queue changed on another device: look at it again")
	ErrEdited    = errors.New("that note was changed on another device")
	ErrSending   = errors.New("that note is being sent from another device")
	ErrUncertain = errors.New("that note may already have reached the agent: check the chat, then drop it or put it back in the box")
	ErrFull      = fmt.Errorf("a pane's queue holds %d notes at most: send or drop some first", MaxNotes)
)

var idPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// Store holds the queues by machine, folder and pane.
type Store struct {
	OnChange func(machine, pane string) // called after the lock is released, on every change; nil for none

	mu     sync.Mutex
	dir    string
	seq    int64
	queues map[string]*queue
	now    func() time.Time
}

type queue struct {
	key   Key
	rev   int64
	notes []Note
	gone  []string // tombstones: ids sent or dropped, newest last
	moved []string // receipts: ids ever added as moved from a device's local queue
}

type diskEntry struct {
	Machine string   `json:"machine"`
	Dir     string   `json:"dir"`
	Pane    string   `json:"pane"`
	Rev     int64    `json:"rev"`
	Notes   []Note   `json:"notes"`
	Gone    []string `json:"gone,omitempty"`
	Moved   []string `json:"moved,omitempty"`
}

type diskFile struct {
	Seq    int64       `json:"seq"`
	Queues []diskEntry `json:"queues"`
}

// Open reads the queues kept in dir; a damaged file is logged once and read as none. A note the file holds as
// sending (remuda stopped while its send was out) is read as uncertain. The revision counter starts at the stored
// one or the clock, whichever is later, so revisions never repeat.
func Open(dir string) *Store {
	s := &Store{dir: dir, queues: map[string]*queue{}, now: time.Now}
	var stored diskFile
	if err := state.LoadJSON(dir, file, &stored); err != nil {
		log.Printf("notequeue: %s unreadable, starting empty: %v", file, err)
	}
	s.seq = max(stored.Seq, s.now().UnixMilli())
	for _, e := range stored.Queues {
		if strings.TrimSpace(e.Machine) == "" || strings.TrimSpace(e.Pane) == "" {
			continue
		}
		k := cleanKey(Key{Machine: e.Machine, Dir: e.Dir, Pane: e.Pane})
		q := &queue{key: k, rev: e.Rev, gone: slices.Clone(e.Gone), moved: slices.Clone(e.Moved)}
		for _, n := range e.Notes {
			if n.ID == "" || n.Text == "" {
				continue
			}
			switch n.State {
			case Sending:
				n.State = Uncertain
			case Uncertain:
			default:
				n.State = ""
			}
			q.notes = append(q.notes, n)
		}
		if len(q.notes) == 0 && len(q.gone) == 0 && len(q.moved) == 0 {
			continue
		}
		s.queues[keyString(k)] = q
	}
	return s
}

// cleanKey trims the machine and pane and cleans the folder in its own spelling; a blank machine or pane is ErrNoPane.
func cleanKey(k Key) Key {
	k.Machine = strings.TrimSpace(k.Machine)
	k.Pane = strings.TrimSpace(k.Pane)
	k.Dir = strings.TrimSpace(k.Dir)
	if k.Dir != "" {
		k.Dir = rpath.For(k.Dir).Clean(k.Dir)
	}
	return k
}

func keyString(k Key) string { return k.Machine + "|" + k.Dir + "|" + k.Pane }

func (k Key) valid() bool { return k.Machine != "" && k.Pane != "" }

func emptyQueue() Queue { return Queue{Version: "0", Notes: []Note{}} }

func snapshot(q *queue) Queue {
	if q == nil || len(q.notes) == 0 {
		if q == nil {
			return emptyQueue()
		}
		return Queue{Version: strconv.FormatInt(q.rev, 10), Notes: []Note{}}
	}
	return Queue{Version: strconv.FormatInt(q.rev, 10), Notes: slices.Clone(q.notes)}
}

// Get is the pane's queue: its notes in order and the revision they are at; an unknown pane is an empty queue.
func (s *Store) Get(k Key) Queue {
	k = cleanKey(k)
	if !k.valid() {
		return emptyQueue()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return snapshot(s.queues[keyString(k)])
}

func (s *Store) notify(k Key) {
	if s.OnChange != nil {
		s.OnChange(k.Machine, k.Pane)
	}
}

// Add puts notes at the end of the queue, in order: trimmed, now dated, not yet sent. An id already queued, sent,
// dropped or moved before is skipped, so the same add twice adds nothing the second time; nothing new is no error
// and no change. With moved, the added ids are kept as receipts for good. Past MaxNotes it is ErrFull.
func (s *Store) Add(k Key, notes []Note, moved bool) (Queue, error) {
	k = cleanKey(k)
	if !k.valid() {
		return emptyQueue(), ErrNoPane
	}
	s.mu.Lock()
	q, changed, err := s.addLocked(k, notes, moved)
	s.mu.Unlock()
	if changed {
		s.notify(k)
	}
	return q, err
}

func (s *Store) addLocked(k Key, notes []Note, moved bool) (Queue, bool, error) {
	key := keyString(k)
	q := s.queues[key]
	cur := func() Queue { return snapshot(q) }
	trimmed := make([]Note, 0, len(notes))
	for _, n := range notes {
		if !idPattern.MatchString(n.ID) {
			return cur(), false, ErrBadID
		}
		text := strings.TrimSpace(n.Text)
		if text == "" {
			return cur(), false, ErrEmpty
		}
		if len(text) > MaxText {
			return cur(), false, ErrTooLong
		}
		trimmed = append(trimmed, Note{ID: n.ID, Text: text})
	}
	seen := map[string]bool{}
	if q != nil {
		for _, n := range q.notes {
			seen[n.ID] = true
		}
		for _, id := range q.gone {
			seen[id] = true
		}
		for _, id := range q.moved {
			seen[id] = true
		}
	}
	fresh := make([]Note, 0, len(trimmed))
	at := s.now().UTC()
	for _, n := range trimmed {
		if seen[n.ID] {
			continue
		}
		seen[n.ID] = true
		n.At = at
		fresh = append(fresh, n)
	}
	if len(fresh) == 0 {
		return cur(), false, nil
	}
	existing := 0
	if q != nil {
		existing = len(q.notes)
	}
	if existing+len(fresh) > MaxNotes {
		return cur(), false, ErrFull
	}
	created := q == nil
	if created {
		q = &queue{key: k}
		s.queues[key] = q
	}
	oldNotes, oldMoved, oldRev, oldSeq := slices.Clone(q.notes), slices.Clone(q.moved), q.rev, s.seq
	q.notes = append(q.notes, fresh...)
	if moved {
		for _, n := range fresh {
			q.moved = append(q.moved, n.ID)
		}
	}
	s.seq++
	q.rev = s.seq
	if err := s.saveLocked(); err != nil {
		q.notes, q.moved, q.rev, s.seq = oldNotes, oldMoved, oldRev, oldSeq
		if created {
			delete(s.queues, key)
			q = nil
		}
		return cur(), false, err
	}
	return snapshot(q), true, nil
}

// Edit changes a note's text in place, keeping its id, position and time, if base is still its text; another
// device's edit since is ErrEdited. A note being sent is ErrSending, an uncertain one ErrUncertain.
func (s *Store) Edit(k Key, id, base, text string) (Queue, error) {
	k = cleanKey(k)
	if !k.valid() {
		return emptyQueue(), ErrNoPane
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return s.Get(k), ErrEmpty
	}
	if len(text) > MaxText {
		return s.Get(k), ErrTooLong
	}
	s.mu.Lock()
	q, changed, err := s.editLocked(k, id, base, text)
	s.mu.Unlock()
	if changed {
		s.notify(k)
	}
	return q, err
}

func (s *Store) editLocked(k Key, id, base, text string) (Queue, bool, error) {
	q := s.queues[keyString(k)]
	cur := func() Queue { return snapshot(q) }
	if q == nil {
		return cur(), false, ErrStale
	}
	at := slices.IndexFunc(q.notes, func(n Note) bool { return n.ID == id })
	if at < 0 {
		return cur(), false, ErrStale
	}
	if q.notes[at].Text != strings.TrimSpace(base) {
		return cur(), false, ErrEdited
	}
	switch q.notes[at].State {
	case Sending:
		return cur(), false, ErrSending
	case Uncertain:
		return cur(), false, ErrUncertain
	}
	if q.notes[at].Text == text {
		return cur(), false, nil
	}
	oldText, oldRev, oldSeq := q.notes[at].Text, q.rev, s.seq
	q.notes[at].Text = text
	s.seq++
	q.rev = s.seq
	if err := s.saveLocked(); err != nil {
		q.notes[at].Text, q.rev, s.seq = oldText, oldRev, oldSeq
		return cur(), false, err
	}
	return snapshot(q), true, nil
}

// Order puts the notes in the order ids names, when version is still the queue's revision; anything else is
// ErrStale. A note's state is not changed.
func (s *Store) Order(k Key, version string, ids []string) (Queue, error) {
	k = cleanKey(k)
	if !k.valid() {
		return emptyQueue(), ErrNoPane
	}
	s.mu.Lock()
	q, changed, err := s.orderLocked(k, version, ids)
	s.mu.Unlock()
	if changed {
		s.notify(k)
	}
	return q, err
}

func (s *Store) orderLocked(k Key, version string, ids []string) (Queue, bool, error) {
	q := s.queues[keyString(k)]
	cur := func() Queue { return snapshot(q) }
	if q == nil || version != strconv.FormatInt(q.rev, 10) || len(ids) != len(q.notes) {
		return cur(), false, ErrStale
	}
	byID := make(map[string]Note, len(q.notes))
	for _, n := range q.notes {
		byID[n.ID] = n
	}
	ordered := make([]Note, 0, len(ids))
	used := make(map[string]bool, len(ids))
	for _, id := range ids {
		n, ok := byID[id]
		if !ok || used[id] {
			return cur(), false, ErrStale
		}
		used[id] = true
		ordered = append(ordered, n)
	}
	oldNotes, oldRev, oldSeq := q.notes, q.rev, s.seq
	q.notes = ordered
	s.seq++
	q.rev = s.seq
	if err := s.saveLocked(); err != nil {
		q.notes, q.rev, s.seq = oldNotes, oldRev, oldSeq
		return cur(), false, err
	}
	return snapshot(q), true, nil
}

// Drop removes a note if base is still its text; its id stays as a tombstone so a replay cannot add it again. A note
// being sent is ErrSending.
func (s *Store) Drop(k Key, id, base string) (Queue, error) {
	k = cleanKey(k)
	if !k.valid() {
		return emptyQueue(), ErrNoPane
	}
	s.mu.Lock()
	q, changed, err := s.dropLocked(k, id, base)
	s.mu.Unlock()
	if changed {
		s.notify(k)
	}
	return q, err
}

func (s *Store) dropLocked(k Key, id, base string) (Queue, bool, error) {
	q := s.queues[keyString(k)]
	cur := func() Queue { return snapshot(q) }
	if q == nil {
		return cur(), false, ErrStale
	}
	at := slices.IndexFunc(q.notes, func(n Note) bool { return n.ID == id })
	if at < 0 {
		return cur(), false, ErrStale
	}
	if q.notes[at].Text != strings.TrimSpace(base) {
		return cur(), false, ErrEdited
	}
	if q.notes[at].State == Sending {
		return cur(), false, ErrSending
	}
	oldNotes, oldGone, oldRev, oldSeq := q.notes, q.gone, q.rev, s.seq
	q.notes = slices.Delete(slices.Clone(q.notes), at, at+1)
	q.gone = cappedGone(append(slices.Clone(q.gone), id))
	s.seq++
	q.rev = s.seq
	if err := s.saveLocked(); err != nil {
		q.notes, q.gone, q.rev, s.seq = oldNotes, oldGone, oldRev, oldSeq
		return cur(), false, err
	}
	return snapshot(q), true, nil
}

func cappedGone(gone []string) []string {
	if len(gone) > MaxGone {
		return slices.Clone(gone[len(gone)-MaxGone:])
	}
	return gone
}

// Send delivers the notes ids names, in queue order, as one message through deliver, when version is still the
// queue's revision and none of them is sending or uncertain. The notes are marked sending and saved before deliver
// runs; then, by the outcome: nil removes them (and tombstones them), an error untouched accepts clears the mark, and
// any other error marks them uncertain. deliver runs once, never under the store lock.
func (s *Store) Send(k Key, version string, ids []string, deliver func(text string) error, untouched func(error) bool) (string, Queue, error) {
	k = cleanKey(k)
	if !k.valid() {
		return "", emptyQueue(), ErrNoPane
	}
	s.mu.Lock()
	q := s.queues[keyString(k)]
	cur := func() Queue { return snapshot(q) }
	if q == nil || version != strconv.FormatInt(q.rev, 10) || len(ids) == 0 {
		q := cur()
		s.mu.Unlock()
		return "", q, ErrStale
	}
	named := map[string]bool{}
	for _, id := range ids {
		if named[id] {
			q := cur()
			s.mu.Unlock()
			return "", q, ErrStale
		}
		named[id] = true
	}
	for id := range named {
		if !slices.ContainsFunc(q.notes, func(n Note) bool { return n.ID == id }) {
			q := cur()
			s.mu.Unlock()
			return "", q, ErrStale
		}
	}
	for _, n := range q.notes {
		if named[n.ID] && n.State == Sending {
			q := cur()
			s.mu.Unlock()
			return "", q, ErrSending
		}
	}
	for _, n := range q.notes {
		if named[n.ID] && n.State == Uncertain {
			q := cur()
			s.mu.Unlock()
			return "", q, ErrUncertain
		}
	}
	sending := make([]Note, 0, len(ids))
	for _, n := range q.notes {
		if named[n.ID] {
			sending = append(sending, n)
		}
	}
	text := Numbered(sending)
	oldNotes := slices.Clone(q.notes)
	for i := range q.notes {
		if named[q.notes[i].ID] {
			q.notes[i].State = Sending
		}
	}
	if err := s.saveLocked(); err != nil {
		q.notes = oldNotes
		q := cur()
		s.mu.Unlock()
		return "", q, err
	}
	s.mu.Unlock()
	s.notify(k)

	derr := deliver(text)

	s.mu.Lock()
	// the notes are still there: sending keeps them from being edited or dropped meanwhile
	applyOutcome := func(notes []Note) []Note {
		out := slices.Clone(notes)
		for i := range out {
			if !named[out[i].ID] {
				continue
			}
			switch {
			case derr == nil:
				// removed below
			case untouched != nil && untouched(derr):
				out[i].State = ""
			default:
				out[i].State = Uncertain
			}
		}
		return out
	}
	after := applyOutcome(q.notes)
	if derr == nil {
		kept := make([]Note, 0, len(after))
		for _, n := range after {
			if !named[n.ID] {
				kept = append(kept, n)
			}
		}
		q.notes = kept
		q.gone = cappedGone(append(slices.Clone(q.gone), ids...))
		s.seq++
		q.rev = s.seq
	} else {
		q.notes = after
	}
	if err := s.saveLocked(); err != nil {
		log.Printf("notequeue: %s could not record the outcome of a send: %v", file, err)
	}
	out := snapshot(q)
	s.mu.Unlock()
	s.notify(k)
	return text, out, derr
}

// Numbered is the message a list of notes makes: one note as it is, several numbered, a note's later lines indented
// under its mark.
func Numbered(notes []Note) string {
	if len(notes) == 0 {
		return ""
	}
	if len(notes) == 1 {
		return notes[0].Text
	}
	parts := make([]string, 0, len(notes))
	for i, n := range notes {
		mark := strconv.Itoa(i+1) + ". "
		lines := strings.Split(n.Text, "\n")
		out := make([]string, 0, len(lines))
		out = append(out, mark+lines[0])
		for _, line := range lines[1:] {
			if line == "" {
				out = append(out, "")
			} else {
				out = append(out, strings.Repeat(" ", len(mark))+line)
			}
		}
		parts = append(parts, strings.Join(out, "\n"))
	}
	return strings.Join(parts, "\n")
}

func (s *Store) saveLocked() error {
	if s.dir == "" {
		return nil
	}
	out := diskFile{Seq: s.seq, Queues: make([]diskEntry, 0, len(s.queues))}
	keys := make([]string, 0, len(s.queues))
	for key := range s.queues {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		q := s.queues[key]
		if len(q.notes) == 0 && len(q.gone) == 0 && len(q.moved) == 0 {
			continue
		}
		out.Queues = append(out.Queues, diskEntry{
			Machine: q.key.Machine,
			Dir:     q.key.Dir,
			Pane:    q.key.Pane,
			Rev:     q.rev,
			Notes:   q.notes,
			Gone:    q.gone,
			Moved:   q.moved,
		})
	}
	return state.SaveJSON(s.dir, file, out)
}
