package restart_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/sleep"
)

const extSid = "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d"

func extMachine(t *testing.T, api *corefake.API) *machines.Machine {
	t.Helper()
	fleet := machines.NewManagerWith(t.TempDir(), nil, false, api, &corefake.Terminals{})
	t.Cleanup(fleet.Close)
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	return mc
}

// A herdr sleeper whose carry-on fails after an agent was seen on its session stays in asleep.json.
func TestAHerdrSleeperStaysWhenItsCarryOnFails(t *testing.T) {
	sleepDir := t.TempDir()
	work := t.TempDir()
	at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	asleep := fmt.Sprintf(`{"local":{"w1":{"name":"api","dir":%q,"at":%q,"agents":[{"pane":"w4:p1","tab":"w1:t1","kind":"codex","session":%q,"dir":%q}]}}}`,
		work, at.Format(time.RFC3339), extSid, work)
	if err := os.WriteFile(filepath.Join(sleepDir, "asleep.json"), []byte(asleep), 0o600); err != nil {
		t.Fatal(err)
	}
	store := sleep.Open(sleepDir)
	if _, ok := store.SleptInHerdr(machines.LocalID)["w4:p1"]; !ok {
		t.Fatal("the fixture is no sleeper")
	}

	m := restart.OpenMemory("")
	m.Core = func() bool { return true }
	m.Sleepers = store.SleptInHerdr
	var woken []string
	m.Woken = func(machine, pane string) {
		woken = append(woken, pane)
		store.Woke(machine, pane)
	}
	m.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{}, At: time.Now(), First: true})
	if stopped := m.Stopped(machines.LocalID); len(stopped) != 1 || stopped[0].Pane != "w4:p1" || stopped[0].From != restart.FromHerdr {
		t.Fatalf("stopped: %+v", stopped)
	}

	snap := &coreapi.Snapshot{}
	api := &corefake.API{}
	api.Snapshot = func() (*coreapi.Snapshot, error) { return snap, nil }
	api.WorkspaceCreateF = func(cwd, label string) (*coreapi.WorkspaceCreateResult, error) {
		ws := coreapi.WorkspaceInfo{WorkspaceID: "ws-1", Label: label, Folder: cwd}
		pane := coreapi.PaneInfo{PaneID: "t1", TabID: "tab-1", WorkspaceID: ws.WorkspaceID, CWD: cwd}
		snap.Workspaces = append(snap.Workspaces, ws)
		snap.Panes = append(snap.Panes, pane)
		return &coreapi.WorkspaceCreateResult{Workspace: ws, RootPane: pane}, nil
	}
	calls := 0
	api.AgentStartWithF = func(paneID, kind, name string, args []string, timeout time.Duration) error {
		calls++
		if calls == 1 {
			// the watcher sees an agent of the core on the sleeper's session while the attempt is held
			onSid := coreapi.PaneInfo{PaneID: "t9", WorkspaceID: "ws-9", Agent: "codex", AgentStatus: coreapi.StatusIdle,
				AgentSession: &coreapi.AgentSession{Kind: "id", Value: extSid}}
			m.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{Panes: []coreapi.PaneInfo{onSid}}, At: time.Now()})
		}
		return nil // the started agent is never seen in its pane: Confirm fails
	}
	mc := extMachine(t, api)
	r := restart.New(nil)
	r.Memory = m
	r.Serving = func(*machines.Machine) (bool, error) { return false, nil }

	if err := r.Recover(mc, nil, func(string) {}); err == nil {
		t.Fatal("a start that leaves at once is reported as back")
	}
	if len(woken) != 0 {
		t.Fatalf("the held sleeper was woken: %v", woken)
	}
	if stopped := m.Stopped(machines.LocalID); len(stopped) != 1 || stopped[0].Pane != "w4:p1" {
		t.Fatalf("the sleeper left the stopped list: %+v", stopped)
	}
	if _, ok := sleep.Open(sleepDir).SleptInHerdr(machines.LocalID)["w4:p1"]; !ok {
		t.Fatal("the sleeper is gone from asleep.json after a failed carry-on")
	}

	// and with no hold at all, a core agent on the session wakes it, as before
	if calls == 0 {
		t.Fatal("the carry-on never started")
	}
	onSid := coreapi.PaneInfo{PaneID: "t9", WorkspaceID: "ws-9", Agent: "codex", AgentStatus: coreapi.StatusIdle,
		AgentSession: &coreapi.AgentSession{Kind: "id", Value: extSid}}
	m.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{Panes: []coreapi.PaneInfo{onSid}}, At: time.Now()})
	if _, ok := sleep.Open(sleepDir).SleptInHerdr(machines.LocalID)["w4:p1"]; ok {
		t.Fatal("an agent on the session by hand did not wake the sleeper")
	}
}

