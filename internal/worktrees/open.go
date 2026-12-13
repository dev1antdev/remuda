package worktrees

import (
	"errors"
	"fmt"
	"strings"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/repos"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/watch"
)

// The New worktree dialog's create: the branch checked out already is opened, a local one checked out, one only on
// origin made a local branch tracking it, a pull request's head fetched first, anything else a new branch from the
// base. The checkout is herdr's worktree.create through the machine's core; the setup script and the agent follow in
// the order the project's settings and the person's choice ask for.

// ErrInvalid is a request the create cannot take: an agent, a workspace, the plan or the setup choice.
var ErrInvalid = errors.New("invalid request")

// ErrUnreachable is a repository that could not be read on its machine.
var ErrUnreachable = errors.New("unreachable")

// kind tags a refusal with its HTTP meaning while keeping its own words.
type kind struct {
	tag error
	err error
}

func (k kind) Error() string { return k.err.Error() }
func (k kind) Unwrap() error { return k.tag }

func invalid(err error) error     { return kind{ErrInvalid, err} }
func unreachable(err error) error { return kind{ErrUnreachable, err} }

// Service creates a worktree from the dialog: the repository and the project's settings on its machine, the plan, the
// checkout, the setup and the agent.
type Service struct {
	Repos       *repos.Store
	Watch       *watch.Watcher
	Input       *sessions.Input
	Notify      func(push.Payload)
	FirstPrompt func(client coreapi.API, ref events.PaneRef, prompt, place string) error
}

// Request is what the dialog asked: the repository and a workspace of it, the branch and what it was picked from,
// whether to run the setup, and the agent with its first prompt.
type Request struct {
	Root      string
	Workspace string
	Name      string
	Branch    string
	Base      string
	Setup     string
	Agent     string
	Prompt    string
	Pick      Pick
	Start     sessions.Start
}

// Opened is a create's answer: the workspace, its pane and checkout, and what of the setup and the agent happened.
type Opened struct {
	ID           string    `json:"id"`
	Pane         string    `json:"pane"`
	Opened       bool      `json:"opened,omitempty"` // the checkout stood open already: its panes are the person's
	Path         string    `json:"path"`
	Branch       string    `json:"branch"`
	Action       string    `json:"action,omitempty"`
	Notes        []string  `json:"notes,omitempty"`
	Included     *Included `json:"included,omitempty"`
	IncludeError string    `json:"include_error,omitempty"`
	SetupError   string    `json:"setup_error,omitempty"`
	Setup        string    `json:"setup,omitempty"` // first: in the worktree's own terminal before the agent; tab: beside it
	AgentError   string    `json:"agent_error,omitempty"`
}

// New carries out the dialog's create on the machine and answers what happened; an error from herdr comes back as it
// is, for the server to give its own code.
func (s *Service) New(mc *machines.Machine, client coreapi.API, req Request) (Opened, error) {
	if !sessions.KnownAgent(req.Agent) {
		return Opened{}, invalid(fmt.Errorf("unknown agent %q", req.Agent))
	}
	if req.Workspace == "" {
		return Opened{}, invalid(errors.New("a workspace of the repository is needed to branch off"))
	}
	src, err := repos.Read(mc, req.Root)
	if err != nil {
		return Opened{}, unreachable(err)
	}
	settings := s.settings(mc.ID(), req.Root)
	base := strings.TrimSpace(req.Base)
	if base == "" {
		base = settings.Base
	}
	plan, err := MakePlan(src, req.Branch, base, req.Pick)
	if err != nil {
		return Opened{}, invalid(err)
	}
	setup := SetupScript(teamScript(src), settings.Setup)
	runSetup, setupNote, err := SetupChoice(setup, req.Setup, settings.SetupWhen, plan.Action == "open", mc.Windows())
	if err != nil {
		return Opened{}, invalid(err)
	}
	opened := func(ws *coreapi.WorkspaceInfo, pane string) Opened {
		if name := strings.TrimSpace(req.Name); name != "" && name != ws.Label {
			_ = client.WorkspaceRename(ws.WorkspaceID, name)
		}
		s.Watch.Refresh(mc)
		return Opened{ID: ws.WorkspaceID, Pane: pane, Opened: true, Path: plan.Path, Branch: plan.Branch}
	}
	if plan.Action == "open" {
		if snap, _ := s.Watch.Snapshot(mc.ID()); snap != nil {
			if ws := snap.WorkspaceAt(plan.Path); ws != nil {
				return opened(ws, snap.FirstPane(ws.WorkspaceID)), nil
			}
		}
	}
	made, err := Create(mc, client, src.Root, req.Workspace, plan, strings.TrimSpace(req.Name), FolderFor(settings.Location, plan.Branch))
	if err != nil {
		return Opened{}, err
	}
	if made.AlreadyOpen { // a workspace the core has open on the checkout that the snapshot did not show yet: its panes are the person's
		return opened(&made.Workspace, made.RootPane.PaneID), nil
	}
	path := made.Worktree.Path
	if path == "" && made.Workspace.Worktree != nil {
		path = made.Workspace.Worktree.CheckoutPath
	}
	pane := made.RootPane.PaneID
	out := Opened{ID: made.Workspace.WorkspaceID, Pane: pane, Path: path, Branch: plan.Branch, Action: plan.Action}
	if len(made.Notes) > 0 {
		out.Notes = made.Notes
	}
	if plan.Action != "open" {
		if included, err := Include(mc, path); err != nil {
			out.IncludeError = err.Error()
		} else if included.Listed {
			out.Included = &included
		}
	}
	if setupNote != "" {
		out.SetupError = setupNote
	}
	agent := req.Agent != "" && req.Agent != "shell"
	prompt := strings.TrimSpace(req.Prompt)
	ref := events.PaneRef{Machine: mc.ID(), Pane: pane}
	firstSetup, setupTab := order(runSetup, settings.SetupWait, agent)
	switch {
	case firstSetup:
		out.Setup = "first"
		go s.setupThenAgent(mc, client, ref, setup, src.Root, path, plan.Branch, req.Agent, req.Start, prompt)
	case agent:
		if err := sessions.StartAgentWith(client, pane, req.Agent, req.Start); err != nil {
			out.AgentError = err.Error()
		} else if prompt != "" {
			go s.FirstPrompt(client, ref, prompt, plan.Branch)
		}
	}
	if setupTab {
		out.Setup = "tab"
		go s.setupInTab(mc, client, made.Workspace.WorkspaceID, setup, src.Root, path, plan.Branch)
	}
	s.Watch.Refresh(mc)
	return out, nil
}

