package updates

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/jobs"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/watch"
)

// Service lists what a machine can update and starts the one asked for, as a job the person first saw as a command.
type Service struct {
	Health   *health.Collector
	Jobs     *jobs.Runner
	Restart  *restart.Restarter
	Watch    *watch.Watcher
	Machines *machines.Manager // every machine, for Update everywhere
	Scratch  bool              // a second instance beside the real one: its release would replace the real remuda, so none is offered

	runs batches // Update everywhere's recent runs

	mu     sync.Mutex
	active map[string]string // machine|what → the job running it, or startingBusy while it is being launched
}

// startingBusy marks a start that has been let through and whose job is not made yet: a second press in that instant
// waits rather than starting the same update again.
const startingBusy = "starting"

// ErrBusy is a start of an update that is already running on that machine.
var ErrBusy = errors.New("this update is already running there: its job is under the machine's jobs")

// StaleError is a run whose command is no longer the one shown: the person should look again.
type StaleError struct{ Reason string }

func (e *StaleError) Error() string { return e.Reason }

// Available is everything the machine can update now: the tools with a newer version noted,
// this remuda deployed over ssh, the newest release, and the restarts on their own.
func (s *Service) Available(mc *machines.Machine) []Update {
	report := s.Health.Report(mc.ID())
	if report == nil {
		report = &health.Report{}
	}
	offered := Offered(report, s.Health.Latest())
	snap, _ := s.Watch.Snapshot(mc.ID())
	if u, ok := s.deployPlan(mc, report); ok {
		offered = append(offered, u)
	}
	if u, ok := s.releasePlan(mc, report); ok {
		offered = append(offered, u)
	}
	offered = append(offered, restartPlans(snap)...)
	if s.Machines != nil && s.Machines.Server() && mc.Local() {
		return serverHostOnly(offered)
	}
	return offered
}

// serverHostOnly is what the host of a remuda serving the page only is offered: its own release alone — remuda-core, an
// agent or the tasks' MCP there serve no workspace
func serverHostOnly(offered []Update) []Update {
	kept := []Update{}
	for _, u := range offered {
		if u.What == "remuda-release" {
			kept = append(kept, u)
		}
	}
	return kept
}

// Recent is the machine's latest jobs, newest first, and how many chats there wait for a restart.
func (s *Service) Recent(mc *machines.Machine) (list []jobs.Job, pendingRestarts int) {
	list = s.Jobs.List(mc.ID(), 8)
	if list == nil {
		list = []jobs.Job{}
	}
	return list, s.Restart.Pending(mc.ID())
}

// Job is the job as it stands.
func (s *Service) Job(id string) (jobs.Job, bool) { return s.Jobs.Get(id) }

// RestartPane starts a job restarting one chat on its session; what the watcher's snapshot already rules out is refused before any job.
func (s *Service) RestartPane(mc *machines.Machine, paneID string) (jobs.Job, error) {
	snap, _ := s.Watch.Snapshot(mc.ID())
	p, found := restart.Lookup(snap, paneID)
	if !found {
		return jobs.Job{}, fmt.Errorf("no pane %s on %s", paneID, mc.Label())
	}
	kind, session, err := restart.Resumable(p)
	if err != nil {
		return jobs.Job{}, err
	}
	title := "Restart " + restart.Title(kind) + " in " + p.DisplayTitle()
	command := "# in " + paneID + " on " + mc.Label() + ", through remuda-core:\n" + restartCommand(kind, session)
	return s.Jobs.Run(mc, title, command, func(say func(string)) error { return s.Restart.Pane(mc, paneID, say) }), nil
}

// Start runs the update called what on the machine; the command must be the one shown, or the run is a StaleError. A
// second press while the first run still goes is ErrBusy: one update, one job.
func (s *Service) Start(mc *machines.Machine, what, command string) (jobs.Job, error) {
	if err := s.begin(mc, what); err != nil {
		return jobs.Job{}, err
	}
	job, err := s.start(mc, what, command)
	if err != nil {
		s.forget(mc, what)
		return jobs.Job{}, err
	}
	s.claimed(mc, what, job.ID)
	return job, nil
}

// begin refuses a second start of what on the machine while the first job still goes.
func (s *Service) begin(mc *machines.Machine, what string) error {
	key := mc.ID() + "|" + what
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.active == nil {
		s.active = map[string]string{}
	}
	id := s.active[key]
	if id == startingBusy {
		return ErrBusy
	}
	if id != "" {
		if job, ok := s.Jobs.Get(id); ok && !job.Done {
			return ErrBusy
		}
	}
	s.active[key] = startingBusy
	return nil
}

