package schedule

import (
	"errors"
	"log"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/state"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
)

// The book of runs: one entry per run of an agent schedule that started a counted agent, written before the agent
// starts, and what the run spent once it was through. A figure is stored only for a run measured before the next run
// of its schedule is recorded — never a wrong one.
const runsFile = "schedule-runs.json"

// RunsKept is how long a run is kept: the longest period the Automations panel offers.
const RunsKept = 90 * 24 * time.Hour

// UnmeasuredAfter is how long a run may go unmeasured before it reads as without data.
const UnmeasuredAfter = 24 * time.Hour

// CountedAgents are the agents whose runs are counted: Claude Code, its subagents its session's files, and Codex,
// its child threads rollouts tied to the run's turns.
var CountedAgents = []string{"claude", "codex"}

// NotOnWindows are the counted agents whose runs on a Windows PC are not: Codex's session is not found by its
// process there.
var NotOnWindows = []string{"codex"}

// Counted says whether a run of the agent on a machine, a Windows PC or not, is counted.
func Counted(agent string, windows bool) bool {
	counted, excluded := false, false
	for _, a := range CountedAgents {
		if a == agent {
			counted = true
		}
	}
	for _, a := range NotOnWindows {
		if a == agent {
			excluded = true
		}
	}
	return counted && !(windows && excluded)
}

// A run's states as the panel reads them.
const (
	RunRunning  = "running"
	RunMeasured = "measured"
	RunMissing  = "missing"
)

// backgroundRetry is how soon the sweep asks again about a run whose background work is still out.
var backgroundRetry = 2 * time.Minute

// sweepAfter is how long a run is left to its own status change before the sweep looks at it.
var sweepAfter = time.Minute

// Run is one run of an agent schedule that started a counted agent, or of a prompt schedule that reached Claude Code,
// and what it spent once it was through.
type Run struct {
	ID        string        `json:"id"`
	Schedule  string        `json:"schedule"`
	Machine   string        `json:"machine"`
	Pane      string        `json:"pane"`
	At        time.Time     `json:"at"`
	Prompt    string        `json:"prompt,omitempty"`    // what it was given, kept until it is measured
	Delivered bool          `json:"delivered,omitempty"` // the launcher said its first prompt reached the agent
	SentFrom  time.Time     `json:"sent_from,omitzero"`  // a prompt run: just before its delivery was asked, on remuda's clock
	SentBy    time.Time     `json:"sent_by,omitzero"`    // just after the delivery returned
	Spent     *usage.Totals `json:"spent,omitempty"`
	Missing   string        `json:"missing,omitempty"` // why it has no figure
}

type runBook struct {
	Since       time.Time `json:"since"`                 // when Claude Code counting began
	CodexSince  time.Time `json:"codex_since,omitempty"` // when Codex counting began
	PromptSince time.Time `json:"prompt_since,omitzero"` // when prompt runs began to be counted
	Runs        []Run     `json:"runs"`
}

// runningRun says whether a run still awaits its figure.
func runningRun(r Run) bool { return r.Spent == nil && r.Missing == "" }

func (st *Store) runLocked(id string) *Run {
	for i := range st.runs.Runs {
		if st.runs.Runs[i].ID == id {
			return &st.runs.Runs[i]
		}
	}
	return nil
}

// saveRunsLocked drops the runs past RunsKept and writes the book; a failed save is noted, never returned.
func (st *Store) saveRunsLocked() {
	cut := st.now().Add(-RunsKept)
	kept := st.runs.Runs[:0]
	for _, r := range st.runs.Runs {
		if r.At.Before(cut) {
			continue
		}
		kept = append(kept, r)
	}
	st.runs.Runs = kept
	if err := state.SaveJSON(st.dir, runsFile, st.runs); err != nil {
		log.Printf("schedules: %v", err)
	}
}

// recordRunLocked adds a run still running (its pane placed once the agent is placed) and returns its id.
func (st *Store) recordRunLocked(scheduleID, machine, prompt string, at time.Time) string {
	id := state.NewID()
	st.runs.Runs = append(st.runs.Runs, Run{ID: id, Schedule: scheduleID, Machine: machine, At: at, Prompt: prompt})
	st.saveRunsLocked()
	return id
}

// recordPromptRunLocked adds a prompt run that was delivered to a counted agent, with the window it was sent in; it
// never marks earlier runs of the schedule missing (the next run's prompt ends this one).
func (st *Store) recordPromptRunLocked(scheduleID, machine, pane, prompt string, sent transcript.Sent) string {
	id := state.NewID()
	st.runs.Runs = append(st.runs.Runs, Run{ID: id, Schedule: scheduleID, Machine: machine, Pane: pane, At: sent.From, Prompt: prompt, Delivered: true, SentFrom: sent.From, SentBy: sent.By})
	st.saveRunsLocked()
	return id
}

