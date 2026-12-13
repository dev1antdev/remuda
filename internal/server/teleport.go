package server

import (
	"errors"
	"fmt"
	"net/http"
	"path"

	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/teleport"
)

// An agent's work moved to another machine: the checkout's branch, commits and uncommitted changes land in a new
// worktree of the same repository there, and an agent the person picks carries on with the conversation's gist. The
// use case is internal/teleport's Service; this file is the three routes over it.

func (s *Server) teleportRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/teleport/targets", s.handleTeleportTargets)
	api.HandleFunc("POST /api/teleport", s.handleTeleport)
	api.HandleFunc("GET /api/teleport/{job}", s.handleTeleportResult)
}

type teleportReq struct {
	Machine string `json:"machine"`
	Pane    string `json:"pane"`
	Target  string `json:"target"` // the machine the work goes to
	Folder  string `json:"folder"` // a checkout of the same repository there
	Agent   string `json:"agent"`
	Model   string `json:"model"`
	Args    string `json:"args"`
	Turns   *int   `json:"turns"` // the last exchanges carried in full; 3 when unsaid
}

// teleporter is the move's service, built once and shared by both mounts of Handler: the results outlive a route.
func (s *Server) teleporter() *teleport.Service {
	s.teleportOnce.Do(func() {
		service := &teleport.Service{
			Machines: s.Machines, Watch: s.Watch, Chat: s.Chat, Feed: s.Feed,
			HerdrMayRun: s.HerdrMayRun, FirstPrompt: s.firstPrompt,
		}
		if s.Updates != nil {
			service.Jobs = s.Updates.Jobs
		}
		s.teleport = service
	})
	return s.teleport
}

// teleportErr writes a refusal as the code the API has always given it.
func teleportErr(w http.ResponseWriter, err error) {
	var held *teleport.HeldError
	switch {
	case errors.As(err, &held):
		httpErr(w, http.StatusConflict, err)
	case errors.Is(err, teleport.ErrNotFound):
		httpErr(w, http.StatusNotFound, err)
	case errors.Is(err, teleport.ErrUnreachable):
		httpErr(w, http.StatusBadGateway, err)
	case errors.Is(err, teleport.ErrNoRunner):
		httpErr(w, http.StatusServiceUnavailable, err)
	case errors.Is(err, teleport.ErrInvalid):
		httpErr(w, http.StatusBadRequest, err)
	default:
		httpErr(w, http.StatusInternalServerError, err)
	}
}

// handleTeleportTargets is GET /api/teleport/targets?machine&pane: the work in the pane's checkout as it stands, and
// every connected machine's checkouts it could land in.
func (s *Server) handleTeleportTargets(w http.ResponseWriter, r *http.Request) {
	mc, _, _, ok := s.ready(w, r, "")
	if !ok {
		return
	}
	survey, err := s.teleporter().Targets(mc, r.URL.Query().Get("pane"))
	if err != nil {
		teleportErr(w, err)
		return
	}
	writeJSON(w, survey)
}

// handleTeleport is POST /api/teleport: the move runs as a job on the target machine, every step in its log; the
// answer is the job, and GET /api/teleport/{job} says where the agent is once it ended.
func (s *Server) handleTeleport(w http.ResponseWriter, r *http.Request) {
	var req teleportReq
	if !decode(w, r, &req) {
		return
	}
	if req.Agent == "" || req.Agent == "shell" || !sessions.KnownAgent(req.Agent) {
		httpErr(w, 400, fmt.Errorf("an agent to carry on is required, not %q", req.Agent))
		return
	}
	if !path.IsAbs(req.Folder) {
		httpErr(w, 400, errors.New("the folder on the target must be an absolute path"))
		return
	}
	start, err := (&createReq{Agent: req.Agent, Model: req.Model, Args: req.Args}).start()
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	mc, _, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	job, err := s.teleporter().Move(mc, teleport.Request{
		Pane: req.Pane, Target: req.Target, Folder: req.Folder, Agent: req.Agent, Start: start, Turns: req.Turns,
	})
	if err != nil {
		teleportErr(w, err)
		return
	}
	writeJSON(w, map[string]any{"job": job})
}

// handleTeleportResult is GET /api/teleport/{job}: where the agent carrying on is, as far as the move got.
func (s *Server) handleTeleportResult(w http.ResponseWriter, r *http.Request) {
	result, ok := s.teleporter().Result(r.PathValue("job"))
	if !ok {
		httpErr(w, 404, errors.New("no such move"))
		return
	}
	writeJSON(w, result)
}
