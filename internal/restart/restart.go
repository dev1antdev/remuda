// Package restart brings chats onto a freshly updated agent: Claude Code is
// asked to restart in place with its own /restart, the session kept; another
// agent, or a Claude Code without the command, is asked to leave with its own
// /exit and started again with its session resumed — through herdr and under
// the pane's lock.
package restart

import (
	"cmp"
	"errors"
	"fmt"
	"github.com/dev1antdev/remuda/internal/sessions"
	"log"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/herdrollback"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/state"
	"github.com/dev1antdev/remuda/internal/text"
)

const (
	// settleDelay: a chat that just settled is left this long before it is asked
	// to leave, since the person is most likely reading or typing right then
	settleDelay = 25 * time.Second
	// bookingTTL: a booking this old (blocked, or never settling) is forgotten
	bookingTTL = 12 * time.Hour
	// again: a pane is not restarted twice within this
	again = 2 * time.Minute
	// bookingsFile keeps the booked restarts across a restart of remuda: an update's last step is remuda itself, and a
	// chat booked after its agent's update would else wait for nothing
	bookingsFile = "restart-bookings.json"
)

// agent is how to leave for one kind, and the command that restarts it in place with the session kept, for a kind
// that has one; how to come back after leaving is sessions.ResumeArgs, the one table of resume flags.
type agent struct {
	Kind    string
	Title   string
	exit    string
	restart string
}

var agents = map[string]agent{
	"claude": {"claude", "Claude Code", "/exit", "/restart"},
	"codex":  {"codex", "Codex", "/quit", ""},
	"gemini": {"gemini", "Gemini CLI", "/quit", ""},
	"kimi":   {"kimi", "Kimi Code", "/exit", ""},
}

// resume is the kind's arguments for coming back to a session.
func (a agent) resume(session string) []string {
	args, _ := sessions.ResumeArgs(a.Kind, session)
	return args
}

// Kinds says which agents an update called what touches; none for herdr or remuda.
func Kinds(what string) []string {
	if what == "agents" {
		return health.Agents
	}
	if _, ok := agents[what]; ok {
		return []string{what}
	}
	return nil
}

// Exit is the agent's own command to leave.
func Exit(kind string) string {
	if a, ok := agents[kind]; ok {
		return a.exit
	}
	return ""
}

// Title is the agent's name for people.
func Title(kind string) string {
	if a, ok := agents[kind]; ok {
		return a.Title
	}
	return kind
}

// Resume is the command line a restart runs, for showing.
func Resume(kind, session string) string {
	a, ok := agents[kind]
	if !ok {
		return ""
	}
	return a.Kind + " " + strings.Join(a.resume(session), " ")
}

// Chats are the panes of these kinds with a session to resume: the ready ones and the busy ones.
func Chats(snap *coreapi.Snapshot, kinds []string) (ready, busy []coreapi.PaneInfo) {
	if snap == nil {
		return nil, nil
	}
	for i := range snap.Panes {
		p := snap.Panes[i]
		if !has(kinds, p.Agent) || sessionOf(&p) == "" {
			continue
		}
		if settled(p.AgentStatus) {
			ready = append(ready, p)
		} else {
			busy = append(busy, p)
		}
	}
	return
}

// Count is Chats, counted.
func Count(snap *coreapi.Snapshot, kinds []string) (ready, busy int) {
	r, b := Chats(snap, kinds)
	return len(r), len(b)
}

func has(kinds []string, k string) bool {
	for _, x := range kinds {
		if x == k {
			return true
		}
	}
	return false
}

// settled: the agent is ready for input, so it can be asked to leave
func settled(status string) bool {
	return status == coreapi.StatusIdle || status == coreapi.StatusDone
}

// sessionOf is the pane's session id, or "" for one that does not look like one:
// the value comes from the pane's own hooks and is about to be typed after --resume.
func sessionOf(p *coreapi.PaneInfo) string {
	if p.AgentSession == nil || p.AgentSession.Kind != "id" || !text.SessionID(p.AgentSession.Value) {
		return ""
	}
	return p.AgentSession.Value
}

