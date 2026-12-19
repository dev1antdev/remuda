package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/sent"
	"github.com/dev1antdev/remuda/internal/sessions"
	"github.com/dev1antdev/remuda/internal/text"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// Sessions: workspaces, tabs and worktrees made and closed through herdr, and what people type into panes.

func (s *Server) sessionRoutes(api *http.ServeMux) {
	api.HandleFunc("POST /api/sessions", s.handleNewWorkspace)
	api.HandleFunc("DELETE /api/sessions/{id}", s.handleWorkspaceClose)
	api.HandleFunc("PATCH /api/sessions/{id}", s.renameHandler(coreapi.API.WorkspaceRename))
	api.HandleFunc("POST /api/tabs", s.handleNewTab)
	api.HandleFunc("DELETE /api/tabs/{id}", s.closeHandler(coreapi.API.TabClose))
	api.HandleFunc("PATCH /api/tabs/{id}", s.renameHandler(coreapi.API.TabRename))
	api.HandleFunc("POST /api/worktrees", s.handleNewWorktree)
	api.HandleFunc("POST /api/submit", s.handleSubmit)
	api.HandleFunc("POST /api/submit/{id}/check", s.handleSubmitCheck)
	api.HandleFunc("POST /api/keys", s.handleKeys)
	api.HandleFunc("POST /api/seen", s.handleSeen)
}

type createReq struct {
	Machine   string `json:"machine"`
	Workspace string `json:"workspace"`
	Name      string `json:"name"`
	Dir       string `json:"dir"`
	Branch    string `json:"branch"`
	Base      string `json:"base"`
	Agent     string `json:"agent"`
	Resume    string `json:"resume"` // a session id of the folder's: the agent comes back to that conversation
	Model     string `json:"model"`  // the model as the agent's CLI names it, "" for its default
	Args      string `json:"args"`   // extra arguments as the person typed them, split like a shell would
	Prompt    string `json:"prompt"` // a first prompt, handed over once the agent is up
}

// start is what the request asks of the agent beyond its kind, or the reason it cannot be asked.
func (req *createReq) start() (sessions.Start, error) {
	start := sessions.Start{Resume: req.Resume, Model: strings.TrimSpace(req.Model)}
	if req.Agent == "" || req.Agent == "shell" {
		if start.Resume != "" || start.Model != "" || strings.TrimSpace(req.Args) != "" || strings.TrimSpace(req.Prompt) != "" {
			return start, errors.New("a session to resume, a model, arguments or a first prompt need an agent")
		}
		return start, nil
	}
	if start.Resume != "" && !text.SessionID(start.Resume) {
		return start, errors.New("resume needs a session id")
	}
	args, err := sessions.SplitArgs(req.Args)
	if err != nil {
		return start, err
	}
	start.Args = args
	if _, err := sessions.StartArgs(req.Agent, start); err != nil {
		return start, err
	}
	return start, nil
}

// create is the one path for every "make a container, start an agent in it" request.
// The agent kind is checked before any RPC: an unknown one must not leave an orphaned container.
func (s *Server) create(w http.ResponseWriter, r *http.Request, build builder) {
	var req createReq
	if !decode(w, r, &req) {
		return
	}
	s.createWith(w, r, &req, build)
}

// builder makes the container an agent starts in: its id, its pane and what the answer says of it besides.
type builder func(*machines.Machine, coreapi.API, *createReq) (id string, pane *coreapi.PaneInfo, extra map[string]any, err error)

// createWith is create for a request already read.
func (s *Server) createWith(w http.ResponseWriter, r *http.Request, req *createReq, build builder) {
	if !sessions.KnownAgent(req.Agent) {
		httpErr(w, 400, fmt.Errorf("unknown agent %q", req.Agent))
		return
	}
	start, err := req.start()
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	mc, client, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	id, pane, extra, err := build(mc, client, req)
	if err != nil {
		rpcErr(w, err)
		return
	}
	resp := map[string]any{"id": id, "pane": pane.PaneID}
	for k, v := range extra {
		resp[k] = v
	}
	prompt := strings.TrimSpace(req.Prompt)
	if req.Agent != "" && req.Agent != "shell" {
		if err := sessions.StartAgentWith(client, pane.PaneID, req.Agent, start); err != nil {
			resp["agent_error"] = err.Error()
			if prompt != "" {
				resp["agent_error"] = err.Error() + " (the first prompt was not sent)"
			}
		} else if prompt != "" {
			go s.firstPrompt(client, events.PaneRef{Machine: mc.ID(), Pane: pane.PaneID}, prompt, firstPromptPlace(req, extra))
		}
	}
	s.Watch.Refresh(mc)
	writeJSON(w, resp)
}

