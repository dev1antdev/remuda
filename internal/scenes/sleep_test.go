package scenes

import (
	"strings"
	"testing"
	"time"
)

// A pane a sleep holds — one asleep by itself or in a workspace sleep — is never tidied; a plain shell beside it is.
func TestAHeldPaneIsNeverTidied(t *testing.T) {
	read := duskReadings()
	read.Asleep = func(machine, pane string) bool { return pane == "w1:p1" || pane == "w1:p2" }
	got := kinds(planPanes(Tidy{Shells: true, Idle: true, IdleHours: 8, Compact: true, CompactAt: 60}, "local", dusk(), atPrompt("w1:p2"), read, evening))
	if got != "compact w2:p4" {
		t.Fatalf("the plan: %s", got)
	}
	if why := staleWhy(Action{Kind: ActCloseShell, Machine: "local", Pane: "w1:p2"}, dusk(), read); why != "asleep" {
		t.Fatalf("staleWhy: %q", why)
	}
}

func TestATidyNeverClosesAPaneThatWentToSleepBeforeItsClose(t *testing.T) {
	local := &fakeMachine{id: "local", label: "This Mac", client: &fakeHerdr{atPrompt: []string{"w1:p2"}}, snap: dusk()}
	svc, states, _ := fleetOf(t, local)
	read := duskReadings()
	asleep := map[string]bool{}
	read.Asleep = func(machine, pane string) bool { return asleep[pane] }
	svc.Readings = read
	svc.Now = func() time.Time { return evening }
	_ = states

	// the pane is put to sleep by itself between the plan and the close: the close holds the pane, asks again, skips
	asleep["w1:p2"] = true
	_, state, note := svc.act(Action{Kind: ActCloseShell, Machine: "local", Pane: "w1:p2"}, "iPhone")
	if state != StateSkipped || note != "asleep" {
		t.Fatalf("a held pane's close: %s %q", state, note)
	}
	if calls := strings.Join(local.client.said(), "; "); strings.Contains(calls, "close w1:p2") {
		t.Fatalf("the held pane was closed: %s", calls)
	}
	// and when it is not held, the same action closes it
	delete(asleep, "w1:p2")
	if _, state, note := svc.act(Action{Kind: ActCloseShell, Machine: "local", Pane: "w1:p2"}, "iPhone"); state != StateDone {
		t.Fatalf("a free shell's close: %s %q", state, note)
	}
	if calls := strings.Join(local.client.said(), "; "); !strings.Contains(calls, "close w1:p2") {
		t.Fatalf("the free shell was not closed: %s", calls)
	}
}
