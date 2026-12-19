package server

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/progress"
)

// Progress: each agent pane's own progress line, written by its agent through the door — the one write an agent's
// key makes — and carried on the roster as session.progress, apart from the person's note.

func (s *Server) progressRoutes(api *http.ServeMux) {
	api.HandleFunc("PUT /api/progress", s.handleProgress)
}

type progressReq struct {
	Machine string `json:"machine"`
	Pane    string `json:"pane"`
	Text    string `json:"text"`
}

// keyHolds says whether the agent key calling may write progress for the machine with that id now: the local
// machine yes; a remote only with the very key remuda holds for that registration (its current door key).
func keyHolds(key auth.Key, machineID, doorKey string) bool {
	if machineID == machines.LocalID {
		return true
	}
	return doorKey != "" && key.Is(doorKey)
}

// handleProgress is PUT /api/progress {machine?, pane, text}: the pane's agent's progress line kept, or cleared
// when the text is empty. It answers the update as kept.
func (s *Server) handleProgress(w http.ResponseWriter, r *http.Request) {
	if s.Progress == nil {
		httpErr(w, http.StatusServiceUnavailable, errors.New("this remuda keeps no progress updates"))
		return
	}
	var req progressReq
	if !decode(w, r, &req) {
		return
	}
	mc, ok := s.progressMachine(w, r, req.Machine)
	if !ok {
		return
	}
	pane, err := s.findPane(mc, strings.TrimSpace(req.Pane))
	if err != nil {
		httpErr(w, http.StatusNotFound, err)
		return
	}
	update, err := s.Progress.Publish(mc.ID(), pane, req.Text)
	if err != nil {
		progressErr(w, err)
		return
	}
	s.rosterMoved()
	writeJSON(w, update)
}

// progressMachine is the machine a progress write is for: a key caller's is the machine its key was minted for (the
// body's machine is ignored), the person's is the one asked for. A remote is written to only with the key remuda
// holds for it now.
func (s *Server) progressMachine(w http.ResponseWriter, r *http.Request, bodyID string) (*machines.Machine, bool) {
	if key, ok := auth.CallerKey(r.Context()); ok {
		if key.Machine == "" {
			httpErr(w, http.StatusForbidden, errors.New("this key names no machine: remuda gives the machine a new one when it next connects there"))
			return nil, false
		}
		mc, err := s.Machines.Get(key.Machine)
		if err != nil {
			httpErr(w, http.StatusNotFound, err)
			return nil, false
		}
		if !keyHolds(key, mc.ID(), mc.DoorKey()) {
			httpErr(w, http.StatusForbidden, fmt.Errorf("this key is not the one remuda holds for %s now: the machine gets its key again when remuda next connects there", mc.Label()))
			return nil, false
		}
		return mc, true
	}
	mc, err := s.machineFor(r, bodyID)
	if err != nil {
		httpErr(w, http.StatusNotFound, err)
		return nil, false
	}
	return mc, true
}

// progressErr answers what the page got wrong as a 400 or 409 and a failed write as a 500.
func progressErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, progress.ErrNoAgent):
		httpErr(w, http.StatusConflict, err)
	case errors.Is(err, progress.ErrTooLong), errors.Is(err, progress.ErrNotText):
		httpErr(w, http.StatusBadRequest, err)
	default:
		httpErr(w, http.StatusInternalServerError, err)
	}
}