// A restart by hand with a dropped flag writes one activity row with the flag name, and resumes with the model alone.
func TestARestartByHandNotesWhatItLeftOut(t *testing.T) {
	wasLeave, wasConfirm := restart.LeavePoll, restart.ConfirmWithin
	restart.LeavePoll, restart.ConfirmWithin = time.Millisecond, 0
	t.Cleanup(func() { restart.LeavePoll, restart.ConfirmWithin = wasLeave, wasConfirm })
	work := t.TempDir()
	pane := coreapi.PaneInfo{PaneID: "w1:p1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusIdle, CWD: work,
		Title: "api", AgentSession: &coreapi.AgentSession{Kind: "id", Value: extSid}, AgentArgs: []string{"--model", "sonnet", "--debug"}}
	snap := &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api", Folder: work}}, Panes: []coreapi.PaneInfo{pane}}
	reads := 0
	var started []string
	api := &corefake.API{}
	api.Snapshot = func() (*coreapi.Snapshot, error) { return snap, nil }
	api.PaneReadF = func(string) (string, error) {
		reads++
		if reads == 1 {
			return "❯", nil
		}
		return "❯ /restart\nUnknown command: /restart", nil
	}
	api.AgentPromptF = func(target, text string) error {
		if text == "/exit" {
			snap.Panes[0].Agent, snap.Panes[0].AgentStatus, snap.Panes[0].AgentSession = "", "", nil
		}
		return nil
	}
	api.AgentStartWithF = func(paneID, kind, name string, args []string, timeout time.Duration) error {
		started = append(started, kind+" "+strings.Join(args, " "))
		snap.Panes[0].Agent, snap.Panes[0].AgentStatus, snap.Panes[0].AgentSession = kind, coreapi.StatusIdle, nil
		return nil
	}
	mc := extMachine(t, api)
	m := restart.OpenMemory("")
	var title, body string
	m.Note = func(machineID, noteTitle, noteBody string) { title, body = noteTitle, noteBody }
	r := restart.New(nil)
	r.Memory = m
	if err := r.Pane(mc, "w1:p1", func(string) {}); err != nil {
		t.Fatal(err)
	}
	if len(started) != 1 || started[0] != "claude --resume "+extSid+" --model sonnet" {
		t.Fatalf("started: %v", started)
	}
	if title != "Claude Code in api restarted without all of its options" || !strings.Contains(body, "not carried: --debug") {
		t.Fatalf("note: %q | %q", title, body)
	}
}

// A reboot's Resume with a dropped flag notes it in the activity, with its flag name and no carried argument.
func TestARebootResumeNotesWhatItLeftOut(t *testing.T) {
	work := t.TempDir()
	dir := t.TempDir()
	m := restart.OpenMemory(dir)
	ran := coreapi.PaneInfo{PaneID: "w1:p1", WorkspaceID: "w1", Agent: "codex", AgentStatus: coreapi.StatusIdle, CWD: work,
		Title: "api", AgentSession: &coreapi.AgentSession{Kind: "id", Value: extSid}}
	ran.AgentArgs = []string{"--model", "gpt-6.1-sol", "--debug"}
	m.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api"}}, Panes: []coreapi.PaneInfo{ran}}, At: time.Now(), First: true})
	shell := coreapi.PaneInfo{PaneID: "w1:p1", WorkspaceID: "w1", CWD: work, Title: "zsh"}
	t0 := time.Now()
	shellSnap := &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api"}}, Panes: []coreapi.PaneInfo{shell}}
	m.Observe(events.Snapshot{Machine: machines.LocalID, Snap: shellSnap, At: t0, First: true})
	m.Observe(events.Snapshot{Machine: machines.LocalID, Snap: shellSnap, At: t0.Add(time.Minute)})
	stopped := m.Stopped(machines.LocalID)
	if len(stopped) != 1 || !strings.Contains(stopped[0].Warning, "--debug") {
		t.Fatalf("stopped: %+v", stopped)
	}
	var noteTitle, noteBody string
	m.Note = func(machineID, title, body string) { noteTitle, noteBody = title, body }

	snap := &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api", Folder: work}},
		Panes: []coreapi.PaneInfo{shell}}
	var started []string
	api := &corefake.API{}
	api.Snapshot = func() (*coreapi.Snapshot, error) { return snap, nil }
	api.AgentStartWithF = func(paneID, kind, name string, args []string, timeout time.Duration) error {
		started = append(started, kind+" "+strings.Join(args, " "))
		for i := range snap.Panes {
			if snap.Panes[i].PaneID == paneID {
				snap.Panes[i].Agent, snap.Panes[i].AgentStatus, snap.Panes[i].AgentSession = kind, coreapi.StatusIdle, nil
			}
		}
		return nil
	}
	mc := extMachine(t, api)
	r := restart.New(nil)
	r.Memory = m
	if err := r.Recover(mc, nil, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if len(started) != 1 || started[0] != "codex resume "+extSid+" --model gpt-6.1-sol" {
		t.Fatalf("started: %v", started)
	}
	if !strings.Contains(noteTitle, "1 without all of their options") {
		t.Fatalf("title: %q", noteTitle)
	}
	if !strings.Contains(noteBody, "! api: not carried: --debug") {
		t.Fatalf("body:\n%s", noteBody)
	}
	if strings.Contains(noteBody, "gpt-6.1-sol") || strings.Contains(noteBody, "--model") {
		t.Fatalf("the activity row carries an argument:\n%s", noteBody)
	}
}