// firstPrompt delivers the prompt a person wrote for the agent they just started; a failure is a note in the activity, with the pane to open.
func (s *Server) firstPrompt(client coreapi.API, ref events.PaneRef, prompt, place string) error {
	err := s.Input.FirstPrompt(client, ref, prompt, sessions.FirstPromptTimeout)
	if err == nil || s.Push == nil {
		return err
	}
	s.Push.Notify(push.Payload{
		Machine: ref.Machine, Pane: ref.Pane, Kind: "input",
		Title:   "The first prompt for " + place + " was not delivered",
		Body:    err.Error(),
		Tag:     "first|" + ref.Pane,
		Actions: []push.Action{{Action: "open", Title: "Open"}},
	})
	return err
}

// firstPromptPlace names where the agent was started for the note: the worktree's branch, the workspace's name, else its folder.
func firstPromptPlace(req *createReq, extra map[string]any) string {
	if branch, ok := extra["branch"].(string); ok && branch != "" {
		return branch
	}
	if req.Name != "" {
		return req.Name
	}
	if req.Dir != "" {
		return rpath.For(req.Dir).Base(req.Dir)
	}
	return "the new tab"
}

func (s *Server) handleNewWorkspace(w http.ResponseWriter, r *http.Request) {
	s.create(w, r, func(mc *machines.Machine, c coreapi.API, req *createReq) (string, *coreapi.PaneInfo, map[string]any, error) {
		if s.removing.under(mc.ID(), req.Dir) {
			return "", nil, nil, &coreapi.Error{Code: "conflict", Message: "its worktree is being removed; open the folder once it is gone"}
		}
		res, err := c.WorkspaceCreate(req.Dir, req.Name)
		if err != nil {
			return "", nil, nil, err
		}
		return res.Workspace.WorkspaceID, &res.RootPane, nil, nil
	})
}

func (s *Server) handleNewTab(w http.ResponseWriter, r *http.Request) {
	s.create(w, r, func(_ *machines.Machine, c coreapi.API, req *createReq) (string, *coreapi.PaneInfo, map[string]any, error) {
		if req.Workspace == "" {
			return "", nil, nil, &coreapi.Error{Code: "invalid_request", Message: "workspace required"}
		}
		res, err := c.TabCreate(req.Workspace, req.Name)
		if err != nil {
			return "", nil, nil, err
		}
		return res.Tab.TabID, &res.RootPane, nil, nil
	})
}

// plainWorktree is a worktree on a branch and base as given, herdr's worktree.create alone: what a caller that picked
// nothing in the New worktree dialog asks for (the API, the e2e).
func plainWorktree(mc *machines.Machine, c coreapi.API, req *createReq) (string, *coreapi.PaneInfo, map[string]any, error) {
	branch, base := strings.TrimSpace(req.Branch), strings.TrimSpace(req.Base)
	if req.Workspace == "" || branch == "" {
		return "", nil, nil, &coreapi.Error{Code: "invalid_request", Message: "workspace and branch required"}
	}
	if !sessions.RefOK(branch) || (base != "" && !sessions.RefOK(base)) {
		return "", nil, nil, &coreapi.Error{Code: "invalid_request", Message: "branch names: no leading dash, no spaces, no .."}
	}
	res, err := c.WorktreeCreate(req.Workspace, branch, base, req.Name)
	if err != nil {
		return "", nil, nil, err
	}
	extra := map[string]any{"path": res.Worktree.Path, "branch": res.Worktree.Branch}
	// before the agent starts, so it finds the .env and local configs the repository lists in .worktreeinclude
	if included, err := worktrees.Include(mc, res.Worktree.Path); err != nil {
		extra["include_error"] = err.Error()
	} else if included.Listed {
		extra["included"] = included
	}
	return res.Workspace.WorkspaceID, &res.RootPane, extra, nil
}

