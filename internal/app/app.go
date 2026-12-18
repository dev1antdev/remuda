// Package app is remuda's composition root: it builds every service from
// the state dir and the flags, lists who hears which event, and serves
// until the context ends. Nothing here does work of its own.
package app

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/arena"
	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/awake"
	"github.com/dev1antdev/remuda/internal/away"
	"github.com/dev1antdev/remuda/internal/backup"
	"github.com/dev1antdev/remuda/internal/budget"
	"github.com/dev1antdev/remuda/internal/chat"
	"github.com/dev1antdev/remuda/internal/code"
	"github.com/dev1antdev/remuda/internal/complete"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/drift"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/feed"
	"github.com/dev1antdev/remuda/internal/ghissues"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/herdrollback"
	"github.com/dev1antdev/remuda/internal/icons"
	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/jobs"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/live"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notequeue"
	"github.com/dev1antdev/remuda/internal/notes"
	"github.com/dev1antdev/remuda/internal/opinion"
	"github.com/dev1antdev/remuda/internal/ports"
	"github.com/dev1antdev/remuda/internal/prefs"
	"github.com/dev1antdev/remuda/internal/preview"
	"github.com/dev1antdev/remuda/internal/progress"
	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/quick"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/recap"
	"github.com/dev1antdev/remuda/internal/recipes"
	"github.com/dev1antdev/remuda/internal/repos"
	"github.com/dev1antdev/remuda/internal/resources"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/roster"
	"github.com/dev1antdev/remuda/internal/said"
	"github.com/dev1antdev/remuda/internal/schedule"
	"github.com/dev1antdev/remuda/internal/scratch"
	"github.com/dev1antdev/remuda/internal/search"
	"github.com/dev1antdev/remuda/internal/sent"
	"github.com/dev1antdev/remuda/internal/server"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/setup"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/signin"
	"github.com/dev1antdev/remuda/internal/skillshare"
	"github.com/dev1antdev/remuda/internal/sleep"
	"github.com/dev1antdev/remuda/internal/state"
	"github.com/dev1antdev/remuda/internal/subagents"
	"github.com/dev1antdev/remuda/internal/timelapse"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/triggers"
	"github.com/dev1antdev/remuda/internal/tsnetx"
	"github.com/dev1antdev/remuda/internal/updates"
	"github.com/dev1antdev/remuda/internal/usage"
	"github.com/dev1antdev/remuda/internal/watch"
	"github.com/dev1antdev/remuda/internal/watchdog"
	"github.com/dev1antdev/remuda/internal/worktrees"
	"github.com/dev1antdev/remuda/web"
)

// Options is what the server needs to know: the flags, the state dir and the token main already has.
type Options struct {
	Dir           string // the state dir
	Token         string
	ShowSignIn    bool // print the sign-in link: a first run, or a person at the terminal
	Addr          string
	HerdrBin      string
	Socket        string
	CodePort      int
	Tailscale     bool
	TailscaleName string
	AuthKey       string // TS_AUTHKEY
	VersionCheck  bool
	Version       string
	Door          bool // place the agents' door files here and on every remote (off for a scratch instance)
	Server        bool // serve the page only: the host is no machine of the fleet, its remuda-core neither needed nor kept
	Record        bool // record the agents' timelapses (off for a scratch instance: the real one records)
	HerdrStops    bool // stop herdr's server on a machine moved to remuda-core at the person's press (never a scratch instance: herdr there is the real one's)
	Scratch       bool // a second instance beside the real one (REMUDA_STATE_DIR set): it never offers the release
}

