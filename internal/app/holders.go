package app

import (
	"path/filepath"

	"github.com/dev1antdev/remuda/internal/checkout"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/undo"
	"github.com/dev1antdev/remuda/internal/watch"
)

// WhoHolds is who holds a checkout on a machine, as every writer of one asks it: checkout.HolderIn over the watcher's
// snapshot and the turns still ending, with herdr's unseen agents standing first while its server still runs there.
type WhoHolds func(machineID string, at checkout.Place) checkout.Holder

// holderOf is WhoHolds with herdr: a machine whose herdr server still runs may have agents this remuda does not see, so
// a write waits for them as for an agent at work.
func holderOf(fleet *machines.Manager, watcher *watch.Watcher, turns *undo.Tracker, herdr func(machineID string) string) WhoHolds {
	seen := holderSeen(fleet, watcher, turns)
	return func(machineID string, at checkout.Place) checkout.Holder {
		if reason := herdr(machineID); reason != "" {
			return checkout.Holder{Name: reason, Doing: checkout.Working}
		}
		return seen(machineID, at)
	}
}

// holderSeen is WhoHolds without herdr: what this remuda itself sees of the agents.
func holderSeen(fleet *machines.Manager, watcher *watch.Watcher, turns *undo.Tracker) WhoHolds {
	return func(machineID string, at checkout.Place) checkout.Holder {
		snap, _ := watcher.Snapshot(machineID)
		style := rpath.Style{}
		if mc, err := fleet.Get(machineID); err == nil {
			style = mc.Paths()
		}
		going := func(dir string) bool { return turns != nil && turns.Going(machineID, dir) }
		return checkout.HolderIn(snap, style, at, func(dir string) string { return realOn(machineID, dir) }, going)
	}
}

// realOn is a folder of this machine with its links resolved, as git names a checkout's top (/tmp is /private/tmp on a
// Mac); another machine's folder as it is.
func realOn(machineID, dir string) string {
	if machineID == "local" && dir != "" {
		if real, err := filepath.EvalSymlinks(dir); err == nil {
			return real
		}
	}
	return dir
}
