package tasks

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/watch"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// ErrAgentStart is a worktree that is there without the agent in it.
var ErrAgentStart = errors.New("the agent did not start")

// StartRequest is what the page asks when it starts an agent on a task.
type StartRequest struct {
	Workspace string `json:"workspace"`
	Branch    string `json:"branch"`
	Base      string `json:"base"`
	Agent     string `json:"agent"`
	Model     string `json:"model"` // as the agent's CLI names it, "" for its default
	Args      string `json:"args"`  // extra arguments as the person typed them
	Groom     bool   `json:"groom"`
	Prompt    string `json:"prompt"`
	Queued    bool   `json:"-"` // the project's queue starts it, not the person
	// DenyPrompts: nobody watches the agent (the queue's start), so a call that would wait on a permission prompt is denied
	DenyPrompts bool `json:"-"`
}

// Launcher starts an agent on a task: a worktree off a workspace, the agent in it, the prompt handed over in the background.
type Launcher struct {
	Store    *Store
	Input    *sessions.Input
	Watch    *watch.Watcher
	Machines *machines.Manager // where a starting run's prompt is handed over again after remuda restarted
	Notify   func(push.Payload)

	starting sync.Map // task id → the mutex a start holds from its first look to its run's record
}

// taskLock is the task's start lock: a queue's start and a person's press of Start take it one after the other, so
// the second sees the first's record instead of making a worktree and an agent of its own.
func (l *Launcher) taskLock(taskID int64) *sync.Mutex {
	lock, _ := l.starting.LoadOrStore(taskID, &sync.Mutex{})
	return lock.(*sync.Mutex)
}

// Normalize fills the agent in, trims the names and refuses what cannot start: an unknown agent, no workspace or branch, a branch git would misread.
func (req *StartRequest) Normalize() error {
	if req.Agent == "" {
		req.Agent = "claude"
	}
	if req.Agent == "shell" || !sessions.KnownAgent(req.Agent) {
		return invalid(fmt.Sprintf("an agent is required, not %q", req.Agent))
	}
	req.Model, req.Args = strings.TrimSpace(req.Model), strings.TrimSpace(req.Args)
	if err := checkStart(req.Agent, req.Model, req.Args, req.DenyPrompts); err != nil {
		return invalid(err.Error())
	}
	req.Branch, req.Base = strings.TrimSpace(req.Branch), strings.TrimSpace(req.Base)
	if req.Workspace == "" || req.Branch == "" {
		return invalid("a workspace and a branch are required")
	}
	if !sessions.RefOK(req.Branch) || (req.Base != "" && !sessions.RefOK(req.Base)) {
		return invalid("branch names: no leading dash, no spaces, no ..")
	}
	return nil
}

// Start makes the worktree and starts the agent, records the run and hands the prompt over in the background; the task comes back as it stands.
// Bad input is ErrInvalid, herdr's refusal of the worktree is herdr's error, an agent that did not start is ErrAgentStart.
func (l *Launcher) Start(mc *machines.Machine, client coreapi.API, task Task, req StartRequest) (Task, error) {
	if err := req.Normalize(); err != nil {
		return Task{}, err
	}
	lock := l.taskLock(task.ID)
	lock.Lock()
	defer lock.Unlock()
	if l.Store.OpenRootRun(task.ID) {
		return Task{}, ErrAlreadyStarted
	}
	res, err := client.WorktreeCreate(req.Workspace, req.Branch, req.Base, "")
	if err != nil {
		return Task{}, err
	}
	included, includeErr := worktrees.Include(mc, res.Worktree.Path)
	pane := res.RootPane.PaneID
	args, _ := sessions.SplitArgs(req.Args)
	if err := sessions.StartAgentWith(client, pane, req.Agent, sessions.Start{Model: req.Model, Args: args, DenyPrompts: req.DenyPrompts}); err != nil {
		l.Watch.Refresh(mc)
		return Task{}, fmt.Errorf("the worktree %s is there, but %w: %v", res.Worktree.Branch, ErrAgentStart, err)
	}
	l.Watch.Refresh(mc)
	project, _ := l.Store.Project(task.ProjectID)
	run := Run{TaskID: task.ID, Machine: mc.ID(), Workspace: res.Workspace.WorkspaceID, Pane: pane, Dir: res.Worktree.Path, Branch: res.Worktree.Branch, Agent: req.Agent, ByQueue: req.Queued}
	if len(project.Automation.Stages) > 0 {
		run.Pipeline = PipelineOn
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" {
		prompt = Prompt(task, project, req.Groom)
	} else if req.Groom && !strings.HasPrefix(prompt, "/grill-me") {
		prompt = "/grill-me " + prompt
	}
	if run.Pipeline == PipelineOn {
		prompt += "\n\n" + StageAsk
	}
	run.Prompt = prompt
	run, err = l.Store.StartRun(run)
	if err != nil {
		l.abandon(mc, client, task, res)
		return Task{}, err
	}
	if note := includeNote(included, includeErr); note != "" {
		_, _ = l.Store.AddComment(task.ID, "remuda", note)
	}
	go l.deliver(mc, client, run, task, prompt)
	return l.Store.Get(task.ID)
}

