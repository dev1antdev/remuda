package server

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/repos"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// The New worktree dialog's routes, after Orca's: what a repository offers a new worktree (its branches and
// checkouts, origin's issues and pull requests through gh on its machine, a number looked up), a fetch from origin at
// the person's press, and the create itself — herdr's worktree.create around git's fetch and upstream, the setup script,
// the agent. The person's only: neither a viewer link nor an agent's key reaches them.

func (s *Server) worktreeRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/worktrees/source", s.handleWorktreeSource)
	api.HandleFunc("GET /api/worktrees/github", s.handleWorktreeGitHub)
	api.HandleFunc("GET /api/worktrees/lookup", s.handleWorktreeLookup)
	api.HandleFunc("POST /api/worktrees/fetch", s.handleWorktreeFetch)
	api.HandleFunc("GET /api/worktrees/{id}/removal", s.handleWorktreeRemoval)
	api.HandleFunc("POST /api/worktrees/{id}/remove", s.handleWorktreeRemoveAsShown)
}

// handleWorktreeSource is GET /api/worktrees/source?machine&dir: the repository the folder is in, read on its machine,
// with the project's settings and the machine's home for the dialog's ~ paths.
func (s *Server) handleWorktreeSource(w http.ResponseWriter, r *http.Request) {
	mc, _, _, ok := s.ready(w, r, "")
	if !ok {
		return
	}
	src, err := repos.Read(mc, r.URL.Query().Get("dir"))
	if err != nil {
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, map[string]any{
		"source":   src,
		"settings": s.repoSettings(mc.ID(), r.URL.Query().Get("dir")), // by the folder the sidebar names the repository by, as the run button and the settings read it,
		"home":     mc.Home(),
		"root":     worktrees.Root(mc.Home()),
		"setup":    !mc.Windows(), // a Windows PC's panes run PowerShell: no setup script is typed there
	})
}

func (s *Server) repoSettings(machineID, root string) repos.Settings {
	if s.Repos == nil {
		return repos.Settings{}
	}
	return s.Repos.Get(machineID, root)
}

// handleWorktreeGitHub is GET /api/worktrees/github?machine&repo: the open issues and pull requests, or the sentence
// that says why there are none to show.
func (s *Server) handleWorktreeGitHub(w http.ResponseWriter, r *http.Request) {
	mc, _, _, ok := s.ready(w, r, "")
	if !ok {
		return
	}
	lists, err := repos.ListOpen(mc, r.URL.Query().Get("repo"))
	if err != nil {
		writeJSON(w, map[string]any{"issues": []repos.Issue{}, "prs": []repos.PR{}, "trouble": ghTrouble(mc, err)})
		return
	}
	for _, trouble := range []*string{&lists.IssuesTrouble, &lists.PRsTrouble} {
		if *trouble != "" {
			*trouble = ghTrouble(mc, errors.New(*trouble))
		}
	}
	writeJSON(w, lists)
}

// ghTrouble is why gh could not read GitHub on the machine, as a sentence.
func ghTrouble(mc *machines.Machine, err error) string {
	if errors.Is(err, repos.ErrNoGH) {
		return fmt.Sprintf("gh is not installed on %s: install it and sign in (gh auth login) to start from an issue or a pull request.", mc.Label())
	}
	return fmt.Sprintf("gh on %s answered: %s", mc.Label(), err)
}

// handleWorktreeLookup is GET /api/worktrees/lookup?machine&repo&number: a number neither list holds, asked of GitHub.
func (s *Server) handleWorktreeLookup(w http.ResponseWriter, r *http.Request) {
	mc, _, _, ok := s.ready(w, r, "")
	if !ok {
		return
	}
	number, _ := strconv.Atoi(r.URL.Query().Get("number"))
	found, err := repos.Lookup(mc, r.URL.Query().Get("repo"), number)
	if err != nil {
		httpErr(w, http.StatusBadGateway, errors.New(ghTrouble(mc, err)))
		return
	}
	writeJSON(w, found)
}

// handleWorktreeFetch is POST /api/worktrees/fetch {machine, root}: git fetch --prune origin, at the person's press,
// never while an agent works or asks in that checkout.
func (s *Server) handleWorktreeFetch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Machine string `json:"machine"`
		Root    string `json:"root"`
	}
	if !decode(w, r, &req) {
		return
	}
	mc, _, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	if busy := s.busyIn(mc.ID(), req.Root); busy != "" {
		httpErr(w, http.StatusConflict, fmt.Errorf("%s: fetch once it rests", busy))
		return
	}
	if err := repos.Fetch(mc, req.Root); err != nil {
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

// busyIn says, as the start of a sentence, why git must not write in the folder now: an agent there works or asks, or
// its turn is still ending; "" when nothing stands in the way.
func (s *Server) busyIn(machineID, folder string) string {
	if s.Undo == nil || folder == "" {
		return ""
	}
	if s.Undo.Working != nil {
		if agent := s.Undo.Working(machineID, folder); agent != "" {
			return agent + " works or asks there"
		}
	}
	if s.Undo.Tracker != nil && s.Undo.Tracker.Going(machineID, folder) {
		return "an agent's turn is still ending there"
	}
	return ""
}

// newWorktreeReq is the New worktree dialog's Create: the branch and what it was picked from, the repository, whether
// to run its setup script, and the agent as every create route takes it.
type newWorktreeReq struct {
	createReq
	Root  string         `json:"root"`
	Pick  worktrees.Pick `json:"pick"`
	Setup string         `json:"setup"` // run | skip; "" leaves it to the project's settings
}

// handleNewWorktree is POST /api/worktrees: with a pick, the dialog's create (worktrees.Service.New); without one, the
// plain worktree.create of a branch on a base, as the API has always taken it.
func (s *Server) handleNewWorktree(w http.ResponseWriter, r *http.Request) {
	var req newWorktreeReq
	if !decode(w, r, &req) {
		return
	}
	if req.Pick.Kind == "" {
		s.createWith(w, r, &req.createReq, plainWorktree)
		return
	}
	s.newWorktree(w, r, &req)
}

// worktrees is the create's service over the server's own parts; it holds no state, so a call may build one.
func (s *Server) worktrees() *worktrees.Service {
	var notify func(push.Payload)
	if s.Push != nil {
		notify = s.Push.Notify
	}
	return &worktrees.Service{
		Repos: s.Repos, Watch: s.Watch, Input: s.Input, Notify: notify, FirstPrompt: s.firstPrompt,
	}
}

// newWorktree is the dialog's create: the request as worktrees.Service takes it, and its refusals as the API gives them.
func (s *Server) newWorktree(w http.ResponseWriter, r *http.Request, req *newWorktreeReq) {
	start, err := req.start()
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	mc, client, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	answer, err := s.worktrees().New(mc, client, worktrees.Request{
		Root: req.Root, Workspace: req.Workspace, Name: req.Name, Branch: req.Branch, Base: req.Base,
		Setup: req.Setup, Agent: req.Agent, Prompt: req.Prompt, Pick: req.Pick, Start: start,
	})
	if err != nil {
		switch {
		case errors.Is(err, worktrees.ErrInvalid):
			httpErr(w, 400, err)
		case errors.Is(err, worktrees.ErrUnreachable):
			httpErr(w, http.StatusBadGateway, err)
		default: // herdr's own refusal of the create: its code, as rpcErr gives it
			rpcErr(w, err)
		}
		return
	}
	writeJSON(w, answer)
}