func (s *Service) claimed(mc *machines.Machine, what, jobID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.active[mc.ID()+"|"+what] = jobID
}

func (s *Service) forget(mc *machines.Machine, what string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.active, mc.ID()+"|"+what)
}

// start is Start's own work, once the update is known not to be running there.
func (s *Service) start(mc *machines.Machine, what, command string) (jobs.Job, error) {
	if command == "" { // the promise is "what was shown is what runs": a run without the shown text is refused
		return jobs.Job{}, fmt.Errorf("the command shown must come back with the request")
	}
	report := s.Health.Report(mc.ID())
	snap, _ := s.Watch.Snapshot(mc.ID())
	switch {
	case strings.HasPrefix(what, "restart-"):
		kind := strings.TrimPrefix(what, "restart-")
		if restart.Kinds(kind) == nil {
			return jobs.Job{}, fmt.Errorf("nothing to restart called %q", what)
		}
		u, n := restartPlan(kind, snap)
		if n == 0 {
			return jobs.Job{}, fmt.Errorf("no %s chat with a session to resume there now", restart.Title(kind))
		}
		if command != u.Command {
			return jobs.Job{}, &StaleError{"the chats changed since this was shown — look again"}
		}
		return s.Jobs.Run(mc, u.Title, u.Command, func(say func(string)) error { return s.Restart.Now(mc, []string{kind}, say) }), nil
	case what == "remuda-release":
		u, ok := s.releasePlan(mc, report)
		if !ok {
			return jobs.Job{}, fmt.Errorf("no newer release of remuda is known for this machine")
		}
		if command != u.Command {
			return jobs.Job{}, &StaleError{"the release changed since this was shown — look again"}
		}
		return s.Jobs.Start(mc, u.Title, u.Command), nil
	case what == "remuda":
		u, ok := s.deployPlan(mc, report)
		if !ok {
			return jobs.Job{}, fmt.Errorf("this remuda cannot be deployed there (a remote machine of the same OS and CPU is needed)")
		}
		if command != u.Command {
			return jobs.Job{}, &StaleError{"the update changed since it was shown — look at it again"}
		}
		return s.Jobs.Run(mc, u.Title, u.Command, func(say func(string)) error { return s.deploySelf(mc, say) }), nil
	}
	u, err := Plan(what, report)
	if err != nil {
		return jobs.Job{}, err
	}
	if command != u.Command {
		return jobs.Job{}, &StaleError{"the update changed since it was shown — look at it again"}
	}
	return s.Jobs.Start(mc, u.Title, u.run()), nil
}

// restartPlans offers a restart on its own for each agent with chats on the machine, for an agent that updated itself.
func restartPlans(snap *coreapi.Snapshot) []Update {
	if snap == nil {
		return nil
	}
	var out []Update
	for _, kind := range restart.Kinds("agents") {
		if u, n := restartPlan(kind, snap); n > 0 {
			out = append(out, u)
		}
	}
	return out
}

// restartPlan is the offer to restart one agent's chats; the panes it means are in the command text, so a Run on a stale offer is refused.
func restartPlan(kind string, snap *coreapi.Snapshot) (Update, int) {
	if restart.Kinds(kind) == nil {
		return Update{}, 0
	}
	ready, busy := restart.Chats(snap, []string{kind})
	var ids []string
	for _, p := range append(append([]coreapi.PaneInfo{}, ready...), busy...) {
		ids = append(ids, p.PaneID)
	}
	n := len(ids)
	title := restart.Title(kind)
	note := fmt.Sprintf("%d chat(s)", n)
	if len(busy) > 0 {
		note += fmt.Sprintf(", %d of them busy (those restart once they have settled for a while)", len(busy))
	}
	note += ". " + restartWords(kind) + fmt.Sprintf(" — for a %s that updated itself, or after `%s update` run by hand. A message half-typed in a chat's box is lost.", title, kind)
	cmd := "# in every " + title + " pane here (" + strings.Join(ids, ", ") + "), through remuda-core:\n" + restartCommand(kind, "<session>")
	return Update{What: "restart-" + kind, Title: "Restart " + title + " chats", Command: cmd, Note: note}, n
}

