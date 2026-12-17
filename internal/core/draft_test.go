package core_test

import (
	"context"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/core"
	"github.com/dev1antdev/remuda/internal/core/coretest"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// While remuda-core holds a prompt for the person's draft in the terminal, and a restart waits for it, the person's
// keys go at once; the pane's prompts follow the draft in the order they were sent, and the restart after them.
func TestKeysPassAPromptHeldForAPersonsDraftAndARestartWaitingForIt(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)

	person := typing(t, client, pane, "draft")

	in, ref := sessions.NewInput(nil, nil), events.PaneRef{Machine: "local", Pane: pane}
	first, second := make(chan error, 1), make(chan error, 1)
	go func() { first <- in.Submit(adapter, ref, "first") }()
	time.Sleep(300 * time.Millisecond)
	go func() { second <- in.Submit(adapter, ref, "second") }()
	select {
	case err := <-first:
		t.Fatalf("a prompt went over the person's draft: %v", err)
	case <-time.After(time.Second):
	}

	restart, held := in.Hold(ref.Machine, ref.Pane), make(chan struct{})
	go func() { restart.Lock(); close(held) }()
	start := time.Now()
	if err := in.SendKeys(adapter, ref, []string{"esc"}); err != nil {
		t.Fatal(err)
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("Esc waited %s behind a prompt the core held and a restart waiting for it", took)
	}
	select {
	case <-held:
		t.Fatal("a restart went ahead of a prompt the core held")
	case <-time.After(300 * time.Millisecond):
	}

	if _, err := person.Write([]byte("\x15")); err != nil { // Ctrl-U: the person clears the draft, and no turn starts
		t.Fatal(err)
	}
	select {
	case <-held:
		restart.Unlock()
	case <-time.After(20 * time.Second):
		t.Fatal("the restart never took the pane once the prompt before it went")
	}
	for _, sent := range []chan error{first, second} {
		select {
		case err := <-sent:
			if err != nil {
				t.Fatal(err)
			}
		case <-time.After(20 * time.Second):
			t.Fatal("the prompts never went once the person cleared the draft")
		}
	}
	screenSays(t, adapter, pane, "got: second")
	screen, _ := adapter.PaneRead(pane)
	if one, two := strings.Index(screen, "got: first"), strings.Index(screen, "got: second"); one < 0 || one > two || strings.Contains(screen, "draft") {
		t.Fatalf("not first then second, the draft cleared:\n%s", screen)
	}
}

// typing is a person in the terminal of the pane, who has typed text there and not sent it yet.
func typing(t *testing.T, client *core.Client, pane, text string) *core.Stream {
	t.Helper()
	person, err := client.Attach(context.Background(), core.AttachParams{Terminal: pane, Cols: 80, Rows: 24, KeepSize: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { person.Close() })
	go func() { _, _ = io.Copy(io.Discard, person) }()
	if _, err := person.Write([]byte(text)); err != nil {
		t.Fatal(err)
	}
	return person
}

// waitFor is the answer on sent, within the time a prompt held for a draft may take.
func waitFor(t *testing.T, sent chan error) error {
	t.Helper()
	select {
	case err := <-sent:
		return err
	case <-time.After(30 * time.Second):
		t.Fatal("the prompt never came back")
		return nil
	}
}

// A prompt waiting for the person's draft goes to the agent when the person sends the draft and so starts a turn: a
// message to the agent at work, after the draft, never refused as though the agent had gone.
func TestAPromptWaitingForADraftGoesWhenThePersonSendsIt(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	person := typing(t, client, pane, "slow")
	in, ref := sessions.NewInput(nil, nil), events.PaneRef{Machine: "local", Pane: pane}
	sent := make(chan error, 1)
	go func() { sent <- in.Submit(adapter, ref, "after the draft") }()
	time.Sleep(time.Second)
	if _, err := person.Write([]byte("\r")); err != nil {
		t.Fatal(err)
	}
	if err := waitFor(t, sent); err != nil {
		t.Fatalf("a prompt behind a draft the person sent: %v", err)
	}
	screenSays(t, adapter, pane, "got: after the draft")
	screen, _ := adapter.PaneRead(pane)
	if draft, prompt := strings.Index(screen, "got: slow"), strings.Index(screen, "got: after the draft"); draft < 0 || draft > prompt {
		t.Fatalf("not the draft, then the prompt:\n%s", screen)
	}
}

// A prompt whose agent leaves the terminal while it waits for the person's draft sends nothing, and the same delivery
// tried again never reaches the agent started in its place, nor the shell between them.
func TestAPromptNeverReachesWhatReplacedItsAgent(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	if hello, err := client.Hello(context.Background()); err != nil || !hello.Has("send_foreground") {
		t.Skip("this remuda-core does not check the agent as it types (send_foreground), and would type the prompt into the shell")
	}
	person := typing(t, client, pane, "draft")
	delivery := sessions.NewInput(nil, nil).Deliver(adapter, events.PaneRef{Machine: "local", Pane: pane}, "echo typed-past-its-agent")
	sent := make(chan error, 1)
	go func() { sent <- delivery.Try() }()
	time.Sleep(time.Second)
	if _, err := person.Write([]byte("\x03")); err != nil { // Ctrl-C: the agent goes, its shell takes the terminal
		t.Fatal(err)
	}
	if err := waitFor(t, sent); !coreapi.IsCode(err, "agent_left") && !coreapi.IsCode(err, "agent_not_ready") {
		t.Fatalf("a prompt whose agent left as it waited: %v", err)
	}
	startStandIn(t, adapter, pane)
	if err := delivery.Try(); !coreapi.IsCode(err, "agent_left") {
		t.Fatalf("the delivery tried again on the agent started in its place: %v", err)
	}
	time.Sleep(500 * time.Millisecond)
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "typed-past-its-agent") {
		t.Fatalf("the prompt reached the shell or the new agent:\n%s", screen)
	}
}

