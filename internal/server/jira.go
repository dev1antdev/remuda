package server

import (
	"context"
	"errors"
	"net/http"

	"github.com/dev1antdev/remuda/internal/jira"
)

// Jira: the person's site and token (the token never shown back), a test of them, the issues their list reads and one
// issue whole. Not an agent key's routes: an agent reads the chips on the roster, and Jira is asked only for what the
// person does here.

func (s *Server) jiraRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/jira", s.handleJira)
	api.HandleFunc("PUT /api/jira", s.handleJiraPut)
	api.HandleFunc("DELETE /api/jira", s.handleJiraDelete)
	api.HandleFunc("POST /api/jira/test", s.handleJiraTest)
	api.HandleFunc("GET /api/jira/search", s.handleJiraSearch)
	api.HandleFunc("GET /api/jira/issue", s.handleJiraIssue)
}

// handleJiraSearch is GET /api/jira/search?jql=&q=: the issues the person's list names, the text searched for narrowing
// it, and whether the site has more.
func (s *Server) handleJiraSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	ctx, cancel := context.WithTimeout(r.Context(), 3*jira.Timeout)
	defer cancel()
	found, err := s.Jira.Search(ctx, q.Get("jql"), q.Get("q"))
	switch {
	case errors.Is(err, jira.ErrNotConfigured):
		httpErr(w, http.StatusConflict, err)
		return
	case errors.Is(err, jira.ErrQuery):
		httpErr(w, http.StatusBadRequest, err)
		return
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, found)
}

// handleJiraIssue is GET /api/jira/issue?key=: one issue whole, its description as Markdown.
func (s *Server) handleJiraIssue(w http.ResponseWriter, r *http.Request) {
	key, ok := jira.KeyOf(r.URL.Query().Get("key"))
	if !ok {
		httpErr(w, http.StatusBadRequest, errors.New("a Jira issue is named by its key, like CRMOPS-6279, or its address"))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*jira.Timeout)
	defer cancel()
	full, err := s.Jira.Full(ctx, key)
	switch {
	case errors.Is(err, jira.ErrNotFound):
		httpErr(w, http.StatusNotFound, err)
		return
	case errors.Is(err, jira.ErrNotConfigured):
		httpErr(w, http.StatusConflict, err)
		return
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, full)
}

func (s *Server) handleJira(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Jira.Store.View())
}

func (s *Server) handleJiraPut(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Site    string `json:"site"`
		Account string `json:"account"`
		Token   string `json:"token"` // empty keeps the one kept
	}
	if !decode(w, r, &req) {
		return
	}
	if err := s.Jira.Replace(req.Site, req.Account, req.Token); err != nil {
		httpErr(w, http.StatusBadRequest, err)
		return
	}
	s.rosterMoved()
	writeJSON(w, s.Jira.Store.View())
}

func (s *Server) handleJiraDelete(w http.ResponseWriter, r *http.Request) {
	if err := s.Jira.Clear(); err != nil {
		httpErr(w, http.StatusInternalServerError, err)
		return
	}
	s.rosterMoved()
	writeJSON(w, s.Jira.Store.View())
}

// handleJiraTest is the Settings' Test: who the account is and how many projects it sees, or why not.
func (s *Server) handleJiraTest(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*jira.Timeout)
	defer cancel()
	who, projects, err := s.Jira.Test(ctx)
	if err != nil {
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	writeJSON(w, map[string]any{"ok": true, "who": who, "projects": projects})
}