// placeRunLocked notes the pane the run's agent was placed in.
func (st *Store) placeRunLocked(runID, pane string) {
	changed := false
	if r := st.runLocked(runID); r != nil && r.Pane != pane {
		r.Pane = pane
		changed = true
	}
	if changed {
		st.saveRunsLocked()
	}
}

// removeRunLocked forgets a run that never started an agent (a start that failed).
func (st *Store) removeRunLocked(runID string) {
	kept := st.runs.Runs[:0]
	for _, r := range st.runs.Runs {
		if r.ID != runID {
			kept = append(kept, r)
		}
	}
	st.runs.Runs = kept
	delete(st.retryAt, runID)
	st.saveRunsLocked()
}

// deliveredRunLocked notes the launcher's report of the first prompt: delivered, or why it never reached the agent.
func (st *Store) deliveredRunLocked(runID string, err error) {
	r := st.runLocked(runID)
	if r == nil || !runningRun(*r) {
		return
	}
	if err != nil {
		r.Missing, r.Prompt = "the prompt never reached the agent", ""
	} else {
		r.Delivered = true
	}
	delete(st.retryAt, runID)
	st.saveRunsLocked()
}

// settleRunLocked stores what a measured run spent, or why it has no figure — only on a run still running.
func (st *Store) settleRunLocked(runID string, spent usage.Totals, err error) {
	r := st.runLocked(runID)
	if r == nil || !runningRun(*r) {
		return
	}
	r.Prompt = ""
	if err != nil {
		r.Missing = err.Error()
	} else {
		cp := spent
		r.Spent = &cp
	}
	delete(st.retryAt, runID)
	st.saveRunsLocked()
}

// missRunLocked marks a run still running as without data, with why.
func (st *Store) missRunLocked(runID, why string) {
	r := st.runLocked(runID)
	if r == nil || !runningRun(*r) {
		return
	}
	r.Prompt, r.Missing = "", why
	delete(st.retryAt, runID)
	st.saveRunsLocked()
}

