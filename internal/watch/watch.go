// Package watch reads every machine's session snapshot, browser or not,
// and turns what it sees into events. It is the only poller: handlers read
// its cache and never ask herdr inline. herdr's own event stream (stream.go)
// asks for a snapshot the moment something moves, and the poll goes on
// behind it, slower while the stream stands, as the safety net.
package watch

import (
	"errors"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
)

const discoverEvery = 5 * time.Second

// The poll's pace: without herdr's event stream as before, slower behind it; vars so tests can shrink them.
var (
	localEvery           = 2 * time.Second
	remoteEvery          = 4 * time.Second
	localStreamingEvery  = 15 * time.Second
	remoteStreamingEvery = 20 * time.Second
)

type paneState struct {
	status string
	since  time.Time
}

type machineState struct {
	snap    *coreapi.Snapshot
	at      time.Time
	err     error
	fails   int
	panes   map[string]paneState
	started bool
	pollMu  sync.Mutex // one poll of this machine at a time: a snapshot never lands after a newer one

	kick      chan struct{} // an event of the stream: a snapshot now
	nudge     chan struct{} // an event that may wait a few seconds (a pane's title moved)
	changed   chan struct{} // the subscriptions the stream should hold moved
	streaming atomic.Bool   // herdr's event stream stands for the machine
	memory    atomic.Bool   // the client answers the snapshot from memory: an event waits for no gap
	polled    time.Time     // when the last poll of the loop began
	wanted    *streamSet    // the subscriptions the stream should hold for the latest snapshot
	accepted  *streamSet    // the subscriptions the last stream that stood took: what a standing watch is

	pending  *streamSet  // the set the churn's rest has not promoted yet: a pane that comes and goes is no swap
	gen      uint64      // which rest is the one that fired
	settling *time.Timer // the burst's rest booked for the pending set
	refused  string      // the person's watches herdr refused, by their fingerprint: left out until they change

	noStreamUntil time.Time // herdr refused the stream itself (one too old for it): the next try waits till then
	said          string    // the refusal the log told last, so a herdr refusing every few minutes is told once
}

type Watcher struct {
	machines *machines.Manager
	bus      *events.Bus

	// Outputs names the watches the core keeps on a machine's panes' output, for its latest snapshot, told the watches
	// the stream subscribes to now so a standing watch is never taken for a pane that just appeared; nil for none.
	Outputs func(machine string, snap *coreapi.Snapshot, standing []Output) []Output
	// Refused hears herdr refusing the person's own watches on a machine (nil once it takes them again).
	Refused func(machine string, err error)

	mu       sync.Mutex
	states   map[string]*machineState
	matchers sync.Map // an output watch's value → its matcher, compiled once
}

func New(m *machines.Manager, bus *events.Bus) *Watcher {
	return &Watcher{machines: m, bus: bus, states: map[string]*machineState{}}
}

// Start polls forever; new machines are picked up on each discovery round.
func (w *Watcher) Start() {
	go func() {
		for {
			for _, mc := range w.machines.List() {
				w.mu.Lock()
				st := w.stateFor(mc.ID())
				started := st.started
				st.started = true
				w.mu.Unlock()
				if !started {
					go w.loop(mc)
				}
			}
			time.Sleep(discoverEvery)
		}
	}()
}

// stateFor must be called with w.mu held.
func (w *Watcher) stateFor(id string) *machineState {
	st := w.states[id]
	if st == nil {
		st = &machineState{panes: map[string]paneState{}, kick: make(chan struct{}, 1), nudge: make(chan struct{}, 1), changed: make(chan struct{}, 1)}
		w.states[id] = st
	}
	return st
}

func (w *Watcher) loop(mc *machines.Machine) {
	w.run(mc, nil)
	// a removed machine: forget its state so re-adding the host starts clean
	w.mu.Lock()
	delete(w.states, mc.ID())
	w.mu.Unlock()
	events.Publish(w.bus, events.MachineRemoved{Machine: mc.ID()})
}

// run polls the machine, its event stream beside it, until it is removed or done closes.
func (w *Watcher) run(mc *machines.Machine, done <-chan struct{}) {
	w.mu.Lock()
	st := w.stateFor(mc.ID())
	w.mu.Unlock()
	stop := make(chan struct{})
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		w.stream(mc, st, stop)
	}()
	for !mc.Removed() && !closed(done) {
		st.polled = time.Now()
		w.poll(mc)
		w.wait(st, mc.Local(), done)
	}
	close(stop)
	<-ended
}

func closed(done <-chan struct{}) bool {
	select {
	case <-done:
		return true
	default:
		return false
	}
}

// poll fetches one snapshot and applies it; transport failures reach the machine through its API.
func (w *Watcher) poll(mc *machines.Machine) (*coreapi.Snapshot, error) {
	w.mu.Lock()
	st := w.stateFor(mc.ID())
	w.mu.Unlock()
	st.pollMu.Lock() // the loop and Refresh may overlap; the RPC and its apply stay in order
	defer st.pollMu.Unlock()
	client, _, err := mc.Ready()
	st.memory.Store(err == nil && client != nil && client.SnapshotFromMemory())
	if err == nil {
		var snap *coreapi.Snapshot
		if snap, err = client.SessionSnapshot(); err == nil {
			w.mu.Lock()
			st.fails = 0
			w.mu.Unlock()
			w.apply(mc.ID(), snap)
			return snap, nil
		}
	}
	w.mu.Lock()
	st.err = err
	st.fails++
	w.mu.Unlock()
	return nil, err
}