// order says where a setup that runs goes: in the worktree's own terminal before the agent (first) when the project
// waits for it or no agent follows, else in a tab beside the agent (tab).
func order(runSetup, wait, agent bool) (first, tab bool) {
	if !runSetup {
		return false, false
	}
	first = wait || !agent
	return first, !first
}

// settings is the repository's project settings, none without a store.
func (s *Service) settings(machineID, root string) repos.Settings {
	if s.Repos == nil {
		return repos.Settings{}
	}
	return s.Repos.Get(machineID, root)
}

// teamScript is the repository's own setup script, "" when it has none.
func teamScript(src repos.Source) string {
	if src.Team == nil {
		return ""
	}
	return src.Team.Script
}

// setupThenAgent types the setup into the worktree's own terminal and, once it has ended, starts the agent there.
func (s *Service) setupThenAgent(mc *machines.Machine, client coreapi.API, ref events.PaneRef, setup, root, path, branch, agent string, start sessions.Start, prompt string) {
	line, err := WriteSetup(mc, setup, root, path)
	if err == nil {
		err = s.Input.TypeLine(client, ref, line)
	}
	if err != nil {
		s.note(ref, branch, "The setup of "+branch+" did not start", err)
		return
	}
	if agent == "" || agent == "shell" {
		return
	}
	if _, err := AwaitSetup(client, ref.Pane); err != nil {
		s.note(ref, branch, "The agent in "+branch+" was not started", err)
		return
	}
	if err := sessions.StartAgentWith(client, ref.Pane, agent, start); err != nil {
		s.note(ref, branch, "The agent in "+branch+" did not start after its setup", err)
		return
	}
	if prompt != "" {
		_ = s.FirstPrompt(client, ref, prompt, branch)
	}
}

// setupInTab runs the setup in a Setup tab of the new workspace, the agent's tab staying in front.
func (s *Service) setupInTab(mc *machines.Machine, client coreapi.API, workspace, setup, root, path, branch string) {
	tab, err := client.TabCreateIn(workspace, "Setup", path, nil)
	if err != nil {
		s.note(events.PaneRef{Machine: mc.ID()}, branch, "The setup of "+branch+" did not start", err)
		return
	}
	ref := events.PaneRef{Machine: mc.ID(), Pane: tab.RootPane.PaneID}
	line, err := WriteSetup(mc, setup, root, path)
	if err == nil {
		err = s.Input.TypeLine(client, ref, line)
	}
	if err != nil {
		s.note(ref, branch, "The setup of "+branch+" did not start", err)
	}
	s.Watch.Refresh(mc)
}

// note tells the person, in the activity and a push, what of a new worktree's setup did not happen.
func (s *Service) note(ref events.PaneRef, branch, title string, err error) {
	if s.Notify == nil {
		return
	}
	s.Notify(push.Payload{
		Machine: ref.Machine, Pane: ref.Pane, Kind: "input",
		Title: title, Body: err.Error(), Tag: "setup|" + branch,
		Actions: []push.Action{{Action: "open", Title: "Open"}},
	})
}