// missRun is missRunLocked under the lock.
func (st *Store) missRun(runID, why string) {
	if runID == "" {
		return
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	st.missRunLocked(runID, why)
}

// dropRunsLocked forgets every run of a schedule that is gone.
func (st *Store) dropRunsLocked(scheduleID string) {
	kept := st.runs.Runs[:0]
	for _, r := range st.runs.Runs {
		if r.Schedule != scheduleID {
			kept = append(kept, r)
		}
	}
	st.runs.Runs = kept
	st.saveRunsLocked()
}

// Delivered is the launcher's report of a run's first prompt: nil when the agent took it, else why it did not.
func (st *Store) Delivered(runID string, err error) {
	if runID == "" {
		return
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	st.deliveredRunLocked(runID, err)
}

// measureRun reads what a run's turns spent in the pane's own conversation and stores it. Never called on the launch
// path: a caller about to close the tab (closing) never waits for anything, and no measurement retries or waits.
func (st *Store) measureRun(runID, machine, pane string, closing bool) {
	if runID == "" || st.Agents.Spent == nil {
		return
	}
	st.mu.Lock()
	r := st.runLocked(runID)
	if r == nil || !runningRun(*r) {
		st.mu.Unlock()
		return
	}
	if ch, busy := st.measuring[runID]; busy {
		if closing {
			st.mu.Unlock()
			return
		}
		st.mu.Unlock()
		<-ch
		return
	}
	if !r.Delivered {
		if st.now().Sub(r.At) >= startingFor {
			st.missRunLocked(runID, "remuda did not see its prompt delivered")
		}
		st.mu.Unlock()
		return
	}
	prompt := r.Prompt
	sent := transcript.Sent{From: r.SentFrom, By: r.SentBy}
	ch := make(chan struct{})
	st.measuring[runID] = ch
	st.mu.Unlock()

	spent, err := st.Agents.Spent(machine, pane, prompt, sent)

	st.mu.Lock()
	if errors.Is(err, transcript.ErrBackgroundRunning) && !closing {
		if r := st.runLocked(runID); r != nil && runningRun(*r) {
			st.retryAt[runID] = st.now().Add(backgroundRetry)
		}
	} else {
		st.settleRunLocked(runID, spent, err)
	}
	delete(st.measuring, runID)
	close(ch)
	st.mu.Unlock()
}

// through says whether an agent with this status is done with what a run started: done, or at rest having worked
// or with an answer to show. A status of "" (the machine has not said), working, blocked or gone is not.
func through(status string, worked bool, answer func() string) bool {
	switch status {
	case coreapi.StatusDone:
		return true
	case coreapi.StatusWorking, coreapi.StatusBlocked, "", events.Gone:
		return false
	}
	return worked || (answer != nil && answer() != "")
}

// answerOf reads the answer of a watched run, nil-safe.
func (st *Store) answerOf(machine, pane string) func() string {
	return func() string {
		if st.Agents.Answer == nil {
			return ""
		}
		return st.Agents.Answer(machine, pane)
	}
}

// sweepRuns measures runs whose finish was not heard, one at a time, never closing a tab, pushing or touching
// LastPane. It runs in its own goroutine, started after Tick's dispatch and never twice at once.
func (st *Store) sweepRuns() {
	type item struct {
		run     Run
		watched *Started
	}
	st.mu.Lock()
	now := st.now()
	var items []item
	for _, r := range st.runs.Runs {
		if !runningRun(r) || now.Sub(r.At) < sweepAfter || r.At.Before(now.Add(-UnmeasuredAfter)) {
			continue
		}
		if _, busy := st.measuring[r.ID]; busy {
			continue
		}
		if t, ok := st.retryAt[r.ID]; ok && now.Before(t) {
			continue
		}
		var watched *Started
		if sc := st.items[r.Schedule]; sc != nil && sc.LastPane != nil && sc.LastPane.Run == r.ID {
			cp := *sc.LastPane
			watched = &cp
		}
		items = append(items, item{r, watched})
	}
	st.mu.Unlock()
	for _, it := range items {
		r := it.run
		if st.Agents.Exists != nil && !st.Agents.Exists(r.Machine) {
			st.missRun(r.ID, "its machine left the fleet")
			continue
		}
		status := ""
		if st.Agents.Status != nil {
			status = st.Agents.Status(r.Machine, r.Pane)
		}
		if status == events.Gone {
			st.missRun(r.ID, "its tab was gone before it finished")
			continue
		}
		if it.watched == nil {
			// its watch was released by OnStatus answered or by claim, or it is a prompt run (never watched): its
			// status tells whether it is through
			if status == "" || status == coreapi.StatusWorking || status == coreapi.StatusBlocked {
				continue
			}
			st.measureRun(r.ID, r.Machine, r.Pane, false)
			continue
		}
		if through(status, it.watched.Worked, st.answerOf(r.Machine, r.Pane)) {
			st.measureRun(r.ID, r.Machine, r.Pane, false)
			continue
		}
		switch status {
		case "", coreapi.StatusWorking, coreapi.StatusBlocked:
			continue
		}
		if st.now().Sub(r.At) >= startingFor {
			st.missRun(r.ID, "the prompt never reached the agent")
		}
	}
}

// RunSpend is one run as the panel reads it.
type RunSpend struct {
	At    time.Time     `json:"at"`
	State string        `json:"state"` // running | measured | missing
	Spent *usage.Totals `json:"spent,omitempty"`
}

// ScheduleSpend is one schedule's runs over a period.
type ScheduleSpend struct {
	Runs     int          `json:"runs"`
	Measured int          `json:"measured"`
	Running  int          `json:"running"`
	Missing  int          `json:"missing"`
	Total    usage.Totals `json:"total"` // the measured runs' sum
	Last     RunSpend     `json:"last"`  // the latest run of the period
}

// Spend is what the Automations panel shows over a period: each schedule's runs, when each counted agent's counting
// began, when prompt runs began to be counted, and which counted agents are not counted on a Windows PC.
type Spend struct {
	Counted            map[string]time.Time     `json:"counted"`              // each counted agent: when its counting began
	PromptCountedSince time.Time                `json:"prompt_counted_since"` // when prompt runs began to be counted
	NotOnWindows       []string                 `json:"not_on_windows"`       // counted agents not counted on a Windows PC
	Schedules          map[string]ScheduleSpend `json:"schedules"`            // by id, those with a run in the period; never nil
}

// Spend answers every schedule's runs since a moment; a running run older than UnmeasuredAfter reads as missing.
func (st *Store) Spend(since time.Time) Spend {
	st.mu.Lock()
	defer st.mu.Unlock()
	now := st.now()
	out := Spend{
		Counted:            map[string]time.Time{"claude": st.runs.Since, "codex": st.runs.CodexSince},
		PromptCountedSince: st.runs.PromptSince,
		NotOnWindows:       append([]string(nil), NotOnWindows...),
		Schedules:          map[string]ScheduleSpend{},
	}
	for _, r := range st.runs.Runs {
		if r.At.Before(since) {
			continue
		}
		ss := out.Schedules[r.Schedule]
		ss.Runs++
		var spent *usage.Totals
		state := RunRunning
		switch {
		case r.Spent != nil:
			state = RunMeasured
			ss.Measured++
			ss.Total.Add(*r.Spent)
			cp := *r.Spent
			spent = &cp
		case r.Missing != "" || r.At.Before(now.Add(-UnmeasuredAfter)):
			state = RunMissing
			ss.Missing++
		default:
			ss.Running++
		}
		if ss.Last.At.IsZero() || r.At.After(ss.Last.At) {
			ss.Last = RunSpend{At: r.At, State: state, Spent: spent}
		}
		out.Schedules[r.Schedule] = ss
	}
	return out
}
