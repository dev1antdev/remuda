package app

import (
	"errors"
	"log"
	"time"

	"github.com/dev1antdev/remuda/internal/chat"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/feed"
	"github.com/dev1antdev/remuda/internal/jobs"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/schedule"
	"github.com/dev1antdev/remuda/internal/sent"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/sleep"
	"github.com/dev1antdev/remuda/internal/updates"
	"github.com/dev1antdev/remuda/internal/watch"
)

// sleeper is the workspaces put to sleep and woken: its record is the restart memory's word that a sleeping pane is
// neither stopped by a reboot nor closed, the chats a reboot stopped are resumed by themselves when the person said
// so, a workspace that slept in herdr offers its agents to the memory once the fleet is on remuda-core, and a closed
// workspace or a removed machine takes its record with it.
func sleeper(dir string, bus *events.Bus, fleet *machines.Manager, watcher *watch.Watcher, runner *jobs.Runner, input *sessions.Input, restarter *restart.Restarter, updater *updates.Service, activity *feed.Service, answered func(machineID, paneID, session string) string, changed func()) *sleep.Service {
	store := sleep.Open(dir)
	service := &sleep.Service{Store: store, Watch: watcher, Jobs: runner, Lock: input.Hold}
	service.Typed = func(machineID, paneID, text string, keys bool) {
		activity.Add(sent.Entry(sent.Remuda, text, keys, machineID, paneID, watcher.WorkspaceLabel(machineID, paneID)))
	}
	service.Answered = answered
	service.Note = func(machineID, title, body string) {
		activity.Add(feed.Entry{Kind: "recover", Machine: machineID, Title: title, Body: body})
		changed()
	}
	restarter.Memory.Asleep = store.Holds
	// a workspace that slept in herdr has its agents carried on through Resume after restart once the fleet is on remuda-core
	store.Core = fleet.Core
	restarter.Memory.Sleepers, restarter.Memory.Woken = store.SleptInHerdr, store.Woke
	restarter.Memory.OnStopped = func(machineID string) {
		if !store.Settings().ResumeAutomatically {
			return
		}
		mc, err := fleet.Get(machineID)
		if err != nil {
			return
		}
		if _, err := updater.AutoRecoverChats(mc); err != nil {
			log.Printf("resume the chats stopped on %s by themselves: %v", mc.Label(), err)
		}
	}
	events.Subscribe(bus, func(e events.Snapshot) {
		if store.Observe(e) {
			changed()
		}
	})
	events.Subscribe(bus, func(e events.MachineRemoved) { store.Forget(e.Machine) })
	return service
}

// idleSleep wires the sweep that puts an idle Claude Code to sleep by itself: the fleet, the watcher's snapshots and
// the radar's reading of each agent, the person's viewers through this remuda, the plan limits and the schedules,
// the conversation's background work and the input box read off the pane's screen.
func idleSleep(service *sleep.Service, fleet *machines.Manager, watcher *watch.Watcher, tracker *radar.Tracker, chats *chat.Service, planLimits *limits.Service, schedules *schedule.Store) {
	service.Idle = sleep.Idle{
		Machines: fleet.List,
		Snapshot: func(machineID string) *coreapi.Snapshot {
			snap, err := watcher.Snapshot(machineID)
			if err != nil {
				return nil
			}
			return snap
		},
		Rest: func(machineID string, p *coreapi.PaneInfo) sleep.Rest {
			d := tracker.Display(machineID, p)
			r := sleep.Rest{State: d.State, LookedAt: tracker.LookedAt(machineID, p.PaneID)}
			if d.LastActive > 0 {
				r.LastWork = time.UnixMilli(d.LastActive)
			}
			return r
		},
		Viewers: func(machineID, terminalID string) int {
			_, _, attach, err := fleet.Ready(machineID)
			if err != nil {
				return 1 // not known: attended
			}
			return attach.Viewers(terminalID)
		},
		Limited: func(machineID, paneID string) bool {
			return planLimits.PaneOf(machineID, paneID) != nil
		},
		Scheduled: func(machineID, dir, paneID string) bool {
			for _, sc := range schedules.List() {
				if !sc.Enabled {
					continue
				}
				if (sc.Kind == schedule.KindPrompt || sc.Kind == "") && sc.Machine == machineID && sc.Dir == dir {
					return true
				}
				if sc.LastPane != nil && sc.LastPane.Machine == machineID && sc.LastPane.Pane == paneID {
					return true
				}
			}
			return false
		},
		Background: func(machineID, paneID string) (string, error) {
			return chats.Background(machineID, paneID, time.Now())
		},
		Draft: func(machineID, paneID string) (bool, error) {
			_, client, _, err := fleet.Ready(machineID)
			if err != nil {
				return false, err
			}
			screen, err := client.PaneScreen(paneID)
			if err != nil {
				return false, err
			}
			draft, ok := chat.ParseDraft(screen.Text)
			if !ok {
				return false, errors.New("its input box could not be read")
			}
			return draft, nil
		},
	}
}
