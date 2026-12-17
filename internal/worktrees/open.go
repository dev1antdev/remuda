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

// The New worktree dialog's create: the branch checked out already is opened as a workspace at once; anything else is
// accepted with its plan checked here and carried out in the background — the fetch, the checkout, the files, the
// setup and the agent — telling the sidebar each step and the person once, either way.

// ErrInvalid is a request the create cannot take: an agent, a workspace, the plan or the setup choice.
var ErrInvalid = errors.New("invalid request")

// ErrUnreachable is a repository that could not be read on its machine.
var ErrUnreachable = errors.New("unreachable")

// ErrBusy is a creation of the same branch already going or failed in the sidebar.
var ErrBusy = errors.New("busy")

// ErrNotFound is a creation the machine has no record of.
var ErrNotFound = errors.New("not found")

// kind tags a refusal with its HTTP meaning while keeping its own words.
type kind struct {
	tag error
	err error
}

func (k kind) Error() string { return k.err.Error() }
func (k kind) Unwrap() error { return k.tag }

func invalid(err error) error     { return kind{ErrInvalid, err} }
func unreachable(err error) error { return kind{ErrUnreachable, err} }
func busy(err error) error        { return kind{ErrBusy, err} }
func notFound(err error) error    { return kind{ErrNotFound, err} }