// A first prompt the agent refused while it asked something, tried again once another agent took the pane, is
// agent_left: the task never reaches the agent started in its place.
func TestADeliveryAfterAQuestionNeverReachesAReplacement(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	person := typing(t, client, pane, "ask\r")
	eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusBlocked })
	delivery := sessions.NewInput(nil, nil).Deliver(adapter, events.PaneRef{Machine: "local", Pane: pane}, "the old task")
	if err := delivery.Try(); !coreapi.IsCode(err, "agent_blocked") {
		t.Fatalf("a prompt to an agent asking something: %v", err)
	}
	if _, err := person.Write([]byte("\x03")); err != nil {
		t.Fatal(err)
	}
	startStandIn(t, adapter, pane)
	if err := delivery.Try(); !coreapi.IsCode(err, "agent_left") {
		t.Fatalf("the first prompt tried again on the agent started in its place: %v", err)
	}
	time.Sleep(500 * time.Millisecond)
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "got: the old task") {
		t.Fatalf("the new agent got the old task:\n%s", screen)
	}
}

// A prompt for an agent at rest (a restart's exit, a sleep's) is refused untyped when the person's own draft starts a
// turn while it waits, the agent idle or done when it was looked at: only the person's message goes to a turn.
func TestARestartsExitNeverGoesToATurnThePersonStarted(t *testing.T) {
	for _, from := range []string{coreapi.StatusIdle, coreapi.StatusDone} {
		t.Run(from, func(t *testing.T) { exitBehindATurn(t, from) })
	}
}

func exitBehindATurn(t *testing.T, from string) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	person := typing(t, client, pane, "")
	if from == coreapi.StatusDone {
		if _, err := person.Write([]byte("finish\r")); err != nil {
			t.Fatal(err)
		}
		eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusDone })
	}
	if _, err := person.Write([]byte("slow")); err != nil {
		t.Fatal(err)
	}
	sent := make(chan error, 1)
	go func() { sent <- adapter.AgentPrompt(pane, "exit-while-it-works") }()
	time.Sleep(time.Second)
	if _, err := person.Write([]byte("\r")); err != nil {
		t.Fatal(err)
	}
	// at work by then, or, from done, a core whose `if` names idle and working alone: nothing sent either way
	if err := waitFor(t, sent); !coreapi.IsCode(err, "agent_working") && !coreapi.IsCode(err, "invalid_request") {
		t.Fatalf("a prompt for an agent at rest, behind a turn the person started: %v", err)
	}
	eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusIdle })
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "exit-while-it-works") {
		t.Fatalf("the prompt went to the turn:\n%s", screen)
	}
}

