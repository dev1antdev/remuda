package undo

import (
	"testing"

	"github.com/dev1antdev/remuda/internal/checkout"
)

// The undo's refusal names whoever holds the folder, an ending turn, or a machine that has not said yet.
func TestTheUndosRefusalIsWorded(t *testing.T) {
	for doing, want := range map[string]string{
		checkout.Working: "Claude Code is working in this folder: undo once it has stopped",
		checkout.Asking:  "Claude Code is working in this folder: undo once it has stopped",
		checkout.Ending:  "an agent is working in this folder: undo once it has stopped",
		checkout.NotSaid: "the machine has not said what its agents do yet: try again in a moment",
	} {
		s := &Service{Working: func(string, string) checkout.Holder {
			return checkout.Holder{Name: "Claude Code", Doing: doing}
		}}
		if got := s.working(Turn{Machine: "local", Dir: "/w/app"}); got != want {
			t.Errorf("%s: %q, want %q", doing, got, want)
		}
	}
}