// handleWorkspaceClose is DELETE /api/sessions/{id}: the workspace closed and, when it stood on a worktree herdr or
// remuda made that no other workspace uses, the worktree taken down after it as far as nothing is lost
// (worktrees.Tidy: the folder once clean, the branch once merged as it stands); the answer's worktree says what became of it.
func (s *Server) handleWorkspaceClose(w http.ResponseWriter, r *http.Request) {
	mc, client, _, ok := s.ready(w, r, "")
	if !ok {
		return
	}
	id := r.PathValue("id")
	tree, landed := s.madeWorktree(mc, id)
	if err := client.WorkspaceClose(id); err != nil {
		rpcErr(w, err)
		return
	}
	s.Watch.Refresh(mc)
	answer := map[string]any{"ok": true}
	if tree != "" {
		answer["worktree"] = worktrees.Tidy(mc, tree, landed, func(folder string) string { return s.busyIn(mc.ID(), folder) })
	}
	writeJSON(w, answer)
}

// madeWorktree is the worktree herdr or remuda made that the workspace alone stands on and no agent works in, "" for any
// other folder, which stays for Leftover worktrees, and
// the requests its agents named that were read as merged — from the snapshot before the close
func (s *Server) madeWorktree(mc *machines.Machine, id string) (string, []worktrees.Landed) {
	if s.HerdrMayRun != nil && s.HerdrMayRun(mc.ID()) != "" {
		return "", nil // herdr's agents may still hold it: the close takes the workspace alone
	}
	snap, _ := s.Watch.Snapshot(mc.ID())
	if snap == nil {
		return "", nil
	}
	ws := snap.Workspace(id)
	if ws == nil || ws.Worktree == nil || !ws.Worktree.IsLinkedWorktree || !worktrees.Made(mc.Home(), ws.Worktree.CheckoutPath) {
		return "", nil
	}
	tree := ws.Worktree.CheckoutPath
	if usedElsewhere(snap, id, tree) || s.busyIn(mc.ID(), tree) != "" {
		return "", nil
	}
	return tree, s.landedIn(mc, id)
}

// usedElsewhere says whether another workspace stands on the worktree or has a pane inside it.
func usedElsewhere(snap *coreapi.Snapshot, id, tree string) bool {
	style := rpath.For(tree) // a Windows machine's herdr names it C:\Users\me\.herdr\worktrees\app\x
	inside := func(dir string) bool { return dir != "" && style.Within(tree, dir) }
	for i := range snap.Workspaces {
		other := &snap.Workspaces[i]
		if other.WorkspaceID != id && other.Worktree != nil && inside(other.Worktree.CheckoutPath) {
			return true
		}
	}
	for i := range snap.Panes {
		pane := &snap.Panes[i]
		if pane.WorkspaceID != id && (inside(pane.CWD) || inside(pane.ForegroundCWD)) {
			return true
		}
	}
	return false
}

// closeHandler closes a workspace or tab by path id and refreshes the roster.
func (s *Server) closeHandler(close func(coreapi.API, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		mc, client, _, ok := s.ready(w, r, "")
		if !ok {
			return
		}
		if err := close(client, r.PathValue("id")); err != nil {
			rpcErr(w, err)
			return
		}
		s.Watch.Refresh(mc)
		writeJSON(w, map[string]any{"ok": true})
	}
}

// renameHandler serves the two renames, a tab's or a workspace's label, from a JSON body {"label": …}.
func (s *Server) renameHandler(rename func(coreapi.API, string, string) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Label   string `json:"label"`
			Machine string `json:"machine"`
		}
		if !decode(w, r, &req) {
			return
		}
		label := strings.TrimSpace(req.Label)
		if label == "" {
			httpErr(w, 400, errors.New("a label is required"))
			return
		}
		mc, client, _, ok := s.ready(w, r, req.Machine)
		if !ok {
			return
		}
		if err := rename(client, r.PathValue("id"), label); err != nil {
			rpcErr(w, err)
			return
		}
		s.Watch.Refresh(mc)
		writeJSON(w, map[string]any{"ok": true})
	}
}