// booking is a busy chat waiting for its restart.
type booking struct {
	kind, session string
	at            time.Time
	timer         *time.Timer // running once the chat settled; nil while busy
}

// savedBooking is a booking as the file keeps it.
type savedBooking struct {
	Kind    string    `json:"kind"`
	Session string    `json:"session"`
	At      time.Time `json:"at"`
}

// Restarter restarts chats and remembers the busy ones.
type Restarter struct {
	machines *machines.Manager
	// Later runs a deferred restart as a job the person can see; nil means logged only.
	Later func(mc *machines.Machine, title string, fn func(say func(string)) error)
	// Lock is the pane's hold (sessions.Input.Hold: its prompts, then its typing); a restart holds it from the exit to the
	// resumed agent, so no prompt goes in between.
	Lock func(machineID, paneID string) sync.Locker
	// Memory remembers every chat for a come-back after a reboot (recover.go); nil remembers none.
	Memory *Memory
	// Typed hears every command this restarter types into a pane (an agent's exit or restart), for the activity; nil hears none.
	Typed func(machineID, paneID, text string)
	// Serving says whether herdr's server answers on a machine moved to remuda-core (herdrollback.Serving over its shell).
	Serving func(mc *machines.Machine) (bool, error)
	// Answered is the model of the last response the meter read of the pane's conversation; nil reads as none.
	Answered func(machineID, paneID, session string) string

	mu         sync.Mutex
	pending    map[string]*booking  // machine|pane
	last       map[string]time.Time // machine|pane → when it was last restarted
	recovering map[string]bool      // machines a recovery of the chats a reboot stopped runs on now
	dir        string               // where the bookings are kept across a restart; "" keeps them in memory alone
}

// answered is the meter's model of the pane's conversation, "" without a meter.
func (r *Restarter) answered(machineID, paneID, session string) string {
	if r.Answered == nil {
		return ""
	}
	return r.Answered(machineID, paneID, session)
}

// noteWarn writes one Activity row through the memory's Note when something was left out of a restart.
func (r *Restarter) noteWarn(machineID, title, body string) {
	if r.Memory != nil && r.Memory.Note != nil && body != "" {
		r.Memory.Note(machineID, title, body)
	}
}

// typed tells the activity what was just typed into the pane the key names.
func (r *Restarter) typed(key, paneID, text string) {
	if r.Typed == nil {
		return
	}
	machineID, _, _ := strings.Cut(key, "|")
	r.Typed(machineID, paneID, text)
}

func New(m *machines.Manager) *Restarter {
	serving := func(mc *machines.Machine) (bool, error) {
		bin, socket := mc.MovedHerdr()
		return herdrollback.Serving(mc, bin, socket)
	}
	return &Restarter{machines: m, Serving: serving, pending: map[string]*booking{}, last: map[string]time.Time{}}
}

// Open loads the bookings kept in dir, so a restart of remuda does not lose a chat booked for after its agent's update.
// One too old is dropped; one whose pane is settled is armed by the machine's next snapshot (OnSnapshot).
func (r *Restarter) Open(dir string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.dir = dir
	var saved map[string]savedBooking
	if err := state.LoadJSON(dir, bookingsFile, &saved); err != nil {
		log.Printf("%s: %v — no booked restart remembered", bookingsFile, err)
		return
	}
	now := time.Now()
	kept := 0
	for key, b := range saved {
		if now.Sub(b.At) > bookingTTL || b.Kind == "" || b.Session == "" {
			continue
		}
		r.pending[key] = &booking{kind: b.Kind, session: b.Session, at: b.At}
		kept++
	}
	if kept != len(saved) {
		r.saveLocked()
	}
}

