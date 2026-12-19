package teleport

import (
	"errors"
	"fmt"
	"path"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/chat"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/feed"
	"github.com/dev1antdev/remuda/internal/handover"
	"github.com/dev1antdev/remuda/internal/jobs"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/recap"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/watch"
)

// The use case of moving an agent's work to another machine: the targets it could land in, the move itself as a job
// whose every step is its log, and the finished result kept for the page to read.

// ErrInvalid is a request the move cannot take: bad arguments, a Windows machine, a checkout that cannot travel.
var ErrInvalid = errors.New("invalid request")

// ErrNotFound is a machine, a pane, a target or a job that is not there.
var ErrNotFound = errors.New("not found")

// ErrUnreachable is a machine whose core does not answer.
var ErrUnreachable = errors.New("unreachable")

// ErrNoRunner is a server with no job runner to run the move on.
var ErrNoRunner = errors.New("no job runner")

// HeldError is herdr on the source or the target machine: the move cannot start or land while it runs there.
type HeldError struct{ Reason string }

func (e *HeldError) Error() string { return e.Reason }

// kind tags a refusal with its HTTP meaning while keeping its own words.
type kind struct {
	tag error
	err error
}

func (k kind) Error() string { return k.err.Error() }
func (k kind) Unwrap() error { return k.tag }

func invalid(err error) error     { return kind{ErrInvalid, err} }
func notFound(err error) error    { return kind{ErrNotFound, err} }
func unreachable(err error) error { return kind{ErrUnreachable, err} }

// Keep is how long a finished move's result answers the page.
const Keep = 10 * time.Minute

// Target is a connected machine and the checkouts the work may land in there, the same repository's first.
type Target struct {
	Machine   string     `json:"machine"`
	Label     string     `json:"label"`
	Checkouts []Checkout `json:"checkouts"`
	Error     string     `json:"error,omitempty"`
}

// Survey is the source's work as it stands and every machine's checkouts it could land in.
type Survey struct {
	Source  Source   `json:"source"`
	Words   string   `json:"words"`
	Targets []Target `json:"targets"`
}

// Request is what a move asks: the pane, the machine and checkout to land in, the agent to carry on and how it starts.
type Request struct {
	Pane   string
	Target string
	Folder string
	Agent  string
	Start  sessions.Start
	Turns  *int
}

// Result is a move as the page reads it once its job ended: where the agent now is.
type Result struct {
	Machine string `json:"machine"`
	Pane    string `json:"pane,omitempty"`
	Dir     string `json:"dir,omitempty"`
	Branch  string `json:"branch,omitempty"`
}

// entry is one kept result with the moment its move ended.
type entry struct {
	mu     sync.Mutex
	result Result
	ended  time.Time
}

// Service moves the work an agent is doing to another machine and keeps the finished moves for the page.
type Service struct {
	Machines    *machines.Manager
	Watch       *watch.Watcher
	Jobs        *jobs.Runner
	Chat        *chat.Service
	Feed        *feed.Service
	HerdrMayRun func(machineID string) string
	FirstPrompt func(client coreapi.API, ref events.PaneRef, prompt, place string) error

	now     func() time.Time
	results sync.Map // job id → *entry
}

// Targets is the work in the pane's checkout as it stands, and every connected machine's checkouts it could land in.
func (s *Service) Targets(source *machines.Machine, paneID string) (Survey, error) {
	_, dir, err := s.source(source, paneID)
	if err != nil {
		return Survey{}, err
	}
	if source.Windows() {
		return Survey{}, invalid(errors.New(NotWithWindows))
	}
	src, err := Inspect(source, dir)
	if err != nil {
		return Survey{}, invalid(err)
	}
	var connected []*machines.Machine
	for _, m := range s.Machines.List() {
		if state, _ := m.State(); state == machines.StateConnected {
			connected = append(connected, m)
		}
	}
	targets := make([]Target, len(connected))
	var wg sync.WaitGroup
	for i, m := range connected {
		wg.Add(1)
		go func() {
			defer wg.Done()
			target := Target{Machine: m.ID(), Label: m.Label(), Checkouts: []Checkout{}}
			if m.Windows() {
				target.Error = NotWithWindows
				targets[i] = target
				return
			}
			var dirs []string
			if snap, _ := s.Watch.Snapshot(m.ID()); snap != nil {
				dirs = snap.WorkspaceDirs()
			}
			found, err := Checkouts(m, dirs, src)
			if err != nil {
				target.Error = err.Error()
			}
			for _, c := range found {
				if m.ID() != source.ID() || c.Dir != src.Root {
					target.Checkouts = append(target.Checkouts, c)
				}
			}
			targets[i] = target
		}()
	}
	wg.Wait()
	return Survey{Source: src, Words: src.Words(), Targets: targets}, nil
}

