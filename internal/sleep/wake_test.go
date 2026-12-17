package sleep

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// asleep is a workspace's record as a sleep left it, its agents in these panes.
func asleep(agents ...Agent) Workspace {
	return Workspace{Name: "api", Dir: "/work/api", At: time.Now(), Agents: agents}
}

func sleeper(pane, tab, kind, session string) Agent {
	return Agent{Pane: pane, Tab: tab, Kind: kind, Session: session, Dir: "/work/api"}
}

func noChecks(Agent) error { return nil }

func TestWakeResumesEachAgentInItsShellAndSaysWhatStaysAsleep(t *testing.T) {
	w := asleep(
		sleeper("w1:p1", "w1:t1", "claude", sidA),                                   // its shell is free: resumed there
		sleeper("w1:p2", "w1:t1", "codex", sidB),                                    // its conversation is open in p5: never a second agent on one file
		sleeper("w1:p3", "w1:t1", "gemini", sidC),                                   // its shell moved to another folder
		sleeper("w1:p4", "w1:t1", "kimi", sidA),                                     // the person started Claude Code there by hand
		sleeper("w1:p5", "w1:t1", "claude", sidB),                                   // back already, resumed by hand
		sleeper("w1:p6", "w1:t1", "claude", "2a3b4c5d-6e7f-4081-92a3-b4c5d6e7f809"), // its session file is gone: it can never come back
	)
	f := newFake(
		shellPane("w1:p1", "w1:t1", "/work/api"),
		shellPane("w1:p2", "w1:t1", "/work/api"),
		shellPane("w1:p3", "w1:t1", "/home/me"),
		agentPane("w1:p4", "w1:t1", "claude", sidC, coreapi.StatusIdle, "/work/api"),
		agentPane("w1:p5", "w1:t1", "claude", sidB, coreapi.StatusWorking, "/work/api"),
		shellPane("w1:p6", "w1:t1", "/work/api"),
	)
	f.busyShell["w1:p2"] = true
	s := &Service{Store: Open("")}
	s.Store.put("local", "w1", w)
	checks := func(a Agent) error {
		if a.Pane == "w1:p6" {
			return errors.New("its session file is gone — nothing to resume")
		}
		return nil
	}
	var log []string
	err := s.wakeAll(f, "local", "w1", w, checks, func(line string) { log = append(log, line) })
	if err == nil || !strings.HasPrefix(err.Error(), "api is still partly asleep · not restarted (busy or gone): ") {
		t.Fatalf("wake: %v", err)
	}
	for _, want := range []string{"Gemini CLI in w1:p3 (its shell is in another folder now)", "Kimi Code in w1:p4 (Claude Code runs in its pane now)"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("the partial wake does not name %q: %v", want, err)
		}
	}
	if len(f.started) != 1 || f.started[0] != "w1:p1 claude --resume "+sidA {
		t.Fatalf("started: %v", f.started)
	}
	record, ok := s.Store.Of("local", "w1")
	if !ok {
		t.Fatal("still partly asleep")
	}
	var panes []string
	for _, a := range record.Agents {
		panes = append(panes, a.Pane)
	}
	if strings.Join(panes, " ") != "w1:p3 w1:p4" {
		t.Fatalf("still asleep: %v", panes)
	}
	if !strings.Contains(strings.Join(log, "\n"), "· Codex (w1:p2): its conversation runs in w1:p5 already") {
		t.Fatalf("the agent whose conversation is open elsewhere is not said:\n%s", strings.Join(log, "\n"))
	}
	if !strings.Contains(strings.Join(log, "\n"), "forgotten, since they cannot come back: Claude Code in w1:p6 (its session file is gone") {
		t.Fatalf("the agent that can never come back is not said:\n%s", strings.Join(log, "\n"))
	}
}

