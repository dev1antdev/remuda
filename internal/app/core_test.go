package app

import (
	"testing"

	"github.com/dev1antdev/remuda/internal/checkout"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/watch"
)

// A checkout write waits first for herdr's agents while its server still runs on that machine — they are not the ones
// this remuda sees — and a machine it has not read yet says so rather than "nobody works".
func TestHolderOfPutsHerdrFirstAndSaysWhenNothingIsKnown(t *testing.T) {
	fleet := machines.NewManagerWith(t.TempDir(), nil, false, &corefake.API{}, &corefake.Terminals{})
	t.Cleanup(fleet.Close)
	watcher := watch.New(fleet, events.NewBus())
	holding := holderOf(fleet, watcher, nil, func(machineID string) string {
		if machineID == machines.LocalID {
			return herdrUnseen
		}
		return ""
	})
	if got := holding(machines.LocalID, checkout.Place{Top: "/w/app"}); got.Name != herdrUnseen || got.Doing != checkout.Working {
		t.Errorf("a machine whose herdr still runs: %+v", got)
	}
	if got := holding("gog", checkout.Place{Top: "/w/app"}); got.Doing != checkout.NotSaid {
		t.Errorf("a machine with no snapshot: %+v", got)
	}
}