// Service creates a worktree from the dialog: the repository and the project's settings on its machine, the plan, the
// checkout, the setup and the agent.
type Service struct {
	Repos       *repos.Store
	Watch       *watch.Watcher
	Input       *sessions.Input
	Creations   *Creations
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

// Opened is a create's answer: the workspace stood open already (its pane and checkout), else the creation carried out
// in the background, named by its id.
type Opened struct {
	ID       string `json:"id,omitempty"`
	Pane     string `json:"pane,omitempty"`
	Opened   bool   `json:"opened,omitempty"` // the checkout stood open already: its panes are the person's
	Path     string `json:"path,omitempty"`
	Branch   string `json:"branch,omitempty"`
	Creation string `json:"creation,omitempty"` // a background creation's id
}

// decided is what one read of the repository and its settings says a create does; worked out again under the
// repository's lock before every checkout.
type decided struct {
	plan      Plan
	settings  repos.Settings
	setupNote string
	setup     string
	first     bool // the setup runs in the worktree's own terminal, before the agent
	tab       bool // the setup runs in a Setup tab beside the agent
	include   bool // copy the repository's .worktreeinclude files
	reopened  bool // the checkout of the branch stood there already
}

// decide reads the repository on the machine and works out the plan and the setup choice from fresh facts: what a
// create (and a Retry) asks of it.
func (s *Service) decide(mc *machines.Machine, req Request, firstAction string) (decided, error) {
	src, err := repos.Read(mc, req.Root)
	if err != nil {
		return decided{}, unreachable(err)
	}
	settings := s.settings(mc.ID(), req.Root)
	base := strings.TrimSpace(req.Base)
	if base == "" {
		base = settings.Base
	}
	plan, err := MakePlan(src, req.Branch, base, req.Pick)
	if err != nil {
		return decided{}, invalid(err)
	}
	setup := SetupScript(teamScript(src), settings.Setup)
	runSetup, setupNote, err := SetupChoice(setup, req.Setup, settings.SetupWhen, plan.Action == "open", mc.Windows())
	if err != nil {
		return decided{}, invalid(err)
	}
	first, tab := order(runSetup, settings.SetupWait, req.Agent != "" && req.Agent != "shell")
	return decided{
		plan: plan, settings: settings, setupNote: setupNote, setup: setup,
		first: first, tab: tab, include: plan.Action != "open",
		reopened: firstAction != "" && firstAction != "open" && plan.Action == "open",
	}, nil
}

// Start checks what a create asks and, unless the branch is open as a workspace already, accepts it for the
// background on the machine: a refusal of the request or the core comes back from here, for the server to give its
// own code.
func (s *Service) Start(mc *machines.Machine, client coreapi.API, req Request) (Opened, error) {
	if !sessions.KnownAgent(req.Agent) {
		return Opened{}, invalid(fmt.Errorf("unknown agent %q", req.Agent))
	}
	if req.Workspace == "" {
		return Opened{}, invalid(errors.New("a workspace of the repository is needed to branch off"))
	}
	d, err := s.decide(mc, req, "")
	if err != nil {
		return Opened{}, err
	}
	plan := d.plan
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
	id, err := s.Creations.Begin(mc.ID(), req, plan.Branch, plan.Action)
	if err != nil {
		return Opened{}, err
	}
	go s.run(mc, client, id)
	return Opened{Creation: id, Branch: plan.Branch}, nil
}

// Retry repeats a failed creation as Create would be made again with the same request: the repository is read fresh,
// the plan and the setup choice worked out anew, and the creation goes back into the queue.
func (s *Service) Retry(mc *machines.Machine, client coreapi.API, id string) error {
	req, _, err := s.Creations.failed(mc.ID(), id)
	if err != nil {
		return err
	}
	if _, err := s.decide(mc, req, ""); err != nil {
		return err
	}
	if err := s.Creations.Retrying(mc.ID(), id); err != nil {
		return err
	}
	go s.run(mc, client, id)
	return nil
}

// run carries a creation out in the background: queued, then under the repository's lock a fresh read and plan, the
// fetch and checkout, then the files, the setup and the agent, telling the person once of what did not happen.
func (s *Service) run(mc *machines.Machine, client coreapi.API, id string) {
	req, firstAction, ok := s.Creations.request(mc.ID(), id)
	if !ok {
		return
	}
	s.Creations.Step(id, StepQueued)
	branch := strings.TrimSpace(req.Branch)
	lock := s.Creations.repo(mc.ID(), req.Root)
	lock.Lock()
	d, err := s.decide(mc, req, firstAction)
	if err != nil {
		lock.Unlock()
		s.Creations.Fail(id, StepCheckout, err)
		s.notify(mc, id, "", branch, "The worktree "+branch+" was not made", StepCheckout+": "+err.Error())
		s.Watch.Refresh(mc)
		return
	}
	step := StepQueued
	made, err := Create(mc, client, req.Root, req.Workspace, d.plan, strings.TrimSpace(req.Name), FolderFor(d.settings.Location, d.plan.Branch), func(at string) {
		step = at
		s.Creations.Step(id, at)
	})
	lock.Unlock()
	if err != nil {
		s.Creations.Fail(id, step, err)
		s.notify(mc, id, "", branch, "The worktree "+branch+" was not made", step+": "+err.Error())
		s.Watch.Refresh(mc)
		return
	}
	if made.AlreadyOpen { // a workspace the core has open on the checkout that the snapshot did not show yet: its panes are the person's
		s.Creations.Finish(id)
		s.Watch.Refresh(mc)
		return
	}
	path := made.Worktree.Path
	if path == "" && made.Workspace.Worktree != nil {
		path = made.Workspace.Worktree.CheckoutPath
	}
	pane := made.RootPane.PaneID
	s.Creations.Opened(id, made.Workspace.WorkspaceID)
	s.Watch.Refresh(mc)
	var warnings []string
	if d.reopened {
		warnings = append(warnings, "The checkout of "+d.plan.Branch+" was there already and is opened as it stood: no .worktreeinclude files were copied and no setup ran")
	}
	warnings = append(warnings, made.Notes...)
	if d.setupNote != "" {
		warnings = append(warnings, d.setupNote)
	}
	if d.include {
		s.Creations.Step(id, StepFiles)
		if included, err := Include(mc, path); err != nil {
			warnings = append(warnings, "The files .worktreeinclude names were not copied: "+err.Error())
		} else if included.TooMany > 0 {
			warnings = append(warnings, included.Words())
		}
	}
	agent := req.Agent != "" && req.Agent != "shell"
	prompt := strings.TrimSpace(req.Prompt)
	ref := events.PaneRef{Machine: mc.ID(), Pane: pane}
	await := func(theRef events.PaneRef) bool {
		s.Creations.Step(id, StepSetup)
		line, err := WriteSetup(mc, d.setup, req.Root, path)
		if err == nil {
			err = s.Input.TypeLine(client, theRef, line)
		}
		if err != nil {
			warnings = append(warnings, "The setup did not start: "+err.Error())
			return false
		}
		code, err := AwaitSetup(client, theRef.Pane)
		if err != nil {
			warnings = append(warnings, "The setup was not seen to end: "+err.Error())
			return false
		}
		if code != 0 {
			warnings = append(warnings, fmt.Sprintf("The setup ended with exit %d", code))
		}
		return true
	}
	startAgent := func() {
		s.Creations.Step(id, StepAgent)
		if err := sessions.StartAgentWith(client, pane, req.Agent, req.Start); err != nil {
			message := "The agent did not start: " + err.Error()
			if prompt != "" {
				message += " (the first prompt was not sent)"
			}
			warnings = append(warnings, message)
			return
		}
		if prompt != "" {
			go s.FirstPrompt(client, ref, prompt, d.plan.Branch)
		}
	}
	switch {
	case d.first:
		ended := await(ref)
		if agent {
			if ended {
				startAgent()
			} else {
				warnings[len(warnings)-1] += "; the agent was not started"
			}
		}
	case d.tab:
		if agent {
			startAgent()
		}
		tab, err := client.TabCreateIn(made.Workspace.WorkspaceID, "Setup", path, nil)
		if err != nil {
			warnings = append(warnings, "The setup did not start: "+err.Error())
		} else {
			s.Watch.Refresh(mc)
			await(events.PaneRef{Machine: mc.ID(), Pane: tab.RootPane.PaneID})
		}
	default:
		if agent {
			startAgent()
		}
	}
	if len(warnings) > 0 {
		s.notify(mc, id, pane, d.plan.Branch, "The worktree "+d.plan.Branch+" is made, but not everything went through", strings.Join(warnings, "\n"))
	}
	s.Creations.Finish(id)
	s.Watch.Refresh(mc)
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

// notify tells the person, in the activity and a push, of a creation that failed or of one whose setup or agent did
// not happen.
func (s *Service) notify(mc *machines.Machine, id, pane, branch, title, body string) {
	if s.Notify == nil {
		return
	}
	s.Notify(push.Payload{
		Machine: mc.ID(), Pane: pane, Kind: "input",
		Title: title, Body: body, Tag: "worktree|" + id,
		Actions: []push.Action{{Action: "open", Title: "Open"}},
	})
}
