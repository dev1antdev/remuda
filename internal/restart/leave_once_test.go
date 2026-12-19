package restart

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

// exitingHerdr answers AgentExit once: it records the text and the deadline, then does what exit says.
type exitingHerdr struct {
	leavingHerdr
	exits   []string
	within  []time.Duration
	exitErr error
	leave   bool
}

func (f *exitingHerdr) AgentExit(target, text string, within time.Duration) error {
	f.exits = append(f.exits, text)
	f.within = append(f.within, within)
	if f.exitErr != nil {
		return f.exitErr
	}
	if f.leave {
		f.snap.Panes[0].Agent = ""
	}
	return nil
}

func TestLeaveOnceTypesOneExitAndNeverAKey(t *testing.T) {
	was := LeavePoll
	LeavePoll = time.Millisecond
	t.Cleanup(func() { LeavePoll = was })
	client := &exitingHerdr{leavingHerdr: leavingHerdr{snap: snapshot(agentPane("w1:p1", "claude", "/work/api")), lingers: true}, leave: true}
	var typed []string
	state, err := LeaveOnce(client, "w1:p1", "claude", func(text string) { typed = append(typed, text) })
	if err != nil || state != LeftShell {
		t.Fatalf("leave once: %v %v", state, err)
	}
	if len(client.exits) != 1 || client.exits[0] != "/exit" || client.within[0] != ExitWithin {
		t.Fatalf("exits %v, within %v", client.exits, client.within)
	}
	if len(typed) != 1 || typed[0] != "/exit" {
		t.Fatalf("typed %v", typed)
	}
	if len(client.keys) != 0 {
		t.Fatalf("keys pressed: %v", client.keys)
	}
}

func TestLeaveOnceSendsNothingElseWhenTheExitIsRefused(t *testing.T) {
	was := LeavePoll
	LeavePoll = time.Millisecond
	t.Cleanup(func() { LeavePoll = was })
	refused := &exitingHerdr{leavingHerdr: leavingHerdr{snap: snapshot(agentPane("w1:p1", "claude", "/work/api"))}, exitErr: &coreapi.Error{Code: "agent_blocked", Message: "asks something"}}
	var typed []string
	state, err := LeaveOnce(refused, "w1:p1", "claude", func(text string) { typed = append(typed, text) })
	if err == nil || state != LeftStill || len(refused.exits) != 1 || len(typed) != 0 || len(refused.keys) != 0 {
		t.Fatalf("refused: %v %v, exits %v, typed %v, keys %v", state, err, refused.exits, typed, refused.keys)
	}
	if !errors.Is(err, refused.exitErr) {
		t.Fatalf("the refusal is not kept: %v", err)
	}
}

func TestLeaveOnceRefusesAClientWithoutTheExit(t *testing.T) {
	client := &leavingHerdr{snap: snapshot(agentPane("w1:p1", "claude", "/work/api"))}
	state, err := LeaveOnce(client, "w1:p1", "claude", func(string) { t.Fatal("typed on a client that cannot exit once") })
	if err == nil || state != LeftStill || len(client.keys) != 0 {
		t.Fatalf("no exit capability: %v %v, keys %v", state, err, client.keys)
	}
	// a refusal before anything was typed: the idle sleep's untypedRefusals holds its code and takes the record off
	if !coreapi.IsCode(err, "agent_not_ready") || !strings.Contains(err.Error(), "this machine offers no single-attempt exit") {
		t.Fatalf("the refusal is not the untyped kind the idle sleep knows: %v", err)
	}
}