// restartCommand is what a restart types into a pane of the kind, for showing: the agent's own in-place restart
// when it has one, with the exit and resume it falls back to, else the exit and resume alone.
func restartCommand(kind, session string) string {
	leave := restart.Resume(kind, session) + " <with the model and the arguments it ran with>   (after its own " + restart.Exit(kind) + ")"
	if in := restart.InPlace(kind); in != "" {
		return in + "   (restarts in place, the session kept; without the command: " + leave + ")"
	}
	return leave
}

// restartWords says how a chat of the kind is restarted.
func restartWords(kind string) string {
	title := restart.Title(kind)
	leave := fmt.Sprintf("asked to leave and %s is started again in the same pane with the conversation resumed", title)
	if in := restart.InPlace(kind); in != "" {
		return fmt.Sprintf("Each is told `%s`, so %s restarts in place with the conversation kept; one without the command is %s", in, title, leave)
	}
	return "Each is " + leave
}

// deployPlan offers this very binary to a remote machine of the same OS and CPU whose remuda is behind or missing.
func (s *Service) deployPlan(mc *machines.Machine, rep *health.Report) (Update, bool) {
	if mc.Local() || rep == nil || rep.Arch == "" || rep.Arch != runtime.GOARCH {
		return Update{}, false
	}
	if (runtime.GOOS == "darwin") != strings.HasPrefix(rep.OS, "macOS") || mc.Windows() || strings.HasPrefix(rep.OS, "Windows") {
		return Update{}, false // a Windows machine gets the release's remuda.exe instead
	}
	me := s.Health.Version
	if me == "" || me == "dev" || rep.Remuda == me {
		return Update{}, false
	}
	if health.Newer(me, rep.Remuda) {
		return Update{}, false // that machine runs a newer remuda: this one would be a downgrade
	}
	have := rep.Remuda
	if have == "" {
		have = "not deployed"
	}
	return Update{What: "remuda", Title: "Deploy this remuda there", Command: "# this remuda binary → " + mc.Cfg.Host + ":~/.local/bin/remuda.new over the ssh connection, then there:\n" + deployScript,
		Note: have + " → " + me + ". The binary this page is served by is copied over your SSH, brings remuda-core there to the release it pins when one is installed, and its service is restarted; the page reconnects by itself."}, true
}

// deployScript installs the copied binary and restarts the service: the two steps a release download ends with too.
var deployScript = InstallScript + " && " + RestartScript

// releasePlan offers a newer GitHub release of remuda than the machine runs, the one serving this page included.
func (s *Service) releasePlan(mc *machines.Machine, rep *health.Report) (Update, bool) {
	if s.Scratch { // ~/.local/bin/remuda is the real instance's, and its service is the one a restart would take
		return Update{}, false
	}
	rel := s.Health.Release()
	if mc.Local() {
		return ReleaseUpdate(s.Health.Version, runtime.GOOS, runtime.GOARCH, rel, true)
	}
	if rep == nil {
		return Update{}, false
	}
	return ReleaseUpdate(rep.Remuda, rep.OS, rep.Arch, rel, false)
}

// deploySelf copies this binary to the machine and restarts the service.
func (s *Service) deploySelf(mc *machines.Machine, say func(string)) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	data, err := os.ReadFile(exe)
	if err != nil {
		return err
	}
	say(fmt.Sprintf("copying %s (%.1f MB) to %s:~/.local/bin/remuda.new…", exe, float64(len(data))/1048576, mc.Cfg.Host))
	conn, err := mc.RemoteConn()
	if err != nil {
		return err
	}
	if err := conn.Put(mc.Home()+"/.local/bin/remuda.new", data, 5*time.Minute); err != nil {
		return fmt.Errorf("copy: %w", err)
	}
	say("bringing remuda-core along, installing and restarting the service…")
	out, err := shell.Text(mc, deployScript, 10*time.Minute)
	if out != "" {
		say(strings.TrimSpace(out))
	}
	if err != nil {
		return err
	}
	// the job ends only once the new remuda answers, so the vitals read that follows finds the machine there
	say("waiting for remuda there…")
	for i := 0; i < 30; i++ {
		time.Sleep(time.Second)
		if out, err := shell.Text(mc, script.Health("http://127.0.0.1:7317"), 10*time.Second); err == nil && strings.Contains(out, `"ok":true`) {
			say("remuda there answers: " + strings.TrimSpace(out))
			return nil
		}
	}
	say("remuda there has not answered yet; the next vitals read will tell")
	return nil
}