// saveLocked writes the bookings for the next start; a file that cannot be written is logged, the memory keeping them.
func (r *Restarter) saveLocked() {
	if r.dir == "" {
		return
	}
	saved := make(map[string]savedBooking, len(r.pending))
	for key, b := range r.pending {
		saved[key] = savedBooking{Kind: b.kind, Session: b.session, At: b.at}
	}
	if err := state.SaveJSON(r.dir, bookingsFile, saved); err != nil {
		log.Printf("restart bookings: %v", err)
	}
}

// Now restarts the machine's ready chats of these kinds and books the busy ones for when they settle.
func (r *Restarter) Now(mc *machines.Machine, kinds []string, say func(string)) error {
	client, _, err := mc.Ready()
	if err != nil {
		return err
	}
	if err := Reread(client); err != nil {
		return err
	}
	snap, err := client.SessionSnapshot()
	if err != nil {
		return err
	}
	var failed []string
	type warnChat struct{ title, pane, warn string }
	var warned []warnChat
	n := 0
	for i := range snap.Panes {
		p := snap.Panes[i]
		if !has(kinds, p.Agent) {
			continue
		}
		n++
		sid := sessionOf(&p)
		if sid == "" {
			say(fmt.Sprintf("· %s (%s): no session id to resume — left as it is", p.DisplayTitle(), p.PaneID))
			continue
		}
		if !settled(p.AgentStatus) {
			r.book(mc.ID(), p.PaneID, p.Agent, sid)
			say(fmt.Sprintf("· %s (%s): %s — restarts once it has settled for a while", p.DisplayTitle(), p.PaneID, p.AgentStatus))
			continue
		}
		warn, err := r.one(mc, p.PaneID, p.Agent, sid, say)
		if err != nil {
			say("  ✗ " + err.Error())
			failed = append(failed, p.DisplayTitle())
		}
		if warn != "" {
			warned = append(warned, warnChat{p.DisplayTitle(), p.PaneID, warn})
		}
	}
	if n == 0 {
		say("no chats of that kind here")
	}
	if len(warned) > 0 {
		var lines []string
		for _, w := range warned {
			lines = append(lines, fmt.Sprintf("%s (%s): %s", w.title, w.pane, w.warn))
		}
		r.noteWarn(mc.ID(), fmt.Sprintf("%d chat(s) restarted on %s without all of their options", len(warned), mc.Label()), strings.Join(lines, "\n"))
	}
	if len(failed) > 0 {
		return fmt.Errorf("%d chat(s) not restarted: %s", len(failed), strings.Join(failed, ", "))
	}
	return nil
}

// Resumable says which agent and session a pane's chat can be restarted on right now, or why not:
// a shell, an agent remuda cannot restart, no session id, a question open, still working.
func Resumable(p coreapi.PaneInfo) (kind, session string, err error) {
	title := firstNonEmpty(p.DisplayTitle(), p.PaneID)
	if p.Agent == "" {
		return "", "", fmt.Errorf("%s is a shell: nothing to restart", title)
	}
	a, ok := agents[p.Agent]
	if !ok {
		return "", "", fmt.Errorf("%s runs %s, which remuda cannot restart", title, p.Agent)
	}
	session = sessionOf(&p)
	if session == "" {
		return "", "", fmt.Errorf("%s has no session id to resume", title)
	}
	switch p.AgentStatus {
	case coreapi.StatusBlocked:
		return "", "", fmt.Errorf("%s has a question open: answer it first", title)
	case coreapi.StatusWorking:
		return "", "", fmt.Errorf("%s is still working: wait until it settles, or send it Esc", title)
	}
	if !settled(p.AgentStatus) {
		return "", "", fmt.Errorf("%s: its state is unknown right now; try again in a moment", title)
	}
	return a.Kind, session, nil
}

// Lookup is the pane in the snapshot, if it is there.
func Lookup(snap *coreapi.Snapshot, paneID string) (coreapi.PaneInfo, bool) {
	if snap == nil {
		return coreapi.PaneInfo{}, false
	}
	for i := range snap.Panes {
		if snap.Panes[i].PaneID == paneID {
			return snap.Panes[i], true
		}
	}
	return coreapi.PaneInfo{}, false
}