// Run builds remuda and serves until ctx ends.
func Run(ctx context.Context, o Options) error {
	// a cockpit on a port skillshare's dashboards are opened on would share that origin with a dashboard: the browser
	// keeps a cookie by host, not by port, and a worker by origin (internal/skillshare)
	if skillshare.CockpitPortInRange(o.Addr) {
		return fmt.Errorf("this cockpit cannot listen on %s: the ports of %d–%d are kept for skillshare's dashboards", o.Addr, skillshare.CockpitPorts()[0], skillshare.CockpitPorts()[len(skillshare.CockpitPorts())-1])
	}
	if o.Server {
		log.Print("serving the page only (-server): this machine is none of the cockpit's; its remuda-core is neither asked nor kept")
	} else {
		log.Print("speaking remuda-core on every machine: herdr is neither asked nor kept")
	}
	ui, err := web.Assets()
	if err != nil {
		return fmt.Errorf("ui assets: %w", err)
	}
	// the state dir is held while served, and only one remuda serves it: a second one would run the schedules, the
	// queue and the backups twice
	if release, err := state.Hold(o.Dir); err != nil {
		return err
	} else {
		defer release()
	}
	// the person's tasks live in Jira now: the list this remuda kept is removed, once, before anything reads the dir
	dropTaskList(o.Dir)

	bus := events.NewBus()
	keys, err := auth.OpenKeys(o.Dir)
	if err != nil {
		return err
	}
	// the door: every machine's agents read the roster and a recap here with an agent's key, the machine's own when it still passes
	var door *machines.Door
	if o.Door {
		door = &machines.Door{LocalPort: auth.PortOf(o.Addr), Key: func(machine, name, have string) (string, error) {
			if rec, ok := keys.Check(have); ok && rec.Machine == machine {
				return have, nil
			}
			key, _, err := keys.Mint(machine, name)
			return key, err
		}}
	} else {
		log.Print("the agents' door stays closed: no agent-key / agent-url files are placed here or on a remote machine (-door opens it)")
	}
	fleet := machines.NewManager(o.Dir, door, o.Server) // every machine through its remuda-core
	fleet.SetMovedHerdr("", o.Socket)                   // herdr, on PATH, stays for the move off it at the person's press
	fleet.SetServer(o.Server)
	defer fleet.Close()
	if local, err := fleet.Get(machines.LocalID); err == nil && o.Door && !o.Server {
		if err := auth.EnsureDoor(o.Dir, keys, local.ID(), local.Label(), auth.LoopbackURL(o.Addr)); err != nil {
			log.Printf("WARNING: %v; the agents on this machine cannot reach the tasks", err)
		}
	}
	pushSvc, err := push.New(o.Dir)
	if err != nil {
		return fmt.Errorf("push: %w", err)
	}
	devices, err := auth.OpenDevices(o.Dir)
	if err != nil {
		return err
	}
	activity := feed.New(o.Dir)
	watcher := watch.New(fleet, bus)
	shells := scratch.Open(o.Dir) // the floating terminal's shell on each machine
	ownWorkspace := func(machineID, workspaceID string) bool {
		return shells.Is(machineID, workspaceID) || shells.Ended(machineID, workspaceID)
	}
	ownMark := func(machineID, paneID string) *bool { // nil for a pane the last snapshot does not know
		pane, _ := watcher.Pane(machineID, paneID)
		if pane == nil {
			return nil
		}
		return new(ownWorkspace(machineID, pane.WorkspaceID))
	}
	activity.Own = ownMark
	// what the last snapshot says of a request's pane: the page's hint alone, never a deletion
	activity.Standing = func(machineID, paneID string) feed.Standing {
		mc, err := fleet.Get(machineID)
		if err != nil {
			return feed.Standing{}
		}
		if state, _ := mc.State(); state != machines.StateConnected {
			return feed.Standing{InFleet: true}
		}
		snap, err := watcher.Snapshot(machineID)
		if snap == nil || err != nil {
			return feed.Standing{InFleet: true}
		}
		pane := snap.Pane(paneID)
		if pane == nil {
			return feed.Standing{InFleet: true, Seen: true}
		}
		return feed.Standing{InFleet: true, Seen: true, Open: true, Asking: pane.AgentStatus == coreapi.StatusBlocked, Unknown: pane.Agent != "" && pane.AgentStatus == coreapi.StatusUnknown}
	}
	// asked of the core itself before a request is cleared: the mirror a snapshot is built from may lag
	activity.StillAsks = func(machineID, paneID string) bool {
		if _, err := fleet.Get(machineID); err != nil {
			return false
		}
		_, client, _, err := fleet.Ready(machineID)
		if err != nil {
			return true
		}
		return feed.StillAsksOf(client.AgentNow(paneID))
	}
	chats := &chat.Service{Machines: fleet, Watch: watcher}
	var srv *server.Server // named here: the live hub fingerprints the roster as the server serves it
	hub := live.New(live.Inputs{
		Fingerprint: func() string { return srv.RosterETag() },
		Version:     chats.ConversationVersion,
		Remote:      func(id string) bool { mc, err := fleet.Get(id); return err == nil && !mc.Local() },
	})
	noteQueue := notequeue.Open(o.Dir)
	noteQueue.OnChange = hub.QueueChanged
	defer hub.Close()
	defer pushSvc.Sockets.Close() // the Mac app's alert stream ends with "remuda is stopping", as the page's events do
	pushSvc.OnAlert = func(p push.Payload) {
		activity.Add(feed.Entry{Kind: p.Kind, Machine: p.Machine, Pane: p.Pane, Title: p.Title, Body: p.Body, Worked: p.Worked})
		hub.RosterChanged() // the bell's dot rides on the roster
	}
	// a muted workspace: the pane's folder from the watcher's last snapshot, for the push service's silence check
	pushSvc.Folder = func(machineID, paneID string) string {
		pane, snap := watcher.Pane(machineID, paneID)
		if pane == nil {
			return ""
		}
		ws := snap.Workspace(pane.WorkspaceID)
		if ws == nil {
			return ""
		}
		return snap.WorkspaceDir(ws)
	}
	// a question push carries the dialog's choices as buttons, read off the pane's screen as the push goes out
	pushSvc.Question = func(machineID, paneID string) (push.Asked, bool) {
		_, client, _, err := fleet.Ready(machineID)
		if err != nil {
			return push.Asked{}, false
		}
		screen, err := client.PaneRead(paneID)
		if err != nil {
			return push.Asked{}, false
		}
		q, ok := chat.ParseQuestion(screen)
		if !ok {
			return push.Asked{}, false
		}
		return push.Asked{Text: q.Text, Choices: q.Choices(), Key: chat.DialogKey(q.Text)}, true
	}
	tracker := radar.New(o.Dir, chats.LastWriteOf)
	defer tracker.Flush()
	// a finish looked at through remuda is no push, and one already out comes down; a withdrawal moves the roster,
	// which lists it for the pages to close
	tracker.OnSeen = pushSvc.Seen
	pushSvc.Looked = tracker.Looked
	pushSvc.OnWithdraw = hub.RosterChanged
	issues := jira.New(o.Dir)
	issues.OnChange = hub.RosterChanged // an issue read from the site moves the chips on the page
	// the issue keys a conversation names, read only once the person set a Jira site
	issueKeys := func(machineID, paneID string) []string {
		if !issues.Configured() {
			return nil
		}
		return jira.KeysIn(chats.Texts(machineID, paneID, 40))
	}
	sayings := said.New(said.Inputs{Version: chats.SessionVersion, Answer: chats.LastAnswer, Link: chats.PullRequest, Keys: issueKeys}, bus)
	requests := prstatus.New(func(machineID string) (shell.Shell, bool) {
		mc, err := fleet.Get(machineID)
		if err != nil {
			return nil, false
		}
		return mc, true
	})
	requests.OnState = func(e events.PullRequestState) { events.Publish(bus, e) }
	requests.OnChange = hub.RosterChanged // a read begun or ended moves an open hover card's freshness at once
	// a repository's issues, read and written through gh on the machine of one of its checkouts, as the person
	githubIssues := ghissues.New(func(machineID string) (ghissues.Host, error) {
		mc, err := fleet.Get(machineID)
		if err != nil {
			return nil, err
		}
		return mc, nil
	})
	events.Subscribe(bus, func(e events.MachineRemoved) { githubIssues.Forget(e.Machine) })
	// how many subagents each Claude Code pane's live conversation runs, read while a page reads the roster, for the sidebar's tree
	subagentCounts := subagents.New(chats.RecentSubagents, func(machineID string) bool {
		_, _, _, err := fleet.Ready(machineID)
		return err == nil
	})
	subagentCounts.OnChange = hub.RosterChanged
	reviews := review.New(o.Dir)
	// the agents' turns as timelapses: a working pane's screen read every few seconds over its machine's herdr, the
	// turn written once it ends; the turns still going are written as stopped when remuda stops
	recorder := timelapse.Open(o.Dir, timelapse.Inputs{
		Screen: func(machineID, paneID string) (string, error) {
			_, client, _, err := fleet.Ready(machineID)
			if err != nil {
				return "", err
			}
			screen, err := client.PaneScreen(paneID)
			return screen.Text, err
		},
		Folder: func(machineID, dir string, ws *coreapi.WorkspaceInfo) string {
			return roster.FolderOf(ws.Worktree, reviews.Root(machineID, dir), dir)
		},
		Own: ownWorkspace,
	})
	defer recorder.Close()
	if !o.Record {
		recorder.Scratch()
		log.Print("the agents' timelapses are left to the real instance: this one records none (-record records)")
	}
	// every agent turn in a git folder, kept so the person can undo it: a checkpoint at its start and at its rest
	turns := turnUndo(o.Dir, fleet, watcher, o.Record)
	defer turns.Tracker.Close()
	// a second opinion's reviewer, once it has answered, has its tab closed when the opinion asked for that
	opinions := opinion.NewService(o.Dir)
	opinions.Read = func(op opinion.Opinion) (opinion.Reply, bool) {
		mc, err := fleet.Get(op.Machine)
		if err != nil {
			return opinion.Reply{}, false
		}
		if conv, err := chats.Open(mc, op.Pane, "", "", true); err == nil && conv.Path != "" {
			if turns, err := conv.Turns(); err == nil {
				if reply, ok := opinion.Answered(turns, op); ok {
					return reply, true
				}
			}
		}
		return opinion.Request(mc, mc.Transcripts, op)
	}
	opinions.Close = func(machineID, tabID, paneID string) error {
		mc, client, _, err := fleet.Ready(machineID)
		if err != nil {
			return err
		}
		if snap, _ := watcher.Snapshot(machineID); snap != nil {
			if pane := snap.Pane(paneID); pane == nil || pane.TabID != tabID {
				return fmt.Errorf("tab %s no longer holds the reviewer's pane %s", tabID, paneID)
			}
		}
		defer watcher.Refresh(mc)
		return client.TabClose(tabID)
	}
	// a rejected folder whose agent answers that it is ready again: the review notes it, the person is told; a second
	// opinion's reviewer is read by the opinions themselves (OnStatus, Observe), by its request, and never counts here
	sayings.OnAnswer = func(machineID, paneID, text string) {
		if opinions.Reviewer(machineID, paneID) {
			return
		}
		pane, snap := watcher.Pane(machineID, paneID)
		if pane == nil {
			return
		}
		ws := snap.Workspace(pane.WorkspaceID)
		if ws == nil {
			return
		}
		if dir := snap.WorkspaceDir(ws); dir != "" && reviews.OnAnswer(machineID, dir, text, time.Now()) {
			pushSvc.Notify(review.ReadyNotice(machineID, paneID, ws.Label, text))
		}
	}
	meter := usage.NewTracker()
	usageDays := usage.OpenBook(o.Dir)
	events.Subscribe(bus, func(e events.MachineRemoved) { usageDays.Forget(e.Machine) })
	budgets := budget.New(o.Dir, func() []shell.Host {
		var hosts []shell.Host
		for _, mc := range fleet.List() {
			if state, _ := mc.State(); state == machines.StateConnected {
				hosts = append(hosts, mc)
			}
		}
		return hosts
	}, pushSvc.Notify)
	input := sessions.NewInput(fleet, watcher)
	health.PinnedCode = setup.CodeVersion
	health.PinnedCore = setup.CoreVersion
	health.PinnedSkillshare = setup.SkillshareVersion
	vitals := health.New(o.Dir, fleet, o.Version, o.VersionCheck)
	events.Subscribe(bus, func(e events.MachineRemoved) { vitals.Forget(e.Machine) })
	// Claude Code's sign-in on each machine, read with the vitals: warned of three days before it ends, a day before, once ended
	signins := signin.New(o.Dir)
	signins.Notify = pushSvc.Notify
	vitals.OnRead = signinWarnings(signins, fleet)
	runner := jobs.New(bus)
	restarter := restart.New(fleet)
	restarter.Open(o.Dir) // the chats an update booked for after it restarts remuda are not lost with it
	restarter.Later = func(mc *machines.Machine, title string, fn func(say func(string)) error) {
		runner.Run(mc, title, "", fn)
	}
	restarter.Lock = input.Hold
	// the chats a reboot stops: remembered here, offered back as one Resume, noted in the activity when they return
	restarter.Memory = restart.OpenMemory(o.Dir)
	restarter.Memory.Core = fleet.Core // a chat remembered in herdr, on a fleet moved to remuda-core, is offered to carry on there
	answered := meter.Answered         // the model "as last used", by the session the meter read
	restarter.Answered = answered
	restarter.Memory.Answered = answered
	restarter.Memory.Note = func(machineID, title, body string) {
		activity.Add(feed.Entry{Kind: "recover", Machine: machineID, Title: title, Body: body})
		hub.RosterChanged()
	}
	// what the restarts type by themselves is a quiet activity row too, like anything a device sends
	restarter.Typed = func(machineID, paneID, text string) {
		activity.Add(sent.Entry(sent.Remuda, text, false, machineID, paneID, watcher.WorkspaceLabel(machineID, paneID)))
	}
	// the sleep record and the restart memory's word of it are set before anything observes a snapshot: a pane's sleep
	// state read while it is still nil would be taken for awake
	updater := &updates.Service{Health: vitals, Jobs: runner, Restart: restarter, Watch: watcher, Machines: fleet, Scratch: o.Scratch}
	sleeps := sleeper(o.Dir, bus, fleet, watcher, runner, input, restarter, updater, activity, answered, hub.RosterChanged)
	// the agents' subscription windows: read off every machine, warned of at 80 % and the limit, the agents stopped on
	// one noted, and the person's bookings to continue them said when due
	planLimits := limits.New(o.Dir)
	planLimits.Notify = pushSvc.Notify
	planLimits.Changed = hub.RosterChanged
	planLimits.Check = func(machineID, paneID string) (limits.Hit, bool) {
		at, text, ok := chats.RateLimited(machineID, paneID)
		return limits.Hit{At: at, Text: text}, ok
	}
	planLimits.Pane = func(machineID, paneID string) (limits.Place, bool) {
		pane, snap := watcher.Pane(machineID, paneID)
		if pane == nil {
			return limits.Place{}, false
		}
		place := limits.Place{Agent: pane.Agent, Status: pane.AgentStatus, Workspace: snap.WorkspaceLabel(pane.WorkspaceID)}
		if pane.AgentSession != nil {
			place.Session = pane.AgentSession.Value
		}
		return place, true
	}
	planLimits.Submit = func(machineID, paneID, text string) error {
		_, client, _, err := fleet.Ready(machineID)
		if err != nil {
			return err
		}
		if err := input.SubmitToAgent(client, events.PaneRef{Machine: machineID, Pane: paneID}, text); err != nil {
			return err
		}
		place, _ := planLimits.Pane(machineID, paneID)
		activity.Add(sent.Entry(sent.Remuda, text, false, machineID, paneID, place.Workspace))
		return nil
	}
	// the machines kept awake while their agents work: the hold is let go before the fleet's masters close
	hostname, _ := os.Hostname()
	keepAwake := awake.New(o.Dir, func(id string) (shell.Host, bool) {
		mc, err := fleet.Get(id)
		if err != nil {
			return nil, false
		}
		return mc, true
	}, awake.ShellHolder{Dir: o.Dir, Name: strings.TrimSuffix(hostname, ".local")})
	defer keepAwake.Close()
	fleet.SetBeforeRemove(func(id string, _ *machines.Machine) { keepAwake.Forget(id) }) // its inhibitor let go while the machine is still reachable
	// the cockpit's state dir copied to a machine of the fleet the person picked, nightly and on demand
	backups := backup.Open(o.Dir, hostname, o.Version)
	backups.Target = func(id string) (backup.Target, error) {
		mc, err := fleet.Get(id)
		if err != nil {
			return nil, err
		}
		if mc.Local() {
			if o.Server {
				return nil, errors.New("this remuda serves the page only: a copy on its own disk would die with it; pick another machine in Settings › Backups")
			}
			return mc, nil // a file written here needs no herdr
		}
		if _, _, _, err := fleet.Ready(id); err != nil {
			return nil, fmt.Errorf("%s is not connected: %w", mc.Label(), err)
		}
		return mc, nil
	}
	backups.Notify = func(title, body string) {
		pushSvc.Broadcast(push.Payload{Kind: "backup", Title: title, Body: body, Tag: "backup"})
	}
	recaps := &recap.Service{Chat: chats}
	schedules := schedule.New(o.Dir, input.SubmitToFolder, pushSvc.Broadcast)
	cookbook := recipes.New(o.Dir)
	retiring := retirements(cookbook, schedules, fleet, watcher, meter, vitals)
	scouts := &sessions.Launcher{Machines: fleet, Watch: watcher, Input: input, Notify: pushSvc.Broadcast}
	// a start the plan window holds is offered on the other vendor, and run once when the person takes it
	// a start the plan window holds is offered on the other vendor, and run once when the person takes it
	planLimits.Lacks = func(machine, agent string) bool {
		r := vitals.Report(machine)
		return r != nil && !r.Has(agent)
	}
	planLimits.ModelFor = cookbook.ModelFor
	planLimits.Run = func(off limits.Offer) (string, error) {
		switch off.Kind {
		case limits.OfferSchedule:
			ran, err := schedules.RunAs(off.Schedule, schedule.Swap{Agent: off.To, Model: off.Model})
			if err != nil {
				return "", err
			}
			return fmt.Sprintf("“%s” %s", ran.Label, ran.LastResult), nil
		}
		return "", errors.New("an offer of no known kind")
	}
	schedules.Agents = schedule.Agents{
		Start: func(s schedule.Schedule, delivered func(error)) (schedule.Started, error) {
			start, err := s.Start()
			if err != nil {
				return schedule.Started{}, err
			}
			place, err := scouts.StartInFolder(s.Machine, s.Dir, s.Label, s.Agent, start, s.Prompt, delivered)
			if err != nil && place.Tab != "" {
				// the tab made for an agent that did not start is taken down with it: a schedule every ten minutes
				// would leave a tab each time
				_ = scouts.Close(s.Machine, place)
			}
			return schedule.Started{Pane: place.Pane, Tab: place.Tab, Workspace: place.Workspace, MadeWorkspace: place.MadeWorkspace}, err
		},
		Close: func(run schedule.Started) error {
			return scouts.Close(run.Machine, sessions.Place{Pane: run.Pane, Tab: run.Tab, Workspace: run.Workspace, MadeWorkspace: run.MadeWorkspace})
		},
		Exists: func(machine string) bool {
			_, err := fleet.Get(machine)
			return err == nil
		},
		Answer: func(machine, pane string) string {
			answer, _ := chats.LastAnswer(machine, pane)
			return answer
		},
		Denied: func(machine, pane string) transcript.Denials { return chats.Denied(machine, pane, "") },
		Spent:  chats.RunSpent,
		Windows: func(machine string) bool {
			mc, err := fleet.Get(machine)
			return err == nil && mc.Windows()
		},
		Hold: func(s schedule.Schedule) string { return planLimits.HeldWhy(s.Machine, s.Agent) },
		Offer: func(s schedule.Schedule, why string) {
			planLimits.OfferInstead(limits.Offer{Kind: limits.OfferSchedule, Schedule: s.ID, Title: s.Label, Machine: s.Machine}, s.Agent, s.Machine, s.Dir, why)
		},
		Status: func(machine, pane string) string {
			info, snap := watcher.Pane(machine, pane)
			switch {
			case snap == nil:
				return ""
			case info == nil || info.Agent == "":
				return events.Gone
			}
			return info.AgentStatus
		},
	}

	// the sweep that puts an idle Claude Code to sleep by itself, its workspace left awake
	idleSleep(sleeps, fleet, watcher, tracker, chats, planLimits, schedules)

	progressStore := progress.Open(o.Dir)

	// who hears what
	events.Subscribe(bus, func(e events.Snapshot) { tracker.Observe(e.Machine, e.Snap, e.At) })
	events.Subscribe(bus, func(e events.Snapshot) {
		if mc, err := fleet.Get(e.Machine); err == nil {
			reviews.RefreshBadges(mc, e.Snap.WorkspaceDirs())
			meter.ObserveSnapshot(mc.ID(), mc.Transcripts, e.Snap)
		}
	})
	events.Subscribe(bus, func(e events.Snapshot) { sayings.Observe(e.Machine, e.Snap) })
	events.Subscribe(bus, func(e events.Snapshot) { subagentCounts.Observe(e.Machine, e.Snap) })
	events.Subscribe(bus, func(e events.Snapshot) { recorder.Observe(e.Machine, e.Snap, e.At) })
	events.Subscribe(bus, func(e events.MachineRemoved) { recorder.Forget(e.Machine) })
	events.Subscribe(bus, func(e events.Snapshot) { turns.Tracker.Observe(e.Machine, e.Snap, e.At, e.First) })
	events.Subscribe(bus, func(e events.MachineRemoved) { turns.Tracker.Forget(e.Machine) })
	events.Subscribe(bus, func(e events.Snapshot) {
		planLimits.Observe(e.Machine, e.Snap)
		if mc, err := fleet.Get(e.Machine); err == nil {
			planLimits.Refresh(mc, mc.Label())
		}
	})
	events.Subscribe(bus, restarter.Observe)
	events.Subscribe(bus, restarter.OnSnapshot)
	events.Subscribe(bus, func(e events.Snapshot) { progressStore.Observe(e.Machine, e.Snap, e.First) })
	events.Subscribe(bus, func(e events.Snapshot) { hub.RosterChanged() })
	events.Subscribe(bus, func(e events.MachineRemoved) {
		tracker.Forget(e.Machine)
		sayings.Forget(e.Machine)
		progressStore.Forget(e.Machine)
		hub.RosterChanged()
		requests.Forget(e.Machine)
		restarter.Memory.Forget(e.Machine)
		planLimits.Forget(e.Machine)
		opinions.ForgetMachine(e.Machine)
		subagentCounts.Forget(e.Machine)
		signins.Forget(e.Machine)
	})
	events.Subscribe(bus, opinions.OnStatus)
	events.Subscribe(bus, opinions.Observe)
	events.Subscribe(bus, pushSvc.OnStatus)
	events.Subscribe(bus, sayings.OnStatus)
	events.Subscribe(bus, subagentCounts.OnStatus)
	events.Subscribe(bus, planLimits.OnStatus)
	events.Subscribe(bus, requests.OnNamed)
	events.Subscribe(bus, requests.OnStatus)
	events.Subscribe(bus, restarter.OnStatus)
	events.Subscribe(bus, schedules.OnStatus)
	events.Subscribe(bus, func(e events.PaneStatus) { hub.PaneChanged(e.Pane.Machine, e.Pane.Pane) })
	events.Subscribe(bus, func(e events.JobDone) {
		if mc, err := fleet.Get(e.Machine); err == nil {
			mc.RetryCore() // the job may have installed the remuda-core a machine was connected without
			vitals.Refresh(mc)
		}
		hub.RosterChanged()
	})
	events.Subscribe(bus, func(e events.Snapshot) { keepAwake.Observe(e.Machine, awake.Working(e.Snap)) })
	events.Subscribe(bus, func(e events.MachineRemoved) { keepAwake.Forget(e.Machine) })
	events.Subscribe(bus, func(e events.MachineRemoved) { shells.Forget(e.Machine) })
	sceneSet := sceneRunner(o.Dir, cookbook, fleet, watcher, input, tracker, turns.Tracker, meter, shells, sleeps.Store.HoldsPane, pushSvc.Notify, activity)
	schedules.Scenes = sceneSchedules(sceneSet)

	// a remote that stays unreachable, and one that answers again: the machines publish every move, the tracker says when it matters
	absent := away.New(away.AwayAfter, func(n away.Notice) {
		title, body := away.Words(n)
		pushSvc.Notify(push.Payload{Machine: n.Machine, Kind: "machine", Title: title, Body: body, Tag: "machine|" + n.Machine})
	})
	fleet.OnState(func(id, label, state, reason string) {
		events.Publish(bus, events.MachineState{Machine: id, Label: label, State: state, Reason: reason})
	})
	events.Subscribe(bus, func(e events.MachineState) { absent.Observe(e.Machine, e.Label, e.State, e.Reason) })
	events.Subscribe(bus, func(e events.MachineState) {
		if mc, err := fleet.Get(e.Machine); err == nil && e.State == machines.StateConnected {
			go vitals.Refresh(mc) // a machine back, or following the remuda-core installed there by hand: its ⓘ reads it afresh
		}
	})
	events.Subscribe(bus, func(e events.MachineRemoved) { absent.Forget(e.Machine) })
	events.Subscribe(bus, func(e events.MachineRemoved) { meter.ForgetMachine(e.Machine) })
	absentDone := make(chan struct{})
	defer close(absentDone)
	go absent.Run(30*time.Second, absentDone)

	// what the panes print: herdr watches each pane's rows on the machine's event stream, the triggers say what a
	// match means — a dev server offered as a preview, failed tests a push, the person's own rules their action
	paneTriggers := triggers.New(o.Dir)
	paneTriggers.Notify = pushSvc.Notify
	paneTriggers.Muted = pushSvc.Muted
	paneTriggers.Feed = func(machineID, paneID, title, body string) {
		activity.Add(feed.Entry{Kind: "trigger", Machine: machineID, Pane: paneID, Title: title, Body: body})
		hub.RosterChanged()
	}
	// someone looking at a pane's terminal through this remuda sees its tests fail: no push for it
	paneTriggers.Viewed = func(machineID, paneID string) bool {
		_, _, attach, err := fleet.Ready(machineID)
		pane, _ := watcher.Pane(machineID, paneID)
		return err == nil && pane != nil && attach.Viewers(pane.TerminalID) > 0
	}
	// a dev server is offered only once the previews find its port listening; srv is set before any match comes
	paneTriggers.Listening = func(machineID string, port int) (string, bool) { return srv.Listening(machineID, port) }
	paneTriggers.Changed = hub.RosterChanged
	paneTriggers.Resubscribe = watcher.Resubscribe
	watcher.Outputs = func(machine string, snap *coreapi.Snapshot, standing []watch.Output) []watch.Output {
		return paneTriggers.Watches(machine, snap, standing)
	}
	watcher.Refused = paneTriggers.Refused
	events.Subscribe(bus, paneTriggers.Observe)
	events.Subscribe(bus, paneTriggers.OnMatch)
	events.Subscribe(bus, func(e events.MachineRemoved) { paneTriggers.Forget(e.Machine) })

	// the loops
	watcher.Start()
	vitals.Start(15 * time.Minute)
	go watchdog.New(watchdog.Inputs{
		Episodes: tracker.Episodes,
		Pane: func(machineID, paneID string) (watchdog.PaneInfo, bool) {
			pane, snap := watcher.Pane(machineID, paneID)
			if pane == nil {
				return watchdog.PaneInfo{}, false
			}
			return watchdog.PaneInfo{Title: pane.DisplayTitle(), Workspace: snap.WorkspaceLabel(pane.WorkspaceID), Agent: pane.AgentName()}, true
		},
		LastWrite: chats.LastWriteOfPane,
		LastTools: chats.LastToolCalls,
		Note:      tracker.SetAlert,
		Notify:    pushSvc.Notify,
	}).Run(time.Minute)
	go schedules.Loop()
	go sleeps.IdleLoop(sleep.IdleEvery, ctx.Done())
	go hub.Run(ctx)
	go budgets.Loop(5 * time.Minute)
	go planLimits.Loop(30*time.Second, ctx.Done())
	go backups.Loop(time.Minute, ctx.Done())
	go recorder.Loop(ctx.Done()) // a working pane's screen at the recorder's own pace, between the stream's snapshots
	// the checkouts of one repository changing the same files, read a minute apart against the main branch
	radarOfCollisions := collisionRadar(o.Dir, fleet, watcher, reviews, sayings, requests, pushSvc, hub.RosterChanged)
	go radarOfCollisions.Loop(ctx.Done())
	events.Subscribe(bus, func(e events.MachineRemoved) { radarOfCollisions.Forget(e.Machine) })
	go turns.Tracker.Loop(ctx.Done())

	fleetSetup := &drift.Service{Fleet: fleet, Health: vitals, Updates: updater, Dirs: func(machineID string) []string {
		if snap, _ := watcher.Snapshot(machineID); snap != nil {
			return snap.WorkspaceDirs()
		}
		return nil
	}}
	events.Subscribe(bus, func(e events.MachineRemoved) { fleetSetup.Forget(e.Machine) })
	projectSettings := repos.Open(o.Dir) // each repository's worktree defaults, setup script and run actions
	events.Subscribe(bus, func(e events.MachineRemoved) { projectSettings.Forget(e.Machine) })
	creations := worktrees.NewCreations() // the worktrees made in the background, shown on the roster until done
	creations.OnChange = hub.RosterChanged
	events.Subscribe(bus, func(e events.MachineRemoved) { creations.Forget(e.Machine) })
	herdr := herdrStillThere(fleet)
	holding := holderOf(fleet, watcher, turns.Tracker, herdr)
	repoSync := repositories(o.Dir, fleet, watcher, reviews, holding, ownWorkspace)
	gitOps, stage := gitWrites(holding), stageWrites(holding, holderSeen(fleet, watcher, turns.Tracker))
	events.Subscribe(bus, func(e events.MachineRemoved) { repoSync.Forget(e.Machine, true) })
	arenas := &arena.Service{Store: arena.Open(o.Dir), Machines: fleet, Watch: watcher, Input: input, Notify: pushSvc.Notify, Dir: o.Dir,
		ModelOf: func(machineID, paneID string) string {
			d, _ := meter.Display(machineID, paneID)
			return d.Name
		}}
	srv = &server.Server{
		Machines:    fleet,
		Watch:       watcher,
		Input:       input,
		Chat:        chats,
		Updates:     updater,
		Push:        pushSvc,
		Feed:        activity,
		Said:        sayings,
		PRs:         requests,
		Recap:       recaps,
		Radar:       tracker,
		Usage:       meter,
		UsageDays:   usageDays,
		Budgets:     budgets,
		Health:      vitals,
		HerdrMayRun: herdr,
		Review:      reviews,
		Schedules:   schedules,
		Quick:       quick.New(o.Dir),
		Recipes:     cookbook,
		Retire:      retiring,
		Prefs:       prefs.New(o.Dir),
		Code:        code.New(o.CodePort),
		Complete:    complete.New(),
		Guard:       auth.NewGuard(o.Token, devices, keys),
		Keys:        keys,
		UI:          ui,
		Live:        hub,
		Awake:       keepAwake,
		Icons:       icons.New(o.Dir),
		Notes:       notes.Open(o.Dir),
		NoteQueue:   noteQueue,
		Progress:    progressStore,
		Arena:       arenas,
		Limits:      planLimits,
		Scratch:     shells,
		Jira:        issues,
		Backup:      backups,
		SelfPort:    auth.PortOf(o.Addr),
		SearchIndex: searchIndex(o.Dir, o.Scratch),
		Opinions:    opinions,
		Subagents:   subagentCounts,
		Timelapse:   recorder,
		Triggers:    paneTriggers,
		Drift:       fleetSetup,

		Collisions: radarOfCollisions,
		Undo:       turns,
		GitOps:     gitOps,
		Stage:      stage,
		Scenes:     sceneSet,
		Repos:      projectSettings,
		Creations:  creations,
		Sleep:      sleeps,
		Issues:     githubIssues,
		Sync:       repoSync,
		HerdrStops: o.HerdrStops,
	}
	previews := &preview.Service{Allow: srv.Guard.SignedIn, IdleAfter: 30 * time.Minute, Listen: preview.LoopbackListen(o.Addr)}
	previews.Reserved = skillshare.Reserved()
	srv.Previews = previews
	defer previews.Shutdown()
	events.Subscribe(bus, func(e events.MachineRemoved) { previews.CloseMachine(e.Machine) })
	// skillshare's own dashboard: started at the person's press, opened as a preview on a cockpit port kept for the
	// machine, framed only by this page (internal/skillshare)
	srv.Skillshare = &skillshare.Service{
		Port:    skillshare.DefaultPort,
		Ports:   skillshare.CockpitPorts(),
		Ledger:  skillshare.LedgerPath(),
		PerHost: !o.Tailscale,
		Allow:   srv.Guard.SignedIn,
		Listen:  func(port int, host string) (net.Listener, string, error) { return previews.Listen(port, host) },
	}
	defer srv.Skillshare.Shutdown()
	events.Subscribe(bus, func(e events.MachineRemoved) { srv.Skillshare.CloseMachine(e.Machine) })
	// the ports the workspaces' processes listen on, read while a page reads the roster, quicker while the status bar shows
	listening := ports.New(srv.PortTargets, srv.PreviewSkip)
	listening.OnChange = hub.RosterChanged
	srv.Ports = listening
	go listening.Loop(ctx.Done())
	events.Subscribe(bus, func(e events.MachineRemoved) { listening.Forget(e.Machine) })
	// what the machines' terminals weigh on them: one process table a read, each pane's shell as remuda-core names it
	srv.Resources = resources.New(resources.Inputs{
		Panes: func(machineID string) []resources.Pane {
			snap, _ := watcher.Snapshot(machineID)
			if snap == nil {
				return nil
			}
			out := make([]resources.Pane, 0, len(snap.Panes))
			for _, pane := range snap.Panes {
				out = append(out, resources.Pane{ID: pane.PaneID, Workspace: pane.WorkspaceID})
			}
			return out
		},
		ShellPID: func(machineID, paneID string) (int, error) {
			_, client, _, err := fleet.Ready(machineID)
			if err != nil {
				return 0, err
			}
			return client.PaneShellPID(paneID)
		},
	})
	events.Subscribe(bus, func(e events.MachineRemoved) { srv.Resources.Forget(e.Machine) })
	if o.Tailscale {
		var node *tsnetx.Node
		srv.Tailscale = func() tsnetx.Status { return node.Status() } // set before the handler is handed out
		previews.Listen = tailnetPreviews(func() *tsnetx.Node { return node })
		node = tsnetx.Start(o.Dir, o.TailscaleName, o.AuthKey, srv.Handler())
		defer node.Close()
	}
	log.Printf("remuda %s listening on http://%s", o.Version, o.Addr)
	// the sign-in link goes to a person at a terminal or into the first run's log, never the service's log at every restart
	if o.ShowSignIn {
		log.Printf("sign in with the token from `remuda -print-token`, or open:")
		log.Printf("  http://%s/?token=%s", o.Addr, o.Token)
	} else {
		log.Printf("sign in with the token from `remuda -print-token`")
	}
	return server.ListenAndServe(ctx, o.Addr, srv.Handler())
}

