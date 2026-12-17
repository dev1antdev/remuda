package server

import (
	"net/http"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/roster"
	buildversion "github.com/dev1antdev/remuda/internal/version"
)

// The roster: every machine with herdr's hierarchy, workspace → tabs → panes, as the sidebar draws it. The model is
// internal/roster; this file is the route, its headers and the ETag — the caches are touched when somebody looks.

func (s *Server) rosterRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/roster", s.handleRoster)
}

// roster is the model's sources, built on every call: the ports, the resources and the tailnet are set after the
// Server is built.
func (s *Server) roster() roster.Sources {
	return roster.Sources{
		Machines: s.Machines, Watch: s.Watch, Radar: s.Radar, Said: s.Said, PRs: s.PRs, Usage: s.Usage,
		Limits: s.Limits, Subagents: s.Subagents, Triggers: s.Triggers, Review: s.Review, Icons: s.Icons,
		Push: s.Push, Notes: s.Notes, Progress: s.Progress, Jira: s.Jira, Ports: s.Ports, Collisions: s.Collisions, Sleep: s.Sleep,
		Scratch: s.Scratch, Health: s.Health, Awake: s.Awake, Updates: s.Updates, Retire: s.Retire, Feed: s.Feed,
		Budgets: s.Budgets, Creations: s.Creations, Tailscale: s.Tailscale, Hidden: s.viewerOwn,
	}
}

// handleRoster serves every machine from the watcher's cache, with an ETag so an unchanged roster is a 304.
func (s *Server) handleRoster(w http.ResponseWriter, r *http.Request) {
	s.PRs.Touch()       // somebody is looking: the pull requests named are worth reading again
	s.Jira.Touch()      // and the Jira issues the workspaces name
	s.Subagents.Touch() // and the subagents the conversations run
	s.Ports.Touch()     // and the ports the workspaces' processes listen on
	viewer := auth.IsViewer(r.Context())
	// login_url binds the cockpit's node to whoever opens it first: a viewer or an agent key gets the state alone
	restricted := viewer || auth.CallerName(r.Context()) != ""
	body, etag := s.roster().Body(viewer, restricted)
	w.Header().Set("X-Remuda-Version", buildversion.Build) // a page older than the server offers a reload
	if s.Input != nil && s.Input.Receipts != nil {
		w.Header().Set("X-Remuda-Boot", s.Input.Receipts.Boot()) // the process the page may ask about a send it lost: another is a restart
	}
	if viewer {
		w.Header().Set("X-Remuda-Viewer", "1") // a viewer link signed this page in: it draws, and hides every control that would type or change
	}
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	w.Write(body)
}

// RosterETag is the roster's ETag as it stands: the live hub announces a change when it moves.
func (s *Server) RosterETag() string {
	_, etag := s.rosterBody()
	return etag
}

// rosterBody is the roster as the person gets it, with its ETag, from the caches alone.
func (s *Server) rosterBody() ([]byte, string) { return s.rosterFor(false, false) }

// rosterFor is the roster as served: a viewer's and a restricted caller's, as handleRoster asks it. Kept for the tests
// that read the body without a request.
func (s *Server) rosterFor(viewer, restricted bool) ([]byte, string) {
	return s.roster().Body(viewer, restricted)
}

// sessionsFromSnapshot is the model's layout for a test or a caller that holds a snapshot already.
func (s *Server) sessionsFromSnapshot(machineID string, snap *coreapi.Snapshot) []roster.Session {
	return s.roster().Sessions(machineID, snap)
}

// issuesOf is the Jira issues a session is about, for a test of the model's own.
func (s *Server) issuesOf(machineID string, session roster.Session) []jira.Issue {
	return s.roster().Issues(machineID, session)
}

// modelsMoved is a recipe, a schedule or a project's agents changed: what is set to a model being retired is looked
// for again, and the page told
func (s *Server) modelsMoved() {
	if s.Retire != nil {
		s.Retire.Moved()
	}
	s.rosterMoved()
}
