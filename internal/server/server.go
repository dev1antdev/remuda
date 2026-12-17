// Package server is remuda's HTTP and WebSocket adapter: every route is a
// thin handler that reads the request, asks one service and writes the
// answer. The roster and chat go over REST, live terminal bytes over a
// WebSocket, and /api/health and /api/login are the only two routes
// outside the token guard.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/dev1antdev/remuda/internal/arena"
	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/awake"
	"github.com/dev1antdev/remuda/internal/backup"
	"github.com/dev1antdev/remuda/internal/budget"
	"github.com/dev1antdev/remuda/internal/chat"
	"github.com/dev1antdev/remuda/internal/code"
	"github.com/dev1antdev/remuda/internal/collisions"
	"github.com/dev1antdev/remuda/internal/complete"
	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/drift"
	"github.com/dev1antdev/remuda/internal/feed"
	"github.com/dev1antdev/remuda/internal/filetree"
	"github.com/dev1antdev/remuda/internal/ghissues"
	"github.com/dev1antdev/remuda/internal/gitops"
	"github.com/dev1antdev/remuda/internal/gitstage"
	"github.com/dev1antdev/remuda/internal/gitsync"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/icons"
	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/live"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notequeue"
	"github.com/dev1antdev/remuda/internal/notes"
	"github.com/dev1antdev/remuda/internal/opinion"
	"github.com/dev1antdev/remuda/internal/ports"
	"github.com/dev1antdev/remuda/internal/prefs"
	"github.com/dev1antdev/remuda/internal/preview"
	"github.com/dev1antdev/remuda/internal/progress"
	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/quick"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/recap"
	"github.com/dev1antdev/remuda/internal/recipes"
	"github.com/dev1antdev/remuda/internal/repos"
	"github.com/dev1antdev/remuda/internal/resources"
	"github.com/dev1antdev/remuda/internal/retire"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/said"
	"github.com/dev1antdev/remuda/internal/scenes"
	"github.com/dev1antdev/remuda/internal/schedule"
	"github.com/dev1antdev/remuda/internal/scratch"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/skillshare"
	"github.com/dev1antdev/remuda/internal/sleep"
	"github.com/dev1antdev/remuda/internal/subagents"
	"github.com/dev1antdev/remuda/internal/teleport"
	"github.com/dev1antdev/remuda/internal/timelapse"
	"github.com/dev1antdev/remuda/internal/triggers"
	"github.com/dev1antdev/remuda/internal/tsnetx"
	"github.com/dev1antdev/remuda/internal/undo"
	"github.com/dev1antdev/remuda/internal/updates"
	"github.com/dev1antdev/remuda/internal/usage"
	buildversion "github.com/dev1antdev/remuda/internal/version"
	"github.com/dev1antdev/remuda/internal/watch"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// Server holds the services the routes answer from; the app fills it in and hands out Handler.