// tailnetPreviews opens a preview on a port of the tailnet node's own, over TLS on its name
func tailnetPreviews(node func() *tsnetx.Node) func(port int, host string) (net.Listener, string, error) {
	return func(port int, _ string) (net.Listener, string, error) {
		n := node()
		if n == nil {
			return nil, "", preview.ErrNotReady
		}
		ln, url, err := n.ListenTLS(port)
		if errors.Is(err, tsnetx.ErrNotRunning) {
			return nil, "", preview.ErrNotReady
		}
		return ln, url, err
	}
}

// herdrStillThere asks herdr's own status on the machine at this very moment, on the endpoint its stop and the move's
// recovery use: its agents may hold a checkout there until its server is stopped at the person's press, and a check
// that cannot tell holds too. The vitals say the same for the page, but a probe a quarter of an hour old is no proof
// at the moment a write is pressed.
// searchIndex is the local machine's conversation-search index: none for a scratch instance, so a second remuda
// beside the real one never copies the person's conversations into a folder of its own.
func searchIndex(dir string, scratch bool) string {
	if scratch {
		return ""
	}
	return search.IndexPath(dir)
}

func herdrStillThere(fleet *machines.Manager) func(machineID string) string {
	return func(machineID string) string {
		mc, err := fleet.Get(machineID)
		if err != nil {
			return herdrUnseen
		}
		bin, socket := mc.MovedHerdr()
		running, err := herdrollback.Serving(mc, bin, socket)
		if err != nil || running {
			return herdrUnseen
		}
		return ""
	}
}