// apply stores the snapshot, publishes it, and emits one event per pane whose status changed;
// a machine's first snapshot only seeds state, so a reconnect replays no alerts. The snapshot is the watcher's before
// it is announced: its ears ask the watcher about the panes they were told of.
func (w *Watcher) apply(machineID string, snap *coreapi.Snapshot) {
	now := time.Now()
	var changes []events.PaneStatus
	w.mu.Lock()
	st := w.stateFor(machineID)
	first := st.snap == nil || st.err != nil
	seed := st.snap == nil
	back := st.err != nil // the first good poll after an outage: the gap is not a turn
	st.snap, st.at, st.err = snap, now, nil
	seen := map[string]bool{}
	for i := range snap.Panes {
		pane := &snap.Panes[i]
		seen[pane.PaneID] = true
		prev, known := st.panes[pane.PaneID]
		if !known {
			st.panes[pane.PaneID] = paneState{status: pane.AgentStatus, since: now}
			continue
		}
		if prev.status == pane.AgentStatus {
			if back {
				st.panes[pane.PaneID] = paneState{status: prev.status, since: now}
			}
			continue
		}
		st.panes[pane.PaneID] = paneState{status: pane.AgentStatus, since: now}
		if seed {
			continue
		}
		worked := time.Duration(0)
		if prev.status == coreapi.StatusWorking {
			worked = now.Sub(prev.since)
		}
		changes = append(changes, events.PaneStatus{
			Pane: events.PaneRef{Machine: machineID, Pane: pane.PaneID}, Workspace: snap.WorkspaceLabel(pane.WorkspaceID),
			PaneTitle: pane.DisplayTitle(), Agent: pane.AgentName(), Kind: pane.Agent,
			From: prev.status, To: pane.AgentStatus, Worked: worked,
		})
	}
	for id := range st.panes {
		if !seen[id] {
			delete(st.panes, id)
			// a closed pane cancels whatever was pending for it
			changes = append(changes, events.PaneStatus{Pane: events.PaneRef{Machine: machineID, Pane: id}, To: events.Gone})
		}
	}
	w.mu.Unlock()

	events.Publish(w.bus, events.Snapshot{Machine: machineID, Snap: snap, At: now, First: first})
	for _, change := range changes {
		if change.To != events.Gone {
			log.Printf("status %s (%s): %s → %s", change.Pane, change.Workspace, change.From, change.To)
		}
		events.Publish(w.bus, change)
	}
	w.noteWanted(machineID, snap, false)
}

// Snapshot returns the machine's latest snapshot, or the error its last poll hit.
func (w *Watcher) Snapshot(machineID string) (*coreapi.Snapshot, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	st := w.states[machineID]
	if st == nil {
		return nil, errNotWatched
	}
	if st.err != nil {
		return st.snap, st.err
	}
	if st.snap == nil {
		return nil, errNotWatched
	}
	return st.snap, nil
}

// Pane is a pane from the last snapshot with that snapshot: the pane is nil when it is not there, both nil when the
// machine has no snapshot (a watcher that is nil, as a server's may be, has none). A server or a service reads panes
// through here, the snapshot cache's own one way.
func (w *Watcher) Pane(machineID, paneID string) (*coreapi.PaneInfo, *coreapi.Snapshot) {
	pane, snap, _ := w.LookupPane(machineID, paneID)
	return pane, snap
}

// LookupPane is Pane with the watcher's error, in one read of the cache so the pane, the snapshot and the error are of
// the same moment: a caller that answers with the watcher's own words ("no snapshot yet") reads it here.
func (w *Watcher) LookupPane(machineID, paneID string) (*coreapi.PaneInfo, *coreapi.Snapshot, error) {
	if w == nil {
		return nil, nil, errNotWatched
	}
	snap, err := w.Snapshot(machineID)
	if snap == nil {
		return nil, nil, err
	}
	return snap.Pane(paneID), snap, nil
}

// WorkspaceLabel is the name of the workspace a pane stands in, "" when the pane or the machine is not known.
func (w *Watcher) WorkspaceLabel(machineID, paneID string) string {
	pane, snap := w.Pane(machineID, paneID)
	if pane == nil {
		return ""
	}
	return snap.WorkspaceLabel(pane.WorkspaceID)
}

type watchErr string

func (e watchErr) Error() string { return string(e) }

const errNotWatched = watchErr("no snapshot yet")

// NotWatched says err is the watcher's "no snapshot yet" of a machine it has not polled, not a poll's failure.
func NotWatched(err error) bool { return errors.Is(err, errNotWatched) }

// Refresh polls one machine now, so the next roster read sees what the UI just changed.
func (w *Watcher) Refresh(mc *machines.Machine) (*coreapi.Snapshot, error) {
	return w.poll(mc)
}