type Server struct {
	Machines    *machines.Manager
	Watch       *watch.Watcher
	Input       *sessions.Input
	Chat        *chat.Service
	Updates     *updates.Service
	Push        *push.Service
	Feed        *feed.Service
	Radar       *radar.Tracker
	Said        *said.Tracker
	PRs         *prstatus.Tracker
	Recap       *recap.Service
	Usage       *usage.Tracker
	UsageDays   *usage.Book // the year's days for the heatmap, each read once
	Budgets     *budget.Service
	Health      *health.Collector
	HerdrMayRun func(machineID string) string // why a write must wait there (herdr's server may still run), "" when it surely does not
	Review      *review.Store
	Schedules   *schedule.Store
	Quick       *quick.Store
	Recipes     *recipes.Store
	Prefs       *prefs.Store
	Code        *code.Service
	Complete    *complete.Service // what the composer offers at a slash or an @
	Tailscale   func() tsnetx.Status
	Guard       *auth.Guard
	Keys        *auth.Keys // the agents' tasks-only keys, listed and revoked in Settings
	UI          fs.FS
	Live        *live.Hub            // the page's event stream, nil without one
	Awake       *awake.Service       // the machines kept awake while their agents work
	Icons       *icons.Store         // the icon the person gave each folder of the sidebar
	Notes       *notes.Store         // the note the person keeps on each checkout
	NoteQueue   *notequeue.Store     // the notes queued for each pane's agent, one queue for every device
	Progress    *progress.Store      // the agents' own progress lines on their workspaces' cards
	Arena       *arena.Service       // one prompt to several agents side by side
	Limits      *limits.Service      // the agents' subscription windows, the hits and the bookings to continue after a reset
	Scratch     *scratch.Store       // the floating terminal's shell on each machine
	Jira        *jira.Service        // the person's Jira site and the issues their agents' work names
	Backup      *backup.Service      // the cockpit's state dir copied to another machine, nightly and on demand
	Previews    *preview.Service     // the machines' dev servers opened on the cockpit, nil without
	Skillshare  *skillshare.Service  // skillshare's own dashboard on each machine, opened as a preview at the person's press
	SelfPort    int                  // the port of -addr, never offered as a preview
	SearchIndex string               // the local machine's search index (search.IndexPath of the state dir), "" scans every time
	HerdrStops  bool                 // stops herdr's server on a machine moved to remuda-core at the person's press; never a scratch instance
	Opinions    *opinion.Service     // the second opinions another agent gave on a folder's changes
	Subagents   *subagents.Tracker   // how many subagents each Claude Code pane's conversation runs, for the sidebar's tree
	Retire      *retire.Service      // what is set to a model or mode being retired, nil without
	Timelapse   *timelapse.Recorder  // what the agents' screens did while they worked
	Triggers    *triggers.Service    // the person's rules on what a pane prints, and the dev servers offered as previews
	Drift       *drift.Service       // how every machine is set up, side by side
	Collisions  *collisions.Service  // the workspaces of one repository changing the same files, nil without
	Undo        *undo.Service        // the agents' turns kept to be undone, and the undo at the person's word
	Scenes      *scenes.Service      // the morning set-ups and the evening tidies, run at the person's press
	GitOps      *gitops.Service      // git's writes on a checkout at the person's press, refused while an agent works there
	Stage       *gitstage.Service    // the Changes lens's git writes, each at the person's press; nil writes nothing
	Repos       *repos.Store         // each repository's project settings: worktree defaults, the setup script, the run actions
	Creations   *worktrees.Creations // the worktrees being made in the background, shown on the roster until done
	Ports       *ports.Tracker       // the ports the machines' processes listen on, matched to their workspaces
	Resources   *resources.Service   // what the machines' terminals weigh on them, for the status bar
	Sleep       *sleep.Service       // the workspaces put to sleep and woken at the person's press, and the resume switches
	Issues      *ghissues.Service    // a GitHub repository's issues, read and written through gh on the machine as the person
	Sync        *gitsync.Service     // every repository at a glance, fetched, pulled and pushed at the person's press

	streams      termStreams
	trees        filetree.Service // the project tree's folders, each checkout's git status read once for a few seconds
	teleportOnce sync.Once        // the move's service is built once, both mounts of Handler sharing its results
	teleport     *teleport.Service
	removing     removing // the worktrees a removal is taking, so no workspace opens on one meanwhile
}