// Pane restarts one chat by hand, under the pane's lock: a fresh look, Resumable's refusals, then the leave and the resume.
func (r *Restarter) Pane(mc *machines.Machine, paneID string, say func(string)) error {
	key := mc.ID() + "|" + paneID
	if r.Lock != nil {
		l := r.Lock(mc.ID(), paneID)
		l.Lock()
		defer l.Unlock()
	}
	if since, ok := r.sinceLast(key); ok && since < again {
		return fmt.Errorf("%s was restarted %s ago: not again so soon", paneID, since.Round(time.Second))
	}
	client, _, err := mc.Ready()
	if err != nil {
		return err
	}
	if err := Reread(client); err != nil {
		return err
	}
	p, found, err := Look(client, paneID)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("no pane %s there", paneID)
	}
	kind, session, err := Resumable(p)
	if err != nil {
		return err
	}
	warn, err := r.swap(key, client, p, agents[kind], session, say)
	if warn != "" {
		r.noteWarn(mc.ID(), Title(kind)+" in "+firstNonEmpty(p.DisplayTitle(), paneID)+" restarted without all of its options", warn)
	}
	return err
}

// sinceLast is how long ago the pane was last restarted, if it was.
func (r *Restarter) sinceLast(key string) (time.Duration, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	t, ok := r.last[key]
	return time.Since(t), ok
}

// one restarts a single chat under the pane's lock: a fresh look, leave, wait for the shell, resume. It answers what
// the resume left out, for the activity row.
func (r *Restarter) one(mc *machines.Machine, paneID, kind, session string, say func(string)) (string, error) {
	a, ok := agents[kind]
	if !ok {
		return "", nil
	}
	key := mc.ID() + "|" + paneID
	if r.Lock != nil {
		l := r.Lock(mc.ID(), paneID)
		l.Lock()
		defer l.Unlock()
	}
	if since, ok := r.sinceLast(key); ok && since < again {
		say(fmt.Sprintf("· %s: restarted %s ago — not again", paneID, since.Round(time.Second)))
		return "", nil
	}
	client, _, err := mc.Ready()
	if err != nil {
		r.book(mc.ID(), paneID, kind, session)
		return "", fmt.Errorf("%s: %v — booked for later", paneID, err)
	}
	if err := Reread(client); err != nil {
		return "", fmt.Errorf("%s: %v — left as it is", paneID, err)
	}
	p, found := pane(client, paneID)
	if !found {
		say(fmt.Sprintf("· %s: the pane is gone", paneID))
		return "", nil
	}
	title := p.DisplayTitle()
	switch {
	case p.Agent != kind:
		say(fmt.Sprintf("· %s (%s): runs %q now, not %s — left as it is", title, paneID, p.Agent, a.Title))
		return "", nil
	case sessionOf(&p) != session:
		say(fmt.Sprintf("· %s (%s): another session now — left as it is", title, paneID))
		return "", nil
	case !settled(p.AgentStatus):
		r.book(mc.ID(), paneID, kind, session)
		say(fmt.Sprintf("· %s (%s): %s again — once it has settled", title, paneID, p.AgentStatus))
		return "", nil
	}
	return r.swap(key, client, p, a, session, say)
}

