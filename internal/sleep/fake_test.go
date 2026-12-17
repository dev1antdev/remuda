package sleep

import (
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/restart"
)

// TestMain sets restart.ConfirmWithin to zero so wake tests do not wait the real grace.
func TestMain(m *testing.M) {
	restart.ConfirmWithin = 0
	os.Exit(m.Run())
}

const (
	sidA = "9b1c2d3e-4f50-4a6b-8c7d-0e1f2a3b4c5d"
	sidB = "0a1b2c3d-4e5f-4061-8273-94a5b6c7d8e9"
	sidC = "1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9"
)

// quick makes the leave and the interrupt look at the fake every millisecond instead of every second.
func quick(t *testing.T) {
	poll, wait := restart.LeavePoll, interruptWait
	restart.LeavePoll, interruptWait = time.Millisecond, 50*time.Millisecond
	t.Cleanup(func() { restart.LeavePoll, interruptWait = poll, wait })
}

func agentPane(id, tab, kind, session, status, dir string) coreapi.PaneInfo {
	p := coreapi.PaneInfo{PaneID: id, WorkspaceID: "w1", TabID: tab, Agent: kind, AgentStatus: status, CWD: dir, Title: "✳ " + kind}
	if session != "" {
		p.AgentSession = &coreapi.AgentSession{Kind: "id", Value: session}
	}
	return p
}

func shellPane(id, tab, dir string) coreapi.PaneInfo {
	return coreapi.PaneInfo{PaneID: id, WorkspaceID: "w1", TabID: tab, CWD: dir, Title: "zsh"}
}

// fakeHerdr is herdr as a sleep and a wake see it: panes whose agents leave on their exit (or not), an Esc that brings
// a busy one to rest, shells that are free or not, tabs made, agents started.
type fakeHerdr struct {
	mu           sync.Mutex
	snap         coreapi.Snapshot
	stubborn     map[string]bool   // panes whose agent never leaves, Ctrl-C or not
	busyShell    map[string]bool   // panes whose shell runs something
	refuse       map[string]error  // panes where a start fails
	moved        map[string]string // panes whose agent moved to another conversation the next fresh read finds
	leaveAfter   map[string]bool   // panes whose started agent leaves at once
	startSession map[string]string // panes whose started agent comes up on this session
	rereadFails  error
	typed        []string
	started      []string
	tabs         []string
	exits        []string            // the exits asked for by one-attempt sleeps (AgentExit)
	exitErr      error               // what AgentExit fails with: nil completes the leave
	onStart      func(paneID string) // called after a start, outside the fake's lock
}

func newFake(panes ...coreapi.PaneInfo) *fakeHerdr {
	return &fakeHerdr{
		snap: coreapi.Snapshot{
			Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api", Worktree: &coreapi.WorktreeInfo{CheckoutPath: "/work/api"}}},
			Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Number: 1, Label: "1"}, {TabID: "w1:t2", WorkspaceID: "w1", Number: 2, Label: "review"}},
			Panes:      panes,
		},
		stubborn: map[string]bool{}, busyShell: map[string]bool{}, refuse: map[string]error{},
		leaveAfter: map[string]bool{}, startSession: map[string]string{},
	}
}

func (f *fakeHerdr) pane(id string) *coreapi.PaneInfo {
	for i := range f.snap.Panes {
		if f.snap.Panes[i].PaneID == id {
			return &f.snap.Panes[i]
		}
	}
	return nil
}

func (f *fakeHerdr) SessionSnapshot() (*coreapi.Snapshot, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	copied := f.snap
	copied.Panes = append([]coreapi.PaneInfo(nil), f.snap.Panes...)
	return &copied, nil
}

func (f *fakeHerdr) AgentPrompt(target, text string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	p := f.pane(target)
	if p == nil || p.Agent == "" {
		return errors.New("agent_not_found")
	}
	if p.AgentStatus == coreapi.StatusBlocked {
		return &coreapi.Error{Code: "agent_blocked", Message: "a menu is open"}
	}
	f.typed = append(f.typed, target+" "+text)
	if !f.stubborn[target] {
		p.Agent, p.AgentStatus, p.AgentSession = "", "", nil
	}
	return nil
}

// AgentExit is the one-attempt exit an idle sleep asks for: recorded, then the agent leaves unless stubborn or exitErr.
func (f *fakeHerdr) AgentExit(target, text string, within time.Duration) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.exits = append(f.exits, target+" "+text)
	if f.exitErr != nil {
		return f.exitErr
	}
	if p := f.pane(target); p != nil && !f.stubborn[target] {
		p.Agent, p.AgentStatus, p.AgentSession = "", "", nil
	}
	return nil
}

func (f *fakeHerdr) PaneSendKeys(paneID string, keys []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.typed = append(f.typed, paneID+" "+strings.Join(keys, "+"))
	if p := f.pane(paneID); p != nil && len(keys) == 1 && keys[0] == "esc" {
		p.AgentStatus = coreapi.StatusIdle
	}
	return nil
}

func (f *fakeHerdr) PaneAtPrompt(paneID string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return !f.busyShell[paneID], nil
}

func (f *fakeHerdr) AgentStart(paneID, kind string) error {
	return f.AgentStartWith(paneID, kind, kind, nil, 0)
}

func (f *fakeHerdr) AgentStartWith(paneID, kind, name string, args []string, _ time.Duration) error {
	f.mu.Lock()
	if err := f.refuse[paneID]; err != nil {
		f.mu.Unlock()
		return err
	}
	f.started = append(f.started, fmt.Sprintf("%s %s %s", paneID, kind, strings.Join(args, " ")))
	if p := f.pane(paneID); p != nil {
		if f.leaveAfter[paneID] {
			p.Agent, p.AgentStatus, p.AgentSession = "", "", nil
		} else {
			p.Agent, p.AgentStatus, p.AgentSession = kind, coreapi.StatusIdle, nil
			if sid := f.startSession[paneID]; sid != "" {
				p.AgentSession = &coreapi.AgentSession{Kind: "id", Value: sid}
			}
		}
	}
	hook := f.onStart
	f.mu.Unlock()
	if hook != nil {
		hook(paneID)
	}
	return nil
}

func (f *fakeHerdr) TabCreate(workspaceID, label string) (*coreapi.TabCreateResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := len(f.tabs) + 7
	f.tabs = append(f.tabs, workspaceID+" "+label)
	res := &coreapi.TabCreateResult{}
	res.Tab.TabID = fmt.Sprintf("%s:t%d", workspaceID, n)
	res.RootPane.PaneID = fmt.Sprintf("%s:p%d", workspaceID, n)
	f.snap.Panes = append(f.snap.Panes, shellPane(res.RootPane.PaneID, res.Tab.TabID, "/work/api"))
	return res, nil
}

func (f *fakeHerdr) WorkspaceCreate(cwd, label string) (*coreapi.WorkspaceCreateResult, error) {
	return nil, errors.New("no new workspace in these tests")
}

// RereadSessions is remuda-core's fresh read of the agents' sessions: the conversations moved to since the snapshot
// last showed them come into it now.
func (f *fakeHerdr) RereadSessions() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for pane, session := range f.moved {
		if p := f.pane(pane); p != nil {
			p.AgentSession = &coreapi.AgentSession{Kind: "id", Value: session}
		}
	}
	return f.rereadFails
}