// Move carries the pane's work to the target machine as a job; the result is kept for the page once it ends.
func (s *Service) Move(source *machines.Machine, req Request) (string, error) {
	if !path.IsAbs(req.Folder) {
		return "", invalid(errors.New("the folder on the target must be an absolute path"))
	}
	if s.Jobs == nil {
		return "", ErrNoRunner
	}
	if reason := s.held(source.ID()); reason != "" { // its herdr agents may still be in the checkout this would close
		return "", &HeldError{reason}
	}
	pane, dir, err := s.source(source, req.Pane)
	if err != nil {
		return "", err
	}
	target, err := s.Machines.Get(req.Target)
	if err != nil {
		return "", notFound(err)
	}
	if named, ok := target.Canonical(req.Folder); ok {
		req.Folder = named
	} // one spelling: the folder as the target machine names it
	if reason := s.held(target.ID()); reason != "" { // the move writes a checkout there
		return "", &HeldError{reason}
	}
	if source.Windows() || target.Windows() {
		return "", invalid(errors.New(NotWithWindows))
	}
	client, _, err := target.Ready()
	if err != nil {
		return "", unreachable(err)
	}
	lastN := 3
	if req.Turns != nil {
		lastN = *req.Turns
	}
	gist := s.gist(source, pane, lastN)
	to := sessions.AgentLabel(req.Agent)
	result := &entry{result: Result{Machine: target.ID()}}
	move := Move{Source: source, SourceDir: dir, Target: target, TargetDir: req.Folder,
		BeforeLand: func() error { // herdr started there while the work was on its way: nothing lands
			if reason := s.held(target.ID()); reason != "" {
				return errors.New(reason)
			}
			return nil
		},
		Start: func(landed Landed, src Source) error {
			snap, _ := s.Watch.Snapshot(target.ID())
			place, err := sessions.StartIn(client, snap, landed.Dir, "", to, req.Agent, req.Start)
			s.Watch.Refresh(target)
			if err != nil {
				return err
			}
			result.mu.Lock()
			result.result.Pane = place.Pane
			result.mu.Unlock()
			prompt := Preamble(source.Label(), dir, src, landed, target.Label())
			if gist != "" {
				prompt += "\n" + gist
			}
			go s.FirstPrompt(client, events.PaneRef{Machine: target.ID(), Pane: place.Pane}, prompt, landed.Branch)
			return nil
		}}
	title := fmt.Sprintf("Move the work in %s to %s", path.Base(dir), target.Label())
	command := fmt.Sprintf("# from %s (%s) to %s (%s):\n# the branch, its commits and the uncommitted work into a new worktree there, then %s with the handover", source.Label(), dir, target.Label(), req.Folder, to)
	job := s.Jobs.Run(target, title, command, func(say func(string)) error {
		if gist == "" && pane.Agent != "" {
			say("no conversation to carry: the agent there starts with where the work came from")
		}
		landed, err := move.Run(say)
		result.mu.Lock()
		result.result.Dir, result.result.Branch = landed.Dir, landed.Branch
		result.mu.Unlock()
		if err != nil {
			return err
		}
		say(fmt.Sprintf("done: %s carries on in %s on %s; the agent on %s keeps running until you close it", to, landed.Dir, target.Label(), source.Label()))
		if s.Feed != nil {
			s.Feed.Add(feed.Entry{Kind: "teleport", Machine: target.ID(), Pane: result.result.Pane, Title: "Moved " + path.Base(dir) + " to " + target.Label(), Body: landed.Branch + " · " + to})
		}
		result.mu.Lock()
		result.ended = s.clock()
		result.mu.Unlock()
		return nil
	})
	// a finished move's answer goes with the next one: the page has it long before, and the map would only grow
	now := s.clock()
	s.results.Range(func(key, value any) bool {
		if done, ok := value.(*entry); ok {
			done.mu.Lock()
			old := !done.ended.IsZero() && now.Sub(done.ended) > Keep
			done.mu.Unlock()
			if old {
				s.results.Delete(key)
			}
		}
		return true
	})
	s.results.Store(job.ID, result)
	return job.ID, nil
}

// Result is where the move's agent is, as far as the move got; false for an unknown or expired job.
func (s *Service) Result(job string) (Result, bool) {
	value, ok := s.results.Load(job)
	if !ok {
		return Result{}, false
	}
	result := value.(*entry)
	result.mu.Lock()
	defer result.mu.Unlock()
	if !result.ended.IsZero() && s.clock().Sub(result.ended) > Keep {
		s.results.Delete(job)
		return Result{}, false
	}
	return result.result, true
}

func (s *Service) clock() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

// held is why herdr on the machine stops the move, "" when it does not.
func (s *Service) held(machineID string) string {
	if s.HerdrMayRun == nil {
		return ""
	}
	return s.HerdrMayRun(machineID)
}

// source is the pane asked for and the folder its workspace works in.
func (s *Service) source(mc *machines.Machine, paneID string) (*coreapi.PaneInfo, string, error) {
	snap, err := s.Watch.Snapshot(mc.ID())
	if snap == nil {
		return nil, "", notFound(err)
	}
	pane := snap.Pane(paneID)
	if pane == nil {
		return nil, "", notFound(fmt.Errorf("pane %s not found", paneID))
	}
	dir := pane.Dir()
	if ws := snap.Workspace(pane.WorkspaceID); ws != nil {
		if d := snap.WorkspaceDir(ws); d != "" {
			dir = d
		}
	}
	if dir == "" {
		return nil, "", notFound(errors.New("the pane's folder is not known"))
	}
	return pane, dir, nil
}

// gist is the pane's conversation summed up as the handover's text; "" for a shell or one that cannot be read.
func (s *Service) gist(mc *machines.Machine, pane *coreapi.PaneInfo, lastN int) string {
	if pane.Agent == "" || s.Chat == nil {
		return ""
	}
	conv, err := s.Chat.Open(mc, pane.PaneID, "", "", false)
	if err != nil || conv.Path == "" {
		return ""
	}
	turns, err := conv.Turns()
	if err != nil {
		return ""
	}
	return handover.Text(pane.AgentName(), recap.Of(turns, time.Time{}), turns, lastN)
}
