package server

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/feed"
)

// The activity panel: what happened across the agents, newest first.

func (s *Server) feedRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/feed", s.handleFeed)
	api.HandleFunc("POST /api/feed/read", s.handleFeedRead)
	api.HandleFunc("POST /api/feed/clear", s.handleFeedClear)
}

// handleFeed is GET /api/feed?limit=N (default 100): the newest entries.
func (s *Server) handleFeed(w http.ResponseWriter, r *http.Request) {
	limit := 100
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= feed.Max+feed.MaxRequests {
			limit = n
		}
	}
	entries := s.Feed.List(limit)
	if auth.IsViewer(r.Context()) {
		entries = s.viewerFeed(entries)
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]any{"entries": entries})
}

// handleFeedRead is POST /api/feed/read {entries, read}: marks the entries named read (true) or unread; each is named
// by its number and its moment.
func (s *Server) handleFeedRead(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Entries []feed.Ref `json:"entries"`
		Read    *bool      `json:"read"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Read == nil {
		httpErr(w, http.StatusBadRequest, errors.New("read is required: true to mark the entries read, false unread"))
		return
	}
	if !checkRefs(w, req.Entries) {
		return
	}
	changed, err := s.Feed.Mark(req.Entries, *req.Read)
	if err != nil {
		httpErr(w, http.StatusInternalServerError, err)
		return
	}
	if changed > 0 {
		s.rosterMoved()
	}
	writeJSON(w, map[string]any{"changed": changed, "unread": s.Feed.Unread()})
}

// handleFeedClear is POST /api/feed/clear {entries}: deletes the read entries named whose pane asks nothing now; a
// request its core still waits on stays.
func (s *Server) handleFeedClear(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Entries []feed.Ref `json:"entries"`
	}
	if !decode(w, r, &req) {
		return
	}
	if !checkRefs(w, req.Entries) {
		return
	}
	cleared, err := s.Feed.Clear(req.Entries)
	if err != nil {
		httpErr(w, http.StatusInternalServerError, err)
		return
	}
	if cleared > 0 {
		s.rosterMoved()
	}
	writeJSON(w, map[string]any{"cleared": cleared, "unread": s.Feed.Unread()})
}

// checkRefs refuses a list of entries no page can send: empty, too long, or a ref missing its number or moment.
func checkRefs(w http.ResponseWriter, refs []feed.Ref) bool {
	if len(refs) < 1 || len(refs) > feed.Max+feed.MaxRequests {
		httpErr(w, http.StatusBadRequest, fmt.Errorf("name between 1 and %d activity entries", feed.Max+feed.MaxRequests))
		return false
	}
	for _, ref := range refs {
		if ref.ID <= 0 || ref.At.IsZero() {
			httpErr(w, http.StatusBadRequest, errors.New("each entry needs its id and at"))
			return false
		}
	}
	return true
}