func TestPlanRecordsTheModelAndSafeArguments(t *testing.T) {
	first := agentPane("w1:p1", "w1:t1", "claude", sidA, coreapi.StatusIdle, "/work/api")
	first.AgentArgs = []string{"--model", "sonnet", "--permission-mode", "plan", "--resume", sidA, "--add-dir", "/work/lib"}
	second := agentPane("w1:p2", "w1:t1", "codex", sidB, coreapi.StatusIdle, "/work/api")
	second.AgentArgs = []string{"--model", "gpt-6.1-sol", "--debug"}
	f := newFake(first, second)
	snap, _ := f.SessionSnapshot()
	var asked []string
	w, _, _, err := Plan(snap, "w1", func(paneID, session string) string {
		asked = append(asked, paneID+" "+session)
		if paneID == "w1:p1" && session == sidA {
			return "claude-opus-5-5"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(asked) != 2 || asked[0] != "w1:p1 "+sidA || asked[1] != "w1:p2 "+sidB {
		t.Fatalf("asked %v", asked)
	}
	if got := w.Agents[0].Launch; got == nil || got.Model != "claude-opus-5-5" || got.StartedOn != "sonnet" || !slices.Equal(got.Args, []string{"--permission-mode", "plan", "--add-dir", "/work/lib"}) {
		t.Fatalf("first launch: %+v", got)
	}
	if got := w.Agents[1].Launch; got == nil || got.Model != "gpt-6.1-sol" || len(got.Args) != 0 || !slices.Equal(got.Dropped, []string{"--debug"}) {
		t.Fatalf("second launch: %+v", got)
	}
}

func TestAWakeResumesWithTheModelAndSafeArguments(t *testing.T) {
	w := asleep(
		Agent{Pane: "w1:p1", Tab: "w1:t1", Kind: "claude", Session: sidA, Dir: "/work/api", Launch: &sessions.Launch{Model: "sonnet", Args: []string{"--permission-mode", "plan"}}},
		Agent{Pane: "w1:p2", Tab: "w1:t2", TabName: "review", Kind: "codex", Session: sidB, Dir: "/work/api", Launch: &sessions.Launch{Model: "gpt-6.1-sol"}},
	)
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api")) // w1:p2 is gone: it wakes in a new tab
	s := &Service{Store: Open("")}
	var notes []string
	s.Note = func(machineID, title, body string) { notes = append(notes, title) }
	s.Store.put("local", "w1", w)
	if err := s.wakeAll(f, "local", "w1", w, noChecks, func(string) {}); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"w1:p1 claude --resume " + sidA + " --model sonnet --permission-mode plan",
		"w1:p7 codex resume " + sidB + " --model gpt-6.1-sol",
	}
	if !slices.Equal(f.started, want) {
		t.Fatalf("started %v, want %v", f.started, want)
	}
	if len(notes) != 0 {
		t.Fatalf("notes for a wake that left nothing out: %v", notes)
	}
}

func TestAWakeReportsWhatItLeftOut(t *testing.T) {
	w := asleep(
		sleeper("w1:p1", "w1:t1", "claude", sidA), // no launch recorded, as before this change
		Agent{Pane: "w1:p2", Tab: "w1:t1", Kind: "codex", Session: sidB, Dir: "/work/api", Launch: &sessions.Launch{Model: "gpt-6.1-sol", Dropped: []string{"--debug"}}},
	)
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"), shellPane("w1:p2", "w1:t1", "/work/api"))
	s := &Service{Store: Open("")}
	var notes []string
	s.Note = func(machineID, title, body string) { notes = append(notes, title+" | "+body) }
	s.Store.put("local", "w1", w)
	var log []string
	if err := s.wakeAll(f, "local", "w1", w, noChecks, func(line string) { log = append(log, line) }); err != nil {
		t.Fatal(err)
	}
	text := strings.Join(log, "\n")
	for _, want := range []string{
		"! its model and arguments were not recorded: Claude Code's defaults apply",
		"! not carried: --debug",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("log lacks %q:\n%s", want, text)
		}
	}
	if !slices.Equal(f.started, []string{"w1:p1 claude --resume " + sidA, "w1:p2 codex resume " + sidB + " --model gpt-6.1-sol"}) {
		t.Fatalf("started %v", f.started)
	}
	if len(notes) != 1 || !strings.Contains(notes[0], "api woke · 2 agent(s) without all of their options") ||
		!strings.Contains(notes[0], "Claude Code in w1:p1: its model and arguments were not recorded") ||
		!strings.Contains(notes[0], "Codex in w1:p2: not carried: --debug") {
		t.Fatalf("notes: %v", notes)
	}
}

func TestAWakeKeepsAnAgentAsleepWhenItLeavesAtOnceOrChangesSession(t *testing.T) {
	w := asleep(sleeper("w1:p1", "w1:t1", "claude", sidA), sleeper("w1:p2", "w1:t1", "codex", sidB))
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"), shellPane("w1:p2", "w1:t1", "/work/api"))
	f.leaveAfter["w1:p1"] = true
	f.startSession["w1:p2"] = sidC
	s := &Service{Store: Open("")}
	s.Store.put("local", "w1", w)
	err := s.wakeAll(f, "local", "w1", w, noChecks, func(string) {})
	if err == nil || !strings.Contains(err.Error(), "still partly asleep") {
		t.Fatalf("wake: %v", err)
	}
	record, ok := s.Store.Of("local", "w1")
	if !ok || len(record.Agents) != 2 {
		t.Fatalf("asleep: %+v", record)
	}
}

func TestAWorkspaceWakesWholeAndIsAwake(t *testing.T) {
	w := asleep(sleeper("w1:p1", "w1:t1", "claude", sidA), sleeper("w1:p2", "w1:t1", "codex", sidB))
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"), shellPane("w1:p2", "w1:t1", "/work/api"))
	s := &Service{Store: Open("")}
	s.Store.put("local", "w1", w)
	var log []string
	if err := s.wakeAll(f, "local", "w1", w, noChecks, func(line string) { log = append(log, line) }); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(f.started, []string{"w1:p1 claude --resume " + sidA, "w1:p2 codex resume " + sidB}) {
		t.Fatalf("started: %v", f.started)
	}
	if s.Store.Status("local", "w1") != nil {
		t.Fatal("awake: the record is gone")
	}
	if !strings.Contains(strings.Join(log, "\n"), "api is awake: 2 agents resumed") {
		t.Fatalf("log:\n%s", strings.Join(log, "\n"))
	}
}

func TestAGonePaneWakesInANewTabOfItsWorkspace(t *testing.T) {
	w := asleep(Agent{Pane: "w1:p2", Tab: "w1:t2", TabName: "review", Kind: "claude", Session: sidA, Dir: "/work/api"})
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"))
	s := &Service{Store: Open("")}
	s.Store.put("local", "w1", w)
	if err := s.wakeAll(f, "local", "w1", w, noChecks, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(f.tabs, []string{"w1 review"}) || !slices.Equal(f.started, []string{"w1:p7 claude --resume " + sidA}) {
		t.Fatalf("tabs %v, started %v", f.tabs, f.started)
	}
}

func TestAStartThatFailsInANewTabIsTriedInThatTabNextTime(t *testing.T) {
	w := asleep(sleeper("w1:p2", "w1:t1", "claude", sidA))
	f := newFake(shellPane("w1:p1", "w1:t1", "/work/api"))
	f.refuse["w1:p7"] = &coreapi.Error{Code: "agent_start_failed", Message: "no such binary"}
	s := &Service{Store: Open("")}
	s.Store.put("local", "w1", w)
	err := s.wakeAll(f, "local", "w1", w, noChecks, func(string) {})
	if err == nil || !strings.Contains(err.Error(), "it did not start") {
		t.Fatalf("wake: %v", err)
	}
	record, _ := s.Store.Of("local", "w1")
	if len(record.Agents) != 1 || record.Agents[0].Pane != "w1:p7" || record.Agents[0].Tab != "w1:t7" {
		t.Fatalf("the agent waits in the tab made for it: %+v", record)
	}
	delete(f.refuse, "w1:p7")
	if err := s.wakeAll(f, "local", "w1", record, noChecks, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if len(f.tabs) != 1 || len(f.started) != 1 || f.started[0] != "w1:p7 claude --resume "+sidA {
		t.Fatalf("no second tab, the start in the first: tabs %v, started %v", f.tabs, f.started)
	}
}