// swap is the restart itself: the agent's own in-place restart when it has one, else — or when it has no such
// command here — its own exit, a wait for the shell under it, and the start with the session resumed. It answers
// what the resume left out, for the activity row.
func (r *Restarter) swap(key string, client coreapi.API, p coreapi.PaneInfo, a agent, session string, say func(string)) (string, error) {
	paneID, title := p.PaneID, p.DisplayTitle()
	machineID, _, _ := strings.Cut(key, "|")
	r.mu.Lock()
	r.last[key] = time.Now()
	r.mu.Unlock()
	if a.restart != "" {
		if settled, err := r.inPlace(key, client, p, a, session, say); settled {
			return "", err
		}
	}
	say(fmt.Sprintf("· %s (%s): %s %s", title, paneID, a.Title, a.exit))
	state, err := Leave(client, paneID, a.Kind, func(text string) { r.typed(key, paneID, text) }, say)
	if err != nil {
		return "", fmt.Errorf("%s: %v", title, err)
	}
	switch state {
	case LeftGone:
		return "", fmt.Errorf("%s: the pane closed with the agent (no shell under it); open a new one and run `%s`", title, Resume(a.Kind, session))
	case LeftUnseen:
		return "", fmt.Errorf("%s: could not see the pane after %s — left as it is", title, a.exit)
	case LeftOther:
		return "", fmt.Errorf("%s: something else runs in the pane now — left as it is", title)
	case LeftStill:
		return "", fmt.Errorf("%s: %s did not leave — left as it is", title, a.Title)
	}
	time.Sleep(700 * time.Millisecond) // the prompt settles
	l := LaunchOf(&p, r.answered(machineID, paneID, session))
	line := ResumeLine(a.Kind, session, l)
	args, err := sessions.StartArgs(a.Kind, l.Start(session))
	if err != nil {
		return "", fmt.Errorf("%s: %v — the pane is at its shell; run `%s` there", title, err, line)
	}
	say("  " + line)
	if sw := Switched(l); sw != "" {
		say("  " + sw)
	}
	if nc := NotCarried(a.Kind, l); nc != "" {
		say("  ! " + nc)
	}
	if err := client.AgentStartWith(paneID, a.Kind, agentName(a.Kind, paneID), args, 90*time.Second); err != nil {
		return "", fmt.Errorf("%s: %v — the pane is at its shell; run `%s` there", title, err, line)
	}
	if err := Confirm(client, paneID, a.Kind, session); err != nil {
		var other *OtherSession
		if errors.As(err, &other) {
			dir := cmp.Or(p.ForegroundCWD, p.Dir())
			var werr error
			if r.Memory == nil {
				werr = errors.New("no memory to keep it in")
			} else {
				werr = r.Memory.displace(machineID, paneID, Chat{Kind: a.Kind, Session: session, Title: p.DisplayTitle(), Launch: l}, dir, time.Now())
			}
			if werr != nil {
				return "", fmt.Errorf("%s: %v — it could not be kept for Reopen (%v); bring it back by hand: %s in %s", title, other, werr, line, dir)
			}
			return "", fmt.Errorf("%s: %v — this conversation waits in Reopen a closed agent (Alt+Z)", title, other)
		}
		return "", fmt.Errorf("%s: %v — the pane is at its shell; run `%s` there", title, err, line)
	}
	say(fmt.Sprintf("  ✓ %s is back, session %s resumed", a.Title, short(session)))
	return NotCarried(a.Kind, l), nil
}

func pane(client coreapi.API, paneID string) (coreapi.PaneInfo, bool) {
	p, found, _ := Look(client, paneID)
	return p, found
}

// Looker is a client that can be asked for its session snapshot.
type Looker interface {
	SessionSnapshot() (*coreapi.Snapshot, error)
}

// Look is the pane in a fresh snapshot.
func Look(client Looker, paneID string) (coreapi.PaneInfo, bool, error) {
	snap, err := client.SessionSnapshot()
	if err != nil {
		return coreapi.PaneInfo{}, false, err
	}
	p, found := Lookup(snap, paneID)
	return p, found, nil
}

func (r *Restarter) book(machineID, paneID, kind, session string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if b := r.pending[machineID+"|"+paneID]; b != nil && b.timer != nil {
		b.timer.Stop()
	}
	r.pending[machineID+"|"+paneID] = &booking{kind: kind, session: session, at: time.Now()}
	r.saveLocked()
}

