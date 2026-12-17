// Package feed keeps what happened across the agents while nobody was looking: every alert the pushes carry — a
// finish, a question, a watchdog note, a schedule that failed, a task that moved — as one list in the state dir,
// newest first, three hundred at most beside a hundred requests, so the page can tell the day's story and the bell can
// say there is news.
package feed

import (
	"log"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/state"
)

const (
	file = "feed.json"
	// lastFile is the largest number ever given to an entry, so a cleared one is never handed out again.
	lastFile = "feed-last.json"
	// Max is how many entries are kept: a few days of a busy fleet.
	Max = 300
	// MaxRequests is how many requests are kept beside the history, so a flood of other entries never pushes a
	// question out.
	MaxRequests = 100
	// Asking and Unseen are the pending hints of a request: its pane asks now, or its machine cannot be seen to say.
	Asking = "asking"
	Unseen = "unseen"
)

// Entry is one thing that happened, as the push for it would have said.
type Entry struct {
	ID      int64     `json:"id"`
	At      time.Time `json:"at"`
	Kind    string    `json:"kind"` // input | done | stuck | waiting | loop | schedule | task | test | budget | review | sent
	Machine string    `json:"machine"`
	Pane    string    `json:"pane,omitempty"`
	Title   string    `json:"title"`
	Body    string    `json:"body,omitempty"`
	Quiet   bool      `json:"quiet,omitempty"`   // no news: what a device sent through remuda; the bell's dot skips it
	Worked  int64     `json:"worked,omitempty"`  // a finish: the turn's seconds, for a page's own "long turns only"
	Own     *bool     `json:"own,omitempty"`     // of a workspace remuda keeps for itself, as known when written (nil: not known): true is never a viewer's
	Unread  bool      `json:"unread,omitempty"`  // not read yet on any device; absent = read
	Pending string    `json:"pending,omitempty"` // not stored: set on the copies List hands out
}

// Ref names one entry as a page saw it: its number and its moment, so a number given again never reaches another entry.
type Ref struct {
	ID int64     `json:"id"`
	At time.Time `json:"at"`
}

// Standing is what the cockpit's last snapshot shows of a request's pane, for the page's hint alone (PendingOf).
type Standing struct {
	InFleet bool // its machine is still one of the fleet
	Seen    bool // that machine is connected and the watcher holds its snapshot
	Open    bool // the pane is in that snapshot
	Asking  bool // the snapshot's own status of its agent is blocked
	Unknown bool // an agent is there and the snapshot carries no status for it
}

// Service is the list, loaded once and saved on every change.
type Service struct {
	Own       func(machineID, paneID string) *bool    // whether a pane is of a workspace remuda keeps for itself; set before the first Add
	Standing  func(machineID, paneID string) Standing // what the last snapshot shows of a request's pane, for the page's hint; set before the first List, nil: no hint
	StillAsks func(machineID, paneID string) bool     // whether a request's pane may still wait on the person, asked of its core this moment: true when it asks or when that cannot be told; set before the first Clear, nil: every request is kept

	dir  string
	mu   sync.Mutex
	all  []Entry // newest first
	last int64   // the largest number ever given to an entry
	rev  int64   // moves with every change of the list, so a page knows to read it again
}

func New(dir string) *Service {
	s := &Service{dir: dir, rev: time.Now().UnixMilli()}
	if err := state.LoadJSON(dir, file, &s.all); err != nil {
		log.Printf("%s is unreadable (%v): the activity starts empty", file, err)
		s.all = nil
	}
	var last int64
	if err := state.LoadJSON(dir, lastFile, &last); err != nil {
		log.Printf("%s is unreadable (%v): numbers are taken from the activity", lastFile, err)
	}
	s.last = last
	if len(s.all) > 0 {
		s.last = max(s.last, s.all[0].ID)
	}
	return s
}

