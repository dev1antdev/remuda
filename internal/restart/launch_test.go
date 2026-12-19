package restart

import (
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/sessions"
)

type fakeLooker struct {
	snap *coreapi.Snapshot
	err  error
}

func (f fakeLooker) SessionSnapshot() (*coreapi.Snapshot, error) { return f.snap, f.err }

func paneWithArgs(kind string, args ...string) coreapi.PaneInfo {
	return coreapi.PaneInfo{PaneID: "w1:p1", Agent: kind, AgentStatus: "idle", AgentArgs: args}
}

func TestSameModelTreatsAFamilyAliasAsItsFamily(t *testing.T) {
	cases := []struct {
		started, answered string
		want              bool
	}{
		{"opus", "claude-opus-5-5", true},
		{"opus[1m]", "claude-opus-5-5", true},
		{"sonnet", "claude-opus-5-5", false},
		{"opusplan", "claude-opus-5-5", true},
		{"gpt-6.1-sol", "gpt-6.1-sol", true},
		{"sonnet", "claude-sonnet-5-5", true},
		{"haiku", "claude-opus-5-5", false},
	}
	for _, c := range cases {
		if got := sameModel(c.started, c.answered); got != c.want {
			t.Errorf("sameModel(%q, %q) = %v, want %v", c.started, c.answered, got, c.want)
		}
	}
}

func TestLaunchOfTakesTheModelAsLastUsed(t *testing.T) {
	cases := []struct {
		args     []string
		answered string
		model    string
		started  string
	}{
		{[]string{"--model", "sonnet"}, "claude-opus-5-5", "claude-opus-5-5", "sonnet"},
		{[]string{"--model", "opus[1m]"}, "claude-opus-5-5", "opus[1m]", ""},
		{[]string{"--permission-mode", "plan"}, "claude-opus-5-5", "", ""},
		{[]string{"--model", "sonnet"}, "", "sonnet", ""},
		{[]string{"--model", "sonnet"}, "-x", "sonnet", ""},
	}
	for _, c := range cases {
		p := paneWithArgs("claude", c.args...)
		l := LaunchOf(&p, c.answered)
		if l == nil {
			t.Fatalf("%q: nil launch", c.args)
		}
		if l.Model != c.model || l.StartedOn != c.started {
			t.Errorf("%q answered %q: model %q started %q, want %q %q", c.args, c.answered, l.Model, l.StartedOn, c.model, c.started)
		}
	}
	p := paneWithArgs("claude")
	if l := LaunchOf(&p, "claude-opus-5-5"); l != nil {
		t.Errorf("nil AgentArgs: %+v", l)
	}
	g := paneWithArgs("gemini", "--model", "x")
	if l := LaunchOf(&g, ""); l != nil {
		t.Errorf("a kind without a table: %+v", l)
	}
}

func TestNotCarriedAndSwitchedWords(t *testing.T) {
	if got := NotCarried("claude", nil); got != "its model and arguments were not recorded: Claude Code's defaults apply" {
		t.Errorf("nil launch: %q", got)
	}
	if got := NotCarried("claude", &sessions.Launch{Model: "opus", Args: []string{"--verbose"}}); got != "" {
		t.Errorf("all carried: %q", got)
	}
	l := &sessions.Launch{Dropped: []string{"--debug"}}
	if got := NotCarried("claude", l); got != "not carried: --debug" {
		t.Errorf("one dropped: %q", got)
	}
	l.LeftOut = true
	if got := NotCarried("claude", l); got != "not carried: --debug; its other arguments were left out too" {
		t.Errorf("others left out: %q", got)
	}
	if got := Switched(nil); got != "" {
		t.Errorf("nil switched: %q", got)
	}
	if got := Switched(&sessions.Launch{Model: "sonnet"}); got != "" {
		t.Errorf("not switched: %q", got)
	}
	if got := Switched(&sessions.Launch{Model: "claude-opus-5-5", StartedOn: "sonnet"}); got != "on claude-opus-5-5, which it last answered on (started with --model sonnet)" {
		t.Errorf("switched: %q", got)
	}
}

func TestResumeLineShowsTheWholeCommand(t *testing.T) {
	l := &sessions.Launch{Model: "opus[1m]", Args: []string{"--permission-mode", "plan"}}
	if got := ResumeLine("claude", "s1", l); got != "claude --resume s1 --model 'opus[1m]' --permission-mode plan" {
		t.Errorf("claude line: %q", got)
	}
	if got := ResumeLine("claude", "s1", nil); got != "claude --resume s1" {
		t.Errorf("bare claude line: %q", got)
	}
	if got := ResumeLine("codex", "s1", &sessions.Launch{Model: "gpt-6.1-sol"}); got != "codex resume s1 --model gpt-6.1-sol" {
		t.Errorf("codex line: %q", got)
	}
}

func TestConfirmTakesOneFreshLookForTheKindAndSession(t *testing.T) {
	was := ConfirmWithin
	ConfirmWithin = 0
	t.Cleanup(func() { ConfirmWithin = was })
	const want = "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d"
	const other = "11111111-2222-4333-8444-555555555555"
	pane := func(agent, sid string) coreapi.PaneInfo {
		p := coreapi.PaneInfo{PaneID: "w1:p1", Agent: agent}
		if sid != "" {
			p.AgentSession = &coreapi.AgentSession{Kind: "id", Value: sid}
		}
		return p
	}
	if err := Confirm(fakeLooker{snap: snapshot(pane("claude", want))}, "w1:p1", "claude", want); err != nil {
		t.Errorf("same session: %v", err)
	}
	if err := Confirm(fakeLooker{snap: snapshot(pane("claude", ""))}, "w1:p1", "claude", want); err != nil {
		t.Errorf("session not read yet: %v", err)
	}
	err := Confirm(fakeLooker{snap: snapshot(pane("claude", other))}, "w1:p1", "claude", want)
	var o *OtherSession
	if !errors.As(err, &o) || o.Session != other || o.Wanted != want {
		t.Errorf("another session: %v", err)
	}
	if err := Confirm(fakeLooker{snap: snapshot(shellPane("w1:p1", "/work"))}, "w1:p1", "claude", want); err == nil {
		t.Error("shell: confirmed")
	}
	if err := Confirm(fakeLooker{snap: snapshot()}, "w1:p1", "claude", want); err == nil {
		t.Error("gone: confirmed")
	}
	if err := Confirm(fakeLooker{err: errors.New("down")}, "w1:p1", "claude", want); !errors.Is(err, ErrUnasked) {
		t.Errorf("look error: %v", err)
	}
	if err := Confirm(fakeLooker{snap: snapshot(pane("codex", want))}, "w1:p1", "claude", want); err == nil ||
		!strings.Contains(err.Error(), "left right after it started") {
		t.Errorf("another agent: %v", err)
	}
}

// TestMain sets ConfirmWithin to zero so resume tests do not wait the real grace.
func TestMain(m *testing.M) {
	ConfirmWithin = 0
	os.Exit(m.Run())
}
