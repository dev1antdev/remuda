package server

import (
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/updates"
)

// A restricted caller (a viewer link or an agent key) gets a stopped chat's bare resume command; the person's roster
// carries the full line with the model and safe arguments.
func TestARestrictedRosterHidesStoppedChatArguments(t *testing.T) {
	s, _ := rosterFixture(t)
	mem := restart.OpenMemory("")
	restarter := restart.New(s.Machines)
	restarter.Memory = mem
	s.Updates = &updates.Service{Restart: restarter}

	t0 := time.Now().Add(time.Minute)
	ws := []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api"}}
	ran := coreapi.PaneInfo{PaneID: "w1:p1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusIdle, CWD: "/code/app",
		AgentSession: &coreapi.AgentSession{Kind: "id", Value: "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d"},
		AgentArgs:    []string{"--model", "sonnet", "--permission-mode", "plan"}}
	mem.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{Workspaces: ws, Panes: []coreapi.PaneInfo{ran}}, At: t0, First: true})
	shell := coreapi.PaneInfo{PaneID: "w1:p1", WorkspaceID: "w1", CWD: "/code/app", Title: "zsh"}
	mem.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{Workspaces: ws, Panes: []coreapi.PaneInfo{shell}}, At: t0, First: true})
	mem.Observe(events.Snapshot{Machine: machines.LocalID, Snap: &coreapi.Snapshot{Workspaces: ws, Panes: []coreapi.PaneInfo{shell}}, At: t0.Add(time.Minute)})
	if len(mem.Stopped(machines.LocalID)) != 1 {
		t.Fatalf("stopped: %+v", mem.Stopped(machines.LocalID))
	}

	person, _ := s.rosterFor(false, false)
	if !strings.Contains(string(person), "--permission-mode") || !strings.Contains(string(person), "--model sonnet") {
		t.Fatalf("the person's roster lacks the launch:\n%s", person)
	}
	agent, _ := s.rosterFor(false, true)
	if strings.Contains(string(agent), "--permission-mode") || strings.Contains(string(agent), "--model") {
		t.Fatalf("a restricted roster carries arguments:\n%s", agent)
	}
	if !strings.Contains(string(agent), `"command":"claude --resume 9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d"`) {
		t.Fatalf("the restricted roster lacks the bare command:\n%s", agent)
	}
}