// Handler mounts every route: each context registers its own, the static page comes last, and the guard wraps all but two.
func (s *Server) Handler() http.Handler {
	api := http.NewServeMux()
	s.rosterRoutes(api)
	s.resourceRoutes(api)
	s.machineRoutes(api)
	s.awakeRoutes(api)
	s.sessionRoutes(api)
	s.chatRoutes(api)
	s.fileRoutes(api)
	s.pushRoutes(api)
	s.searchRoutes(api)
	s.usageRoutes(api)
	s.budgetRoutes(api)
	s.quickRoutes(api)
	s.recipeRoutes(api)
	s.prefsRoutes(api)
	s.scheduleRoutes(api)
	s.reviewRoutes(api)
	s.changesRoutes(api)
	s.codeRoutes(api)
	s.updateRoutes(api)
	s.recoverRoutes(api)
	s.closedRoutes(api)
	s.terminalRoutes(api)
	s.screenRoutes(api)
	s.questionRoutes(api)
	s.answerRoutes(api)
	s.feedRoutes(api)
	s.recapRoutes(api)
	s.handoverRoutes(api)
	s.forkRoutes(api)
	s.prRoutes(api)
	s.ghprRoutes(api)
	s.liveRoutes(api)
	s.deviceRoutes(api)
	s.agentKeyRoutes(api)
	s.viewerKeyRoutes(api)
	s.completeRoutes(api)
	s.iconRoutes(api)
	s.noteRoutes(api)
	s.noteQueueRoutes(api)
	s.progressRoutes(api)
	s.teleportRoutes(api)
	s.arenaRoutes(api)
	s.limitRoutes(api)
	s.scratchRoutes(api)
	s.jiraRoutes(api)
	s.backupRoutes(api)
	s.leftoverRoutes(api)
	s.worktreeRoutes(api)
	s.repoRoutes(api)
	s.previewRoutes(api)
	s.skillshareRoutes(api)
	s.opinionRoutes(api)
	s.timelapseRoutes(api)
	s.triggerRoutes(api)
	s.driftRoutes(api)
	s.undoRoutes(api)
	s.sceneRoutes(api)
	s.gitRoutes(api)
	s.sleepRoutes(api)
	s.issueRoutes(api)
	s.syncRoutes(api)
	api.Handle("GET /", s.staticHandler())

	// the only two routes outside the token guard
	root := http.NewServeMux()
	root.HandleFunc("GET /api/health", s.handleHealth)
	root.HandleFunc("POST /api/login", s.Guard.HandleLogin)
	root.Handle("/", s.Guard.Middleware(s.viewerOwnGuard(api)))
	return secureHeaders(csrfGuard(root))
}

// handleHealth answers from the watcher's cache, unauthenticated: it never asks herdr and says only what the peer probe needs.
// A server says so: it has no herdr of its own, so another cockpit must never take it for a peer to relay terminals through.
func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if s.Machines.Server() {
		writeJSON(w, map[string]any{"ok": true, "herdr": false, "server": true, "version": buildversion.Build})
		return
	}
	snap, err := s.Watch.Snapshot(machines.LocalID)
	if snap == nil || err != nil {
		writeJSON(w, map[string]any{"ok": true, "herdr": false})
		return
	}
	writeJSON(w, map[string]any{"ok": true, "herdr": true, "version": buildversion.Build})
}

// appCSP is what the page may load and do; inline styles because xterm and React set them on
// elements, ws:/wss: spelled out because some browsers do not read 'self' for WebSockets.
const appCSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; " +
	"font-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"

// plainHostname is a host a CSP host-source can spell.
var plainHostname = regexp.MustCompile(`^[A-Za-z0-9.-]+$`)

// pageCSP is appCSP with frame-src widened to the page's own host on any port, when that host is a plain name: a
// skillshare dashboard is framed on a cockpit port of its own (internal/skillshare).
func pageCSP(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(r.Host); err == nil {
		host = h
	}
	if !plainHostname.MatchString(host) {
		return appCSP
	}
	return strings.Replace(appCSP, "frame-src 'self'", "frame-src 'self' "+scheme+"://"+host+":*", 1)
}

// secureHeaders puts nosniff, Referrer-Policy, X-Frame-Options, HSTS over TLS and the page's CSP on every response but the code-server proxy's and the file viewer's bytes; a folder icon's picture sets a sandbox of its own over it.
func secureHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		if r.TLS != nil {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		if !strings.HasPrefix(r.URL.Path, "/code/") {
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("Referrer-Policy", "same-origin")
			h.Set("X-Frame-Options", "SAMEORIGIN")
			if !strings.HasPrefix(r.URL.Path, "/api/fs/file") {
				h.Set("Content-Security-Policy", pageCSP(r))
			}
		}
		next.ServeHTTP(w, r)
	})
}

// fetchSiteOK says a request is not cross-site by Fetch Metadata: absent, same-origin and none pass.
func fetchSiteOK(r *http.Request) bool {
	site := r.Header.Get("Sec-Fetch-Site")
	return site == "" || site == "same-origin" || site == "none"
}