// abandon takes down the workspace and worktree a start made when its run could not be recorded: another start owns
// the card, or the store refused, and an agent nobody tracks must not keep working.
func (l *Launcher) abandon(mc *machines.Machine, client coreapi.API, task Task, res *coreapi.WorktreeCreateResult) {
	if res == nil {
		return
	}
	if err := client.WorkspaceClose(res.Workspace.WorkspaceID); err != nil {
		_, _ = l.Store.AddComment(task.ID, "remuda", "The start could not be recorded, and its workspace is still open: close the workspace and remove the worktree by hand.")
		return
	}
	if out := worktrees.Tidy(mc, res.Worktree.Path, nil); !out.Removed {
		_, _ = l.Store.AddComment(task.ID, "remuda", "The start could not be recorded; its worktree stays: "+out.Kept)
	}
}

// StartStage starts a pipeline's next stage: its agent in a new tab of the previous stage's worktree — nobody watching,
// so denying what would wait on a permission prompt when the project's switch says so — the run recorded and the card
// moved to the stage's column, the prompt handed over in the background as a start's is.
func (l *Launcher) StartStage(mc *machines.Machine, client coreapi.API, prev Run, index int, stage Stage, prompt string) (Run, error) {
	task, err := l.Store.Get(prev.TaskID)
	if err != nil {
		return Run{}, err
	}
	project, err := l.Store.Project(task.ProjectID)
	if err != nil {
		return Run{}, err
	}
	tab, err := client.TabCreate(prev.Workspace, stage.Name)
	if err != nil {
		return Run{}, err
	}
	pane := tab.RootPane.PaneID
	kind := agentOr(stage.Agent)
	if err := sessions.StartAgentWith(client, pane, kind, sessions.Start{Model: stage.Model, DenyPrompts: project.Automation.Denies(kind)}); err != nil {
		l.Watch.Refresh(mc)
		return Run{}, fmt.Errorf("%w: %v", ErrAgentStart, err)
	}
	l.Watch.Refresh(mc)
	run, err := l.Store.StartStageRun(prev, index, stage, pane, prompt)
	if err != nil {
		return Run{}, err
	}
	go l.deliver(mc, client, run, task, prompt)
	return run, nil
}

// includeNote is the task's comment on the files the new worktree got from .worktreeinclude, or why it got none
func includeNote(included worktrees.Included, err error) string {
	if err != nil {
		return "The files the repository's .worktreeinclude names were not copied into the new worktree: " + err.Error()
	}
	return included.Words()
}

// deliver waits for the fresh agent and hands it the task; Claude Code's "trust this folder"
// question for the new worktree is answered yes, any other question is pushed to the person and waited for.
func (l *Launcher) deliver(mc *machines.Machine, client coreapi.API, run Run, task Task, prompt string) {
	handoff := sessions.Handoff{
		Input: l.Input, Client: client, Ref: events.PaneRef{Machine: mc.ID(), Pane: run.Pane},
		Prompt: prompt, Dir: run.Dir, Home: mc.Home(),
		Notify: func() {
			if l.Notify == nil {
				return
			}
			l.Notify(push.Payload{
				Machine: mc.ID(), Pane: run.Pane, Kind: "input",
				Title:   "Task " + task.Identifier + ": the agent asks something first",
				Body:    "Answer it in the pane and the task follows.",
				Tag:     fmt.Sprintf("task|%d", run.TaskID),
				Actions: []push.Action{{Action: "open", Title: "Open"}},
			})
		},
		Trusted: func() {
			_, _ = l.Store.AddComment(run.TaskID, "remuda", "Answered Claude Code's trust question for the new worktree `"+run.Dir+"`.")
		},
	}
	last, timedOut := handoff.Run()
	switch {
	case last == nil && !timedOut:
		_ = l.Store.SetRun(run.ID, RunRunning, "")
	case timedOut:
		msg := "the agent did not take the prompt within five minutes"
		if last != nil {
			msg += " (" + last.Error() + ")"
		}
		l.fail(run, "The task could not be handed to the agent: "+msg+". The worktree is there; send it by hand.")
	default:
		l.fail(run, "The task could not be handed to the agent: "+last.Error())
	}
}

// Redeliver hands a starting run's saved prompt over again after a restart of remuda cut the delivery short: the run is
// written with its prompt before anything is typed, so nothing is lost and the task does not fail with a worktree and
// no agent at work. A prompt already taken is noted as running before the restart, so only the moment between the send
// and that note can type it twice.
func (l *Launcher) Redeliver(run Run) {
	if run.Prompt == "" || l.Machines == nil {
		return
	}
	mc, err := l.Machines.Get(run.Machine)
	if err != nil {
		return
	}
	task, err := l.Store.Get(run.TaskID)
	if err != nil {
		return
	}
	go func() {
		// the run's window is six minutes: a minute for the machine to answer after remuda comes up, the delivery's five
		deadline := time.Now().Add(time.Minute)
		for {
			if client, _, err := mc.Ready(); err == nil {
				l.deliver(mc, client, run, task, run.Prompt)
				return
			}
			if time.Now().After(deadline) {
				l.fail(run, "The task could not be handed to the agent: "+mc.Label()+" did not answer in a minute. The worktree is there; send it by hand.")
				return
			}
			time.Sleep(2 * time.Second)
		}
	}()
}

// fail closes a starting run as failed, unless the sweep closed it meanwhile.
func (l *Launcher) fail(run Run, note string) {
	if cur, err := l.Store.Run(run.ID); err != nil || cur.State != RunStarting {
		return
	}
	_ = l.Store.SetRun(run.ID, RunFailed, note)
	_, _ = l.Store.AddComment(run.TaskID, "remuda", note)
	_ = l.Store.StopPipeline(run.ID, "the prompt never reached the agent")
}
