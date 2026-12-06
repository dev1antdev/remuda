package server

// skillshare's own dashboard (internal/skillshare): its state on a machine, its start at the person's press, and the
// cockpit listener it is opened on, a preview of the machine's own that only the person reaches.

import (
	"errors"
	"net/http"

	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/preview"
	"github.com/dev1antdev/remuda/internal/skillshare"
)

func (s *Server) skillshareRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/skillshare/{machine}", s.handleSkillshareStatus)
	api.HandleFunc("POST /api/skillshare/{machine}/start", s.handleSkillshareStart)
	api.HandleFunc("POST /api/skillshare/{machine}/open", s.handleSkillshareOpen)
}

// skillshareMachine resolves the machine of the path, answering 404 itself; nil when skillshare is off.
func (s *Server) skillshareMachine(w http.ResponseWriter, r *http.Request) (*machines.Machine, bool) {
	if s.Skillshare == nil {
		httpErr(w, http.StatusNotFound, errors.New("skillshare is off on this remuda"))
		return nil, false
	}
	mc, err := s.Machines.Get(r.PathValue("machine"))
	if err != nil {
		httpErr(w, http.StatusNotFound, err)
		return nil, false
	}
	return mc, true
}

// handleSkillshareStatus is GET /api/skillshare/{machine}: its version, whether it is set up, and whether its
// dashboard answers.
func (s *Server) handleSkillshareStatus(w http.ResponseWriter, r *http.Request) {
	mc, ok := s.skillshareMachine(w, r)
	if !ok {
		return
	}
	st, err := s.Skillshare.Status(mc)
	if err != nil {
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, st)
}

// handleSkillshareStart is POST /api/skillshare/{machine}/start: skillshare's dashboard started there, at the press.
func (s *Server) handleSkillshareStart(w http.ResponseWriter, r *http.Request) {
	mc, ok := s.skillshareMachine(w, r)
	if !ok {
		return
	}
	st, err := s.Skillshare.Start(mc)
	if skillshareStartProblem(w, err) {
		return
	}
	writeJSON(w, st)
}

// skillshareStartProblem answers a failed start itself: 409 for a machine already starting one, or refusing it until
// the person acts there; 502 otherwise. False when there was no error.
func skillshareStartProblem(w http.ResponseWriter, err error) bool {
	var refused *skillshare.Refused
	switch {
	case errors.Is(err, skillshare.ErrBusy):
		httpErr(w, http.StatusConflict, err)
	case errors.As(err, &refused):
		httpErr(w, http.StatusConflict, refused)
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
	default:
		return false
	}
	return true
}

// handleSkillshareOpen is POST /api/skillshare/{machine}/open: the machine's dashboard opened on a cockpit port of its
// own, or the one it already has, and its address for this caller.
func (s *Server) handleSkillshareOpen(w http.ResponseWriter, r *http.Request) {
	mc, ok := s.skillshareMachine(w, r)
	if !ok {
		return
	}
	host, signIn := previewAddress(r)
	d, err := s.Skillshare.Open(mc, host, signIn)
	if skillshareOpenProblem(w, err) {
		return
	}
	writeJSON(w, d)
}

// skillshareOpenProblem answers a failed open itself: 409 before the dashboard runs, 503 while the tailnet is not up,
// 502 otherwise. False when there was no error.
func skillshareOpenProblem(w http.ResponseWriter, err error) bool {
	switch {
	case errors.Is(err, skillshare.ErrNotRunning):
		httpErr(w, http.StatusConflict, err)
	case errors.Is(err, preview.ErrNotReady):
		httpErr(w, http.StatusServiceUnavailable, err)
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
	default:
		return false
	}
	return true
}