func (s *Server) handleSubmit(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Machine string `json:"machine"`
		Pane    string `json:"pane"`
		Text    string `json:"text"`
		ID      string `json:"id"` // a tracked send's id: its outcome rides the answer's state, and the check route reads it
	}
	if !decode(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Text) == "" || req.Pane == "" {
		httpErr(w, 400, fmt.Errorf("pane and text required"))
		return
	}
	if req.ID != "" && !sessions.ReceiptID(req.ID) {
		httpErr(w, 400, fmt.Errorf("bad id"))
		return
	}
	mc, client, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	if err := s.Input.SubmitTracked(client, events.PaneRef{Machine: mc.ID(), Pane: req.Pane}, req.Text, req.ID); err != nil {
		switch {
		case errors.Is(err, sessions.ErrReceiptTaken):
			httpErr(w, http.StatusConflict, err)
		case errors.Is(err, sessions.ErrReceiptsFull):
			httpErr(w, http.StatusServiceUnavailable, err)
		case sessions.NotDelivered(err):
			submitErr(w, req.ID, http.StatusConflict, err)
		default:
			submitErr(w, req.ID, rpcStatus(err), err)
		}
		return
	}
	s.noteSent(r.Context(), mc.ID(), req.Pane, req.Text, false)
	if req.ID != "" {
		writeJSON(w, map[string]any{"ok": true, "state": sessions.ReceiptDelivered})
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

// submitErr answers a failed tracked send as httpErr does, with its outcome's state in the body beside the words.
func submitErr(w http.ResponseWriter, id string, code int, err error) {
	if id == "" {
		httpErr(w, code, err)
		return
	}
	state, _ := sessions.ReceiptOf(err)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]any{"error": err.Error(), "state": state})
}

// handleSubmitCheck answers what became of a tracked send: {state, error?, uptime, kept, boot}. An id never seen is
// claimed as given up on, so a request arriving under it later is refused and types nothing.
func (s *Server) handleSubmitCheck(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !sessions.ReceiptID(id) {
		httpErr(w, 400, fmt.Errorf("bad id"))
		return
	}
	if s.Input == nil || s.Input.Receipts == nil {
		httpErr(w, http.StatusServiceUnavailable, errors.New("sends are not tracked on this server"))
		return
	}
	writeJSON(w, s.Input.Receipts.Check(id))
}

func (s *Server) handleKeys(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Machine string   `json:"machine"`
		Pane    string   `json:"pane"`
		Keys    []string `json:"keys"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Pane == "" || len(req.Keys) == 0 {
		httpErr(w, 400, fmt.Errorf("pane and keys required"))
		return
	}
	keys, err := sessions.Keys(req.Keys)
	if err != nil {
		httpErr(w, 400, err)
		return
	}
	mc, client, _, ok := s.ready(w, r, req.Machine)
	if !ok {
		return
	}
	if err := s.Input.SendKeys(client, events.PaneRef{Machine: mc.ID(), Pane: req.Pane}, keys); err != nil {
		rpcErr(w, err)
		return
	}
	s.noteSent(r.Context(), mc.ID(), req.Pane, sent.KeyWords(keys), true)
	writeJSON(w, map[string]any{"ok": true})
}

// handleSeen: a client is looking at the pane, so a held "done" comes down.
func (s *Server) handleSeen(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Machine string `json:"machine"`
		Pane    string `json:"pane"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Pane == "" {
		httpErr(w, 400, fmt.Errorf("pane required"))
		return
	}
	if req.Machine == "" {
		req.Machine = machines.LocalID
	}
	mc, err := s.machineFor(r, req.Machine)
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	s.Radar.Seen(mc.ID(), req.Pane)
	w.WriteHeader(http.StatusNoContent)
}
