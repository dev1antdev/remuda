package worktrees

// The worktrees being made in the background: what the sidebar shows of them, and what a failed one keeps so it can
// be retried or dismissed. In memory only — a restart drops them, as the jobs runner's.

import (
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/state"
)

// The steps of a creation, as the sidebar names them.
const (
	StepQueued   = "queued"
	StepFetch    = "fetch"
	StepCheckout = "checkout"
	StepFiles    = "files"
	StepSetup    = "setup"
	StepAgent    = "agent"
)

// Creation is one worktree being made in the background, as the sidebar shows it.
type Creation struct {
	ID        string    `json:"id"`
	Root      string    `json:"root"` // the repository's main folder, as the sidebar names its folder
	Branch    string    `json:"branch"`
	Name      string    `json:"name,omitempty"` // the workspace name the person typed
	Step      string    `json:"step"`           // queued | fetch | checkout | files | setup | agent
	Failed    bool      `json:"failed,omitempty"`
	Error     string    `json:"error,omitempty"` // git's or the core's last line, for a failed one
	Workspace string    `json:"-"`               // the workspace once it opened
	Started   time.Time `json:"started"`
}

// creation is the record kept for one Creation: its machine, the request it repeats on Retry, and the action of its
// first plan, for the warning words alone.
type creation struct {
	Creation
	machine     string
	req         Request
	firstAction string
}

// Creations keeps the worktrees being made in the background and says on every change. One per process; its mutexes
// per repository serialise the fetch and checkout of one repository's worktrees.
type Creations struct {
	OnChange func()           // called after every change, outside the lock
	Clock    func() time.Time // the moment a creation started; nil for time.Now

	mu    sync.Mutex
	byID  map[string]*creation
	repos map[string]*sync.Mutex
}

// NewCreations is an empty registry.
func NewCreations() *Creations {
	return &Creations{byID: map[string]*creation{}, repos: map[string]*sync.Mutex{}}
}

func (c *Creations) now() time.Time {
	if c.Clock != nil {
		return c.Clock()
	}
	return time.Now()
}

func (c *Creations) notify() {
	c.mu.Lock()
	fn := c.OnChange
	c.mu.Unlock()
	if fn != nil {
		fn()
	}
}

// Begin records a creation of the branch in the repository at req.Root; one of the same machine, repository and
// branch already going or failed is refused with ErrBusy.
func (c *Creations) Begin(machine string, req Request, branch, firstAction string) (string, error) {
	root := req.Root
	c.mu.Lock()
	for _, e := range c.byID {
		if e.machine == machine && e.Root == root && e.Branch == branch {
			failed := e.Failed
			c.mu.Unlock()
			if failed {
				return "", busy(fmt.Errorf("a worktree of %s failed to be made: retry or dismiss it in the sidebar", branch))
			}
			return "", busy(fmt.Errorf("a worktree of %s is being made already", branch))
		}
	}
	id := state.NewID()
	c.byID[id] = &creation{
		Creation: Creation{ID: id, Root: root, Branch: branch, Name: strings.TrimSpace(req.Name), Step: StepQueued, Started: c.now()},
		machine:  machine, req: copyRequest(req), firstAction: firstAction,
	}
	c.mu.Unlock()
	c.notify()
	return id, nil
}

func copyRequest(req Request) Request {
	req.Start.Args = slices.Clone(req.Start.Args)
	return req
}

// Step says which step the creation is on.
func (c *Creations) Step(id, step string) {
	c.mu.Lock()
	e := c.byID[id]
	if e == nil || e.Step == step {
		c.mu.Unlock()
		return
	}
	e.Step = step
	c.mu.Unlock()
	c.notify()
}

// Opened notes the workspace the creation opened.
func (c *Creations) Opened(id, workspace string) {
	c.mu.Lock()
	e := c.byID[id]
	if e == nil {
		c.mu.Unlock()
		return
	}
	e.Workspace = workspace
	c.mu.Unlock()
	c.notify()
}

// Fail marks the creation failed at the step with the reason.
func (c *Creations) Fail(id, step string, err error) {
	c.mu.Lock()
	e := c.byID[id]
	if e == nil {
		c.mu.Unlock()
		return
	}
	e.Step, e.Failed, e.Error = step, true, err.Error()
	c.mu.Unlock()
	c.notify()
}

// Finish forgets a creation that ended, either way.
func (c *Creations) Finish(id string) {
	c.mu.Lock()
	if _, ok := c.byID[id]; !ok {
		c.mu.Unlock()
		return
	}
	delete(c.byID, id)
	c.mu.Unlock()
	c.notify()
}

// failed is the request a failed creation repeats on Retry, and the action its first plan had.
func (c *Creations) failed(machine, id string) (Request, string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.byID[id]
	if e == nil || e.machine != machine {
		return Request{}, "", notFound(errors.New("no worktree creation " + id))
	}
	if !e.Failed {
		return Request{}, "", busy(errors.New("it is being made already"))
	}
	return copyRequest(e.req), e.firstAction, nil
}

// Retrying marks a failed creation as going again.
func (c *Creations) Retrying(machine, id string) error {
	c.mu.Lock()
	e := c.byID[id]
	if e == nil || e.machine != machine {
		c.mu.Unlock()
		return notFound(errors.New("no worktree creation " + id))
	}
	if !e.Failed {
		c.mu.Unlock()
		return busy(errors.New("it is being made already"))
	}
	e.Failed, e.Error, e.Step = false, "", StepQueued
	c.mu.Unlock()
	c.notify()
	return nil
}

// Dismiss forgets a failed creation; nothing on the machine is touched.
func (c *Creations) Dismiss(machine, id string) error {
	c.mu.Lock()
	e := c.byID[id]
	if e == nil || e.machine != machine {
		c.mu.Unlock()
		return notFound(errors.New("no worktree creation " + id))
	}
	if !e.Failed {
		c.mu.Unlock()
		return busy(errors.New("it is still being made"))
	}
	delete(c.byID, id)
	c.mu.Unlock()
	c.notify()
	return nil
}

// request is the request and first action the creation at id keeps; false when the machine's records are gone.
func (c *Creations) request(machine, id string) (Request, string, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.byID[id]
	if e == nil || e.machine != machine {
		return Request{}, "", false
	}
	return copyRequest(e.req), e.firstAction, true
}

// Of is the machine's creations, oldest first, as copies the caller may keep.
func (c *Creations) Of(machine string) []Creation {
	c.mu.Lock()
	out := []Creation{}
	for _, e := range c.byID {
		if e.machine == machine {
			out = append(out, e.Creation)
		}
	}
	c.mu.Unlock()
	sort.Slice(out, func(i, j int) bool {
		if !out[i].Started.Equal(out[j].Started) {
			return out[i].Started.Before(out[j].Started)
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// Forget drops every creation of a machine that is gone.
func (c *Creations) Forget(machine string) {
	c.mu.Lock()
	for id, e := range c.byID {
		if e.machine == machine {
			delete(c.byID, id)
		}
	}
	c.mu.Unlock()
	c.notify()
}

// repo is the mutex that makes one repository's worktrees' fetch and checkout run one at a time.
func (c *Creations) repo(machine, root string) *sync.Mutex {
	key := machine + "\x00" + root
	c.mu.Lock()
	defer c.mu.Unlock()
	m := c.repos[key]
	if m == nil {
		m = &sync.Mutex{}
		c.repos[key] = m
	}
	return m
}