// Add puts an entry first, stamped now and numbered after the largest ever given, and keeps the list at its bounds:
// Max entries of other kinds and MaxRequests requests, newest first.
func (s *Service) Add(e Entry) Entry {
	if e.Own == nil && e.Pane != "" && s.Own != nil {
		e.Own = s.Own(e.Machine, e.Pane)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	e.At = time.Now()
	s.last++
	e.ID = s.last
	e.Unread = !e.Quiet
	e.Pending = ""
	s.all = trim(append([]Entry{e}, s.all...))
	s.rev++
	if err := state.SaveJSON(s.dir, file, s.all); err != nil {
		log.Printf("saving %s: %v", file, err)
	}
	return e
}

// trim keeps the newest entries up to Max and, beside them, the newest requests up to MaxRequests, newest first.
func trim(all []Entry) []Entry {
	kept := make([]Entry, 0, min(len(all), Max+MaxRequests))
	requests, others := 0, 0
	for _, e := range all {
		if IsRequest(e) {
			if requests < MaxRequests {
				kept = append(kept, e)
				requests++
			}
			continue
		}
		if others < Max {
			kept = append(kept, e)
			others++
		}
	}
	return kept
}

// IsRequest says whether an entry asks the person for something: a question or the watchdog's "still waiting", of a pane.
func IsRequest(e Entry) bool {
	return (e.Kind == "input" || e.Kind == "waiting") && e.Pane != ""
}

// PendingOf is the page's hint for a request: "", Asking or Unseen, from the last snapshot; it never decides a deletion.
func PendingOf(e Entry, now Standing) string {
	if !IsRequest(e) || !now.InFleet {
		return ""
	}
	if !now.Seen {
		return Unseen
	}
	if !now.Open {
		return ""
	}
	if now.Asking {
		return Asking
	}
	if now.Unknown {
		return Unseen
	}
	return ""
}

// StillAsksOf reads the core's direct answer for a request's pane: false only when the pane is gone (pane_not_found),
// its agent left (now.Left) or holds a definite status that asks nothing (working, idle, done); true for blocked, an
// unknown or missing status of an agent still there, and any other error.
func StillAsksOf(now coreapi.AgentNow, err error) bool {
	if err != nil {
		return !coreapi.IsCode(err, "pane_not_found")
	}
	if now.Left {
		return false
	}
	switch now.Status {
	case coreapi.StatusWorking, coreapi.StatusIdle, coreapi.StatusDone:
		return false
	default:
		return true
	}
}

// List is the newest entries, at most limit, never nil. A request carries Pending — Asking or Unseen — from the last
// snapshot, for the page's hint; it never decides a deletion.
func (s *Service) List(limit int) []Entry {
	s.mu.Lock()
	if limit <= 0 || limit > len(s.all) {
		limit = len(s.all)
	}
	out := append(make([]Entry, 0, limit), s.all[:limit]...)
	s.mu.Unlock()
	if s.Standing != nil {
		for i := range out {
			if IsRequest(out[i]) {
				out[i].Pending = PendingOf(out[i], s.Standing(out[i].Machine, out[i].Pane))
			}
		}
	}
	return out
}

// LastID is the newest news entry's number, 0 when there is none: the roster carries it so a page knows there is
// news; a quiet entry is skipped, since the person's own sending is nothing to be told about.
func (s *Service) LastID() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.all {
		if !e.Quiet {
			return e.ID
		}
	}
	return 0
}

// Unread is how many entries are not read yet.
func (s *Service) Unread() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, e := range s.all {
		if e.Unread {
			n++
		}
	}
	return n
}

// Rev moves with every change of the list — an entry added, marked or cleared — so a page knows to read it again.
func (s *Service) Rev() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.rev
}

// Mark sets the entries named read (read=true) or unread, and says how many changed; nothing is written when none did.
func (s *Service) Mark(refs []Ref, read bool) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := make([]Entry, len(s.all))
	copy(next, s.all)
	want := !read
	changed := 0
	for i := range next {
		if next[i].Unread == want || !namesEntry(refs, next[i]) {
			continue
		}
		next[i].Unread = want
		changed++
	}
	if changed == 0 {
		return 0, nil
	}
	if err := state.SaveJSON(s.dir, file, next); err != nil {
		return 0, err
	}
	s.all = next
	s.rev++
	return changed, nil
}

// Clear deletes the entries named that are read and, for a request, whose pane its core says waits on nothing now
// (StillAsks), and says how many went.
func (s *Service) Clear(refs []Ref) (int, error) {
	// Phase one: the candidates, under the lock. The hook asks the core, so it is never called holding it.
	type paneKey struct{ machine, pane string }
	s.mu.Lock()
	asking := map[paneKey]bool{}
	var pairs []paneKey
	seen := map[paneKey]bool{}
	for _, e := range s.all {
		if e.Unread || !namesEntry(refs, e) || !IsRequest(e) {
			continue
		}
		k := paneKey{e.Machine, e.Pane}
		if !seen[k] {
			seen[k] = true
			pairs = append(pairs, k)
		}
	}
	s.mu.Unlock()

	// Phase two: ask the core once per pane, side by side; no hook at all keeps every request.
	if s.StillAsks != nil && len(pairs) > 0 {
		answers := make([]bool, len(pairs))
		var wg sync.WaitGroup
		for i, k := range pairs {
			wg.Go(func() { answers[i] = s.StillAsks(k.machine, k.pane) })
		}
		wg.Wait()
		for i, k := range pairs {
			asking[k] = answers[i]
		}
	}

	// Phase three: delete under the lock those still present, still named and still read; a request is kept when
	// its pane may still wait. Write the largest number first: a crash between the two writes then loses nothing.
	s.mu.Lock()
	defer s.mu.Unlock()
	next := make([]Entry, 0, len(s.all))
	removed := 0
	for _, e := range s.all {
		if !e.Unread && namesEntry(refs, e) {
			still := true
			if IsRequest(e) {
				if s.StillAsks == nil {
					still = true
				} else if answer, asked := asking[paneKey{e.Machine, e.Pane}]; asked {
					still = answer
				}
			} else {
				still = false
			}
			if !still {
				removed++
				continue
			}
		}
		next = append(next, e)
	}
	if removed == 0 {
		return 0, nil
	}
	if err := state.SaveJSON(s.dir, lastFile, s.last); err != nil {
		return 0, err
	}
	if err := state.SaveJSON(s.dir, file, next); err != nil {
		return 0, err
	}
	s.all = next
	s.rev++
	return removed, nil
}

// namesEntry says whether any ref names the entry: its number and its moment both.
func namesEntry(refs []Ref, e Entry) bool {
	for _, r := range refs {
		if r.ID == e.ID && r.At.Equal(e.At) {
			return true
		}
	}
	return false
}