// AgentExit asks an idle Claude Code to leave once, through the same gate as a prompt: the exit pasted, the shell
// back (the stand-in Claude Code that answers /exit, the one the core lifecycle tests use).
func TestAgentExitAsksAnIdleAgentToLeave(t *testing.T) {
	core.LiftPromptGate(t)
	coretest.StandInClaude(t, "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d")
	client := coretest.Server(t).Client(t)
	adapter := adapterOf(t, client, core.AdapterHooks{})
	eventually(t, adapter, func(*coreapi.Snapshot) bool { return true })
	made, err := adapter.WorkspaceCreate(t.TempDir(), "")
	if err != nil {
		t.Fatal(err)
	}
	pane := made.RootPane.PaneID
	startStandIn(t, adapter, pane)
	if err := adapter.AgentExit(pane, "/exit", 10*time.Second); err != nil {
		t.Fatal(err)
	}
	eventually(t, adapter, func(s *coreapi.Snapshot) bool {
		p := s.Pane(pane)
		return p != nil && p.Agent == ""
	})
}

// A start's terminal.send names the shell's pid as the program it is for: one that took the terminal meanwhile has
// the text refused, nothing pasted into it.
func TestASendIsRefusedWhenAnotherProgramTookTheTerminal(t *testing.T) {
	core.LiftPromptGate(t)
	client := coretest.Server(t).Client(t)
	adapter := adapterOf(t, client, core.AdapterHooks{})
	eventually(t, adapter, func(*coreapi.Snapshot) bool { return true })
	made, err := adapter.WorkspaceCreate(t.TempDir(), "")
	if err != nil {
		t.Fatal(err)
	}
	pane := made.RootPane.PaneID
	var shellPID int
	for start := time.Now(); time.Since(start) < 10*time.Second; time.Sleep(50 * time.Millisecond) {
		if pid, err := adapter.PaneShellPID(pane); err == nil && pid != 0 {
			shellPID = pid
			break
		}
	}
	if shellPID == 0 {
		t.Fatal("the shell's pid was never read")
	}
	if err := adapter.PaneSendText(pane, "sleep 4\n"); err != nil {
		t.Fatal(err)
	}
	for start := time.Now(); time.Since(start) < 10*time.Second; time.Sleep(50 * time.Millisecond) {
		if at, err := adapter.PaneAtPrompt(pane); err == nil && !at {
			break
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := client.Send(ctx, pane, "echo typed-past-the-shell", shellPID); err == nil {
		t.Fatal("a send under the shell's pid went into the program that took the front")
	}
	time.Sleep(time.Second)
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "typed-past-the-shell") {
		t.Fatalf("the guarded send reached the program in front:\n%s", screen)
	}
}

// AgentExit for an agent at work sends nothing.
func TestAgentExitRefusesAnAgentAtWork(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	typing(t, client, pane, "slow\r")
	eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusWorking })
	if err := adapter.AgentExit(pane, "/exit", 10*time.Second); !coreapi.IsCode(err, "agent_working") {
		t.Fatalf("an exit for an agent at work: %v", err)
	}
	eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusIdle })
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "/exit") {
		t.Fatalf("the exit reached its screen:\n%s", screen)
	}
}

// An exit the core holds for the person's fresh draft is withdrawn by AgentExit's deadline: once the person clears
// the draft, no exit is pasted and the agent stands where it was.
func TestAnExitHeldForAPersonsDraftIsWithdrawnByItsDeadline(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	person := typing(t, client, pane, "draft")
	if err := adapter.AgentExit(pane, "/exit", 2*time.Second); err == nil {
		t.Fatal("an exit held for a person's draft came back as sent")
	}
	// the person clears the draft: a send the core still held would go now
	if _, err := person.Write([]byte("\x15")); err != nil {
		t.Fatal(err)
	}
	time.Sleep(2 * time.Second)
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "/exit") {
		t.Fatalf("the exit went once the draft was cleared:\n%s", screen)
	}
	if snap, _ := adapter.SessionSnapshot(); snap.Pane(pane) == nil || snap.Pane(pane).Agent != "claude" {
		t.Fatalf("the agent left on an exit its deadline withdrew: %+v", snap.Pane(pane))
	}
}

// A prompt for an agent at rest finds the agent at work and sends nothing.
func TestAPromptForAnAgentAtRestWaitsOutItsTurn(t *testing.T) {
	core.LiftPromptGate(t)
	client, adapter, pane := idleAgent(t)
	typing(t, client, pane, "slow\r")
	eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusWorking })
	if err := adapter.AgentPrompt(pane, "exit-at-work"); !coreapi.IsCode(err, "agent_working") {
		t.Fatalf("a prompt for an agent at rest, to one at work: %v", err)
	}
	eventually(t, adapter, func(s *coreapi.Snapshot) bool { return s.Pane(pane).AgentStatus == coreapi.StatusIdle })
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "exit-at-work") {
		t.Fatalf("the prompt went to the turn:\n%s", screen)
	}
}
