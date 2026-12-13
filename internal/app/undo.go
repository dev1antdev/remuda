package app

import (
	"github.com/dev1antdev/remuda/internal/checkout"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/undo"
	"github.com/dev1antdev/remuda/internal/watch"
)

// turnUndo is the agents' turns kept to be undone: a checkpoint of the folder at each turn's start and end over the
// machine's shell, and the undo itself, refused while an agent works in the folder as the watcher last saw it.
func turnUndo(dir string, fleet *machines.Manager, watcher *watch.Watcher, record bool) *undo.Service {
	connected := func(machineID string) (*machines.Machine, error) {
		mc, _, _, err := fleet.Ready(machineID)
		return mc, err
	}
	store := undo.OpenStore(dir)
	tracker := undo.NewTracker(store, undo.Inputs{Host: func(machineID string) (shell.Host, error) {
		mc, err := connected(machineID)
		if err != nil {
			return nil, err
		}
		return mc, nil
	}})
	if !record {
		tracker.Scratch()
	}
	return &undo.Service{
		Store:   store,
		Tracker: tracker,
		Host: func(machineID string) (undo.Host, error) {
			mc, err := connected(machineID)
			if err != nil {
				return nil, err
			}
			return mc, nil
		},
		Working: func(machineID, folder string) checkout.Holder {
			return holderOf(fleet, watcher, tracker, herdrStillThere(fleet))(machineID, checkout.Place{Top: folder})
		},
	}
}