// OnSnapshot is the watcher's hook: a booking brought back from the file is armed from the machine's snapshot, a chat
// already settled then restarted after the same delay. A pane of another kind or session drops it.
func (r *Restarter) OnSnapshot(ev events.Snapshot) {
	if ev.Snap == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range ev.Snap.Panes {
		p := &ev.Snap.Panes[i]
		key := ev.Machine + "|" + p.PaneID
		b := r.pending[key]
		if b == nil {
			continue
		}
		sid := sessionOf(p)
		switch {
		case time.Since(b.at) > bookingTTL, p.Agent != "" && p.Agent != b.kind, sid != "" && sid != b.session:
			if b.timer != nil {
				b.timer.Stop()
			}
			delete(r.pending, key)
			r.saveLocked()
		case b.timer == nil && p.Agent == b.kind && settled(p.AgentStatus):
			status := events.PaneStatus{
				Pane:      events.PaneRef{Machine: ev.Machine, Pane: p.PaneID},
				Workspace: ev.Snap.WorkspaceLabel(p.WorkspaceID),
				PaneTitle: p.DisplayTitle(), Agent: p.AgentName(), Kind: p.Agent, To: p.AgentStatus,
			}
			b.timer = time.AfterFunc(settleDelay, func() { r.fire(key, status) })
		}
	}
}

// OnStatus is the watcher's hook: a booked chat that settled is restarted a
// little later, any change before then calling it off until the next settle.
func (r *Restarter) OnStatus(ev events.PaneStatus) {
	key := ev.Pane.Machine + "|" + ev.Pane.Pane
	r.mu.Lock()
	defer r.mu.Unlock()
	b := r.pending[key]
	if b == nil {
		return
	}
	if b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
	if ev.To == events.Gone || ev.Kind != b.kind || time.Since(b.at) > bookingTTL {
		delete(r.pending, key)
		r.saveLocked()
		return
	}
	if !settled(ev.To) {
		return
	}
	b.timer = time.AfterFunc(settleDelay, func() { r.fire(key, ev) })
}

// fire is the settle timer going off: the booking becomes a restart job.
func (r *Restarter) fire(key string, ev events.PaneStatus) {
	r.mu.Lock()
	b := r.pending[key]
	if b == nil || b.timer == nil {
		r.mu.Unlock()
		return
	}
	delete(r.pending, key)
	r.saveLocked()
	kind, session := b.kind, b.session
	r.mu.Unlock()
	mc, err := r.machines.Get(ev.Pane.Machine)
	if err != nil {
		return
	}
	paneTitle := firstNonEmpty(ev.PaneTitle, ev.Pane.Pane)
	title := fmt.Sprintf("Restart %s in %s", Title(kind), paneTitle)
	run := func(say func(string)) error {
		warn, err := r.one(mc, ev.Pane.Pane, kind, session, say)
		if warn != "" {
			r.noteWarn(ev.Pane.Machine, Title(kind)+" in "+paneTitle+" restarted without all of its options", warn)
		}
		return err
	}
	if r.Later != nil {
		r.Later(mc, title, run)
		return
	}
	go func() {
		if err := run(func(line string) { log.Printf("restart %s: %s", ev.Pane, line) }); err != nil {
			log.Printf("restart %s: %v", ev.Pane, err)
		}
	}()
}

// Pending says how many chats on the machine wait for a restart.
func (r *Restarter) Pending(machineID string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	dropped := false
	for k, b := range r.pending {
		if time.Since(b.at) > bookingTTL {
			if b.timer != nil {
				b.timer.Stop()
			}
			delete(r.pending, k)
			dropped = true
			continue
		}
		if strings.HasPrefix(k, machineID+"|") {
			n++
		}
	}
	if dropped {
		r.saveLocked()
	}
	return n
}

var nameRe = regexp.MustCompile(`[^a-z0-9_-]+`)

// agentName is a live-agent name herdr accepts ([a-z][a-z0-9_-]{0,31}), unique per pane.
func agentName(kind, paneID string) string {
	n := kind + "-" + nameRe.ReplaceAllString(strings.ToLower(paneID), "-")
	if len(n) > 32 {
		n = n[:32]
	}
	return strings.TrimRight(n, "-")
}

func short(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}

func firstNonEmpty(ss ...string) string {
	for _, s := range ss {
		if s != "" {
			return s
		}
	}
	return ""
}
