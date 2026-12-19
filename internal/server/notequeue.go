package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/notequeue"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// Queued notes: one queue per pane, shared by every device of the person (internal/notequeue). Every change carries
// the revision or the note text the device saw; a send goes through sessions.Input.Submit, as /api/submit does, and
// a 409 carries the current queue so the page shows it. The person's alone: a viewer link or an agent key gets 403.

func (s *Server) noteQueueRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/queue", s.handleQueueGet)
	api.HandleFunc("POST /api/queue/add", s.handleQueueAdd)
	api.HandleFunc("POST /api/queue/edit", s.handleQueueEdit)
	api.HandleFunc("POST /api/queue/order", s.handleQueueOrder)
	api.HandleFunc("POST /api/queue/drop", s.handleQueueDrop)
	api.HandleFunc("POST /api/queue/send", s.handleQueueSend)
}

type queueReq struct {
	Machine string      `json:"machine"`
	Dir     string      `json:"dir"`
	Pane    string      `json:"pane"`
	Version string      `json:"version"`
	ID      string      `json:"id"`
	Base    string      `json:"base"`
	Text    string      `json:"text"`
	IDs     []string    `json:"ids"`
	Notes   []queueNote `json:"notes"`
	Moved   bool        `json:"moved"`
}

type queueNote struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// queueMachine is the machine a request names, as mc.ID(); a 404 for one the fleet does not know.
func (s *Server) queueMachine(w http.ResponseWriter, r *http.Request, id string) (string, bool) {
	if s.Machines == nil {
		return id, true
	}
	mc, err := s.machineFor(r, id)
	if err != nil {
		httpErr(w, 404, fmt.Errorf("unknown machine %q", id))
		return "", false
	}
	return mc.ID(), true
}

func (s *Server) handleQueueGet(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if strings.TrimSpace(q.Get("pane")) == "" {
		httpErr(w, http.StatusBadRequest, notequeue.ErrNoPane)
		return
	}
	machine, ok := s.queueMachine(w, r, "")
	if !ok {
		return
	}
	writeJSON(w, s.NoteQueue.Get(notequeue.Key{Machine: machine, Dir: q.Get("dir"), Pane: q.Get("pane")}))
}

func (s *Server) handleQueueAdd(w http.ResponseWriter, r *http.Request) {
	var req queueReq
	if !decode(w, r, &req) {
		return
	}
	machine, ok := s.queueMachine(w, r, req.Machine)
	if !ok {
		return
	}
	notes := make([]notequeue.Note, 0, len(req.Notes))
	for _, n := range req.Notes {
		notes = append(notes, notequeue.Note{ID: n.ID, Text: n.Text})
	}
	q, err := s.NoteQueue.Add(notequeue.Key{Machine: machine, Dir: req.Dir, Pane: req.Pane}, notes, req.Moved)
	writeQueueAnswer(w, q, err)
}

func (s *Server) handleQueueEdit(w http.ResponseWriter, r *http.Request) {
	var req queueReq
	if !decode(w, r, &req) {
		return
	}
	machine, ok := s.queueMachine(w, r, req.Machine)
	if !ok {
		return
	}
	q, err := s.NoteQueue.Edit(notequeue.Key{Machine: machine, Dir: req.Dir, Pane: req.Pane}, req.ID, req.Base, req.Text)
	writeQueueAnswer(w, q, err)
}

func (s *Server) handleQueueOrder(w http.ResponseWriter, r *http.Request) {
	var req queueReq
	if !decode(w, r, &req) {
		return
	}
	machine, ok := s.queueMachine(w, r, req.Machine)
	if !ok {
		return
	}
	q, err := s.NoteQueue.Order(notequeue.Key{Machine: machine, Dir: req.Dir, Pane: req.Pane}, req.Version, req.IDs)
	writeQueueAnswer(w, q, err)
}

func (s *Server) handleQueueDrop(w http.ResponseWriter, r *http.Request) {
	var req queueReq
	if !decode(w, r, &req) {
		return
	}
	machine, ok := s.queueMachine(w, r, req.Machine)
	if !ok {
		return
	}
	q, err := s.NoteQueue.Drop(notequeue.Key{Machine: machine, Dir: req.Dir, Pane: req.Pane}, req.ID, req.Base)
	writeQueueAnswer(w, q, err)
}

func (s *Server) handleQueueSend(w http.ResponseWriter, r *http.Request) {
	var req queueReq
	if !decode(w, r, &req) {
		return
	}
	mc, client, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	key := notequeue.Key{Machine: mc.ID(), Dir: req.Dir, Pane: req.Pane}
	deliver := func(text string) error {
		return s.Input.Submit(client, events.PaneRef{Machine: mc.ID(), Pane: key.Pane}, text)
	}
	sent, q, err := s.NoteQueue.Send(key, req.Version, req.IDs, deliver, sessions.Untouched)
	if err != nil {
		switch {
		case errors.Is(err, notequeue.ErrNoPane), errors.Is(err, notequeue.ErrBadID), errors.Is(err, notequeue.ErrEmpty),
			errors.Is(err, notequeue.ErrTooLong):
			httpErr(w, http.StatusBadRequest, err)
		case errors.Is(err, notequeue.ErrStale), errors.Is(err, notequeue.ErrEdited), errors.Is(err, notequeue.ErrSending),
			errors.Is(err, notequeue.ErrUncertain), errors.Is(err, notequeue.ErrFull), sessions.NotDelivered(err):
			writeQueueErr(w, http.StatusConflict, err, q)
		case sent == "":
			// the reservation could not be saved: nothing was delivered
			writeQueueErr(w, http.StatusInternalServerError, err, q)
		default:
			var he *coreapi.Error
			if errors.As(err, &he) {
				writeQueueErr(w, http.StatusBadRequest, err, q)
				return
			}
			writeQueueErr(w, http.StatusBadGateway, err, q)
		}
		return
	}
	s.noteSent(r.Context(), mc.ID(), key.Pane, sent, false)
	writeJSON(w, map[string]any{"sent": sent, "queue": q})
}

// writeQueueAnswer writes the queue for a change, or the refusal: a 400 without the queue, a 409 with it, anything
// else a 500.
func writeQueueAnswer(w http.ResponseWriter, q notequeue.Queue, err error) {
	if err == nil {
		writeJSON(w, map[string]any{"queue": q})
		return
	}
	switch {
	case errors.Is(err, notequeue.ErrNoPane), errors.Is(err, notequeue.ErrBadID), errors.Is(err, notequeue.ErrEmpty),
		errors.Is(err, notequeue.ErrTooLong):
		httpErr(w, http.StatusBadRequest, err)
	case errors.Is(err, notequeue.ErrStale), errors.Is(err, notequeue.ErrEdited), errors.Is(err, notequeue.ErrSending),
		errors.Is(err, notequeue.ErrUncertain), errors.Is(err, notequeue.ErrFull):
		writeQueueErr(w, http.StatusConflict, err, q)
	default:
		httpErr(w, http.StatusInternalServerError, err)
	}
}

// writeQueueErr is a refusal that carries the queue as it is now, so the stale page shows it and the person decides.
func writeQueueErr(w http.ResponseWriter, status int, err error, q notequeue.Queue) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": err.Error(), "queue": q})
}
