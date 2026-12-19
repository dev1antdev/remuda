package sessions

import (
	"fmt"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/watch"
)

// Placer is what making a place for an agent needs of herdr's client: a tab in a workspace, or a workspace on a folder.
type Placer interface {
	Starter
	WorkspaceCreate(cwd, label string) (*coreapi.WorkspaceCreateResult, error)
	TabCreate(workspaceID, label string) (*coreapi.TabCreateResult, error)
}

// Place is where an agent was started: its pane, its tab, its workspace, and whether the workspace was made for it.
type Place struct {
	Pane          string `json:"pane"`
	Tab           string `json:"tab"`
	Workspace     string `json:"workspace"`
	MadeWorkspace bool   `json:"made_workspace"`
}

// StartIn starts an agent in a folder: a new tab named tab of the folder's workspace when the snapshot has one, else a
// new workspace on the folder named workspace ("" names it after the folder); the place comes back with the agent's
// refusal when the tab is there but the agent is not.
func StartIn(client Placer, snap *coreapi.Snapshot, dir, workspace, tab, kind string, start Start) (Place, error) {
	if kind == "" || kind == "shell" || !KnownAgent(kind) {
		return Place{}, fmt.Errorf("an agent is required, not %q", kind)
	}
	var place Place
	if workspaceID := WorkspaceIn(snap, dir); workspaceID != "" {
		res, err := client.TabCreate(workspaceID, tab)
		if err != nil {
			return Place{}, err
		}
		place = Place{Pane: res.RootPane.PaneID, Tab: res.Tab.TabID, Workspace: workspaceID}
	} else {
		res, err := client.WorkspaceCreate(dir, workspace)
		if err != nil {
			return Place{}, err
		}
		place = Place{Pane: res.RootPane.PaneID, Tab: res.RootPane.TabID, Workspace: res.Workspace.WorkspaceID, MadeWorkspace: true}
	}
	if err := StartAgentWith(client, place.Pane, kind, start); err != nil {
		return place, fmt.Errorf("the tab is there, but the agent did not start: %w", err)
	}
	return place, nil
}

// WorkspaceIn is the id of the first workspace whose folder is dir, "" for none.
func WorkspaceIn(snap *coreapi.Snapshot, dir string) string {
	if snap == nil {
		return ""
	}
	for i := range snap.Workspaces {
		if snap.WorkspaceDir(&snap.Workspaces[i]) == dir {
			return snap.Workspaces[i].WorkspaceID
		}
	}
	return ""
}

// Launcher starts an agent in a folder of a machine and hands it a first prompt in the background: the schedules' door.
type Launcher struct {
	Machines *machines.Manager
	Watch    *watch.Watcher
	Input    *Input
	Notify   func(push.Payload)
}

// StartInFolder makes the place and starts the agent on the machine, then delivers the prompt once the agent is up;
// an undelivered prompt is a note to the person with the pane to open. delivered, when not nil, hears the first
// prompt's outcome once it is known (nil when the agent took it).
func (l *Launcher) StartInFolder(machineID, dir, label, kind string, start Start, prompt string, delivered func(error)) (Place, error) {
	mc, err := l.Machines.Get(machineID)
	if err != nil {
		return Place{}, err
	}
	client, _, err := mc.Ready()
	if err != nil {
		return Place{}, err
	}
	snap, _ := l.Watch.Snapshot(machineID)
	if WorkspaceIn(snap, dir) == "" {
		if named, ok := mc.Canonical(dir); ok {
			dir = named
		}
	}
	place, err := StartIn(client, snap, dir, "", label, kind, start)
	l.Watch.Refresh(mc)
	if err != nil {
		return place, err
	}
	if prompt != "" {
		go l.firstPrompt(client, events.PaneRef{Machine: machineID, Pane: place.Pane}, prompt, label, delivered)
	}
	return place, nil
}

func (l *Launcher) firstPrompt(client Prompter, ref events.PaneRef, prompt, label string, delivered func(error)) {
	err := l.Input.FirstPrompt(client, ref, prompt, FirstPromptTimeout)
	if delivered != nil {
		delivered(err)
	}
	if err == nil || l.Notify == nil {
		return
	}
	l.Notify(push.Payload{
		Machine: ref.Machine, Pane: ref.Pane, Kind: "schedule",
		Title:   "Schedule “" + label + "”: the prompt was not delivered",
		Body:    err.Error(),
		Tag:     "first|" + ref.Pane,
		Actions: []push.Action{{Action: "open", Title: "Open"}},
	})
}

// Close takes the place down through herdr, as the machine's last snapshot shows it (closePlace).
func (l *Launcher) Close(machineID string, place Place) error {
	mc, err := l.Machines.Get(machineID)
	if err != nil {
		return err
	}
	client, _, err := mc.Ready()
	if err != nil {
		return err
	}
	snap, _ := l.Watch.Snapshot(machineID)
	err = closePlace(client, snap, place)
	l.Watch.Refresh(mc)
	return err
}

// placeCloser is what taking a place down needs of herdr's client.
type placeCloser interface {
	WorkspaceClose(workspaceID string) error
	TabClose(tabID string) error
}

// closePlace takes down the workspace made for the agent, or its tab alone once the workspace holds another tab — the
// person's own, added meanwhile; nothing when the pane is gone already, and a refusal when its tab no longer holds it.
// Without a snapshot the place goes as it was made.
func closePlace(client placeCloser, snap *coreapi.Snapshot, place Place) error {
	if snap != nil {
		pane := snap.Pane(place.Pane)
		if pane == nil {
			return nil
		}
		if pane.TabID != place.Tab {
			return fmt.Errorf("tab %s no longer holds the agent's pane %s", place.Tab, place.Pane)
		}
		if place.MadeWorkspace && otherTabs(snap, place) {
			return client.TabClose(place.Tab)
		}
	}
	if place.MadeWorkspace {
		return client.WorkspaceClose(place.Workspace)
	}
	return client.TabClose(place.Tab)
}

// otherTabs says whether the place's workspace holds a tab beside the place's own.
func otherTabs(snap *coreapi.Snapshot, place Place) bool {
	for _, tab := range snap.Tabs {
		if tab.WorkspaceID == place.Workspace && tab.TabID != place.Tab {
			return true
		}
	}
	return false
}