// csrfGuard refuses cross-origin mutations and WebSocket upgrades by Sec-Fetch-Site and Origin.
// The cookie's SameSite=Lax is per site, not per origin: another port on the same host would get it.
func csrfGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mutation := r.Method != http.MethodGet && r.Method != http.MethodHead || strings.EqualFold(r.Header.Get("Upgrade"), "websocket")
		if mutation && !fetchSiteOK(r) {
			http.Error(w, "cross-origin request refused", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			if u, err := url.Parse(origin); err != nil || !strings.EqualFold(u.Host, r.Host) {
				http.Error(w, "cross-origin request refused", http.StatusForbidden)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// fromThePage says a request is the page's own: not cross-site by Fetch Metadata, and carrying the header only the
// page's own fetch sends (X-Remuda-Page: 1) or a bearer token (a non-browser client holding the token). A link, a
// form or a navigation from another site carries neither, even over plain http where browsers send no Fetch Metadata.
func fromThePage(r *http.Request) bool {
	return fetchSiteOK(r) && (r.Header.Get("X-Remuda-Page") == "1" || strings.HasPrefix(r.Header.Get("Authorization"), "Bearer "))
}

// ---- the helpers every handler uses ----

// pathID is a numeric path segment as an id: a bad one is the caller's 400.
func pathID(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil || id <= 0 {
		httpErr(w, http.StatusBadRequest, errors.New("bad id"))
		return 0, false
	}
	return id, true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func httpErr(w http.ResponseWriter, code int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]any{"error": err.Error()})
}

// rpcErr reports a failed herdr call: herdr's own refusals are the caller's problem (4xx), anything else the bridge's (502).
func rpcErr(w http.ResponseWriter, err error) {
	httpErr(w, rpcStatus(err), err)
}

// rpcStatus is the status rpcErr answers an error with.
func rpcStatus(err error) int {
	var he *coreapi.Error
	if errors.As(err, &he) {
		return http.StatusBadRequest
	}
	return http.StatusBadGateway
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		httpErr(w, 400, fmt.Errorf("bad request body: %v", err))
		return false
	}
	return true
}

// cutBetweenLetters keeps at most max bytes of s, ending between characters rather than inside one.
func cutBetweenLetters(s string, max int) string {
	if len(s) <= max {
		return s
	}
	for max > 0 && !utf8.RuneStart(s[max]) {
		max--
	}
	return s[:max]
}

// machineFor finds the request's machine: ?machine=, the X-Remuda-Machine header, or the id a POST body carried; empty means local.
func (s *Server) machineFor(r *http.Request, bodyID string) (*machines.Machine, error) {
	id := r.URL.Query().Get("machine")
	if id == "" {
		id = r.Header.Get("X-Remuda-Machine")
	}
	if id == "" {
		id = bodyID
	}
	return s.Machines.Get(id)
}

// ready resolves the machine and its live client, answering 404/502 itself.
func (s *Server) ready(w http.ResponseWriter, r *http.Request, bodyID string) (*machines.Machine, coreapi.API, coreapi.Terminals, bool) {
	mc, err := s.machineFor(r, bodyID)
	if err != nil {
		httpErr(w, 404, err)
		return nil, nil, nil, false
	}
	client, attach, err := mc.Ready()
	if err != nil {
		httpErr(w, 502, err)
		return nil, nil, nil, false
	}
	return mc, client, attach, true
}

// findPane is a pane from the watcher's cache, or why not: its own "no snapshot yet" is the answer the routes give
// when the machine has not been read.
func (s *Server) findPane(mc *machines.Machine, paneID string) (*coreapi.PaneInfo, error) {
	pane, _, err := s.Watch.LookupPane(mc.ID(), paneID)
	if err != nil {
		return nil, err
	}
	if pane != nil {
		return pane, nil
	}
	return nil, fmt.Errorf("pane %s not found", paneID)
}

// ---- static ----

func (s *Server) staticHandler() http.Handler {
	fileServer := http.FileServer(http.FS(s.UI))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path == "" {
			path = "index.html"
		}
		if _, err := fs.Stat(s.UI, path); err != nil {
			if strings.HasPrefix(path, "api/") {
				httpErr(w, http.StatusNotFound, errors.New("no such route"))
				return
			}
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/"
			fileServer.ServeHTTP(w, r2)
			return
		}
		if strings.HasPrefix(path, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		fileServer.ServeHTTP(w, r)
	})
}

// ListenAndServe runs the server until ctx is cancelled.
func ListenAndServe(ctx context.Context, addr string, h http.Handler) error {
	// header and idle timeouts only: WebSockets and the 25 s long-poll live longer than any read or write deadline
	srv := &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	select {
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	case err := <-errCh:
		return err
	}
}
