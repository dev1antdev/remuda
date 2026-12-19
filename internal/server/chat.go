package server

import (
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/chat"
	"github.com/dev1antdev/remuda/internal/transcript"
)

// The chat lens: a pane's conversation, or a transcript on its own by folder and session id.

func (s *Server) chatRoutes(api *http.ServeMux) {
	api.HandleFunc("GET /api/chat", s.handleChat)
	api.HandleFunc("GET /api/chat/conversation", s.handleConversation)
}

// handleConversation is GET /api/chat/conversation?machine&pane: the id of the file the pane's own conversation
// began in ("" when unknown), the page's identity for a kept chat draft.
func (s *Server) handleConversation(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	pane := r.URL.Query().Get("pane")
	if pane == "" {
		httpErr(w, 400, fmt.Errorf("pane required"))
		return
	}
	id, err := s.Chat.LiveConversation(mc.ID(), pane)
	var notFound *chat.NotFoundError
	switch {
	case errors.As(err, &notFound):
		httpErr(w, 404, err)
		return
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]string{"conversation": id})
}

var sessionIDRe = regexp.MustCompile(`^[A-Za-z0-9-]{1,80}$`)

// looksAtPane says whether a read of a pane's conversation is the person's look at it, which brings its finish down and
// keeps that finish's push from going out: the chat lens on a page they see. A tail is none, nor a viewer's screen,
// nor a page whose own document is hidden and says so with look=0 — the Mac app polls on with its window closed, for
// its menu bar.
func looksAtPane(r *http.Request, paneID string, last int) bool {
	return paneID != "" && last == 0 && r.URL.Query().Get("look") != "0" && !auth.IsViewer(r.Context())
}

const maxLastTurns = 200

// handleChat is GET /api/chat?machine&pane[&session] or ?machine&dir&session, with an ETag per file version; last=N answers the
// last N turns only (Code's follow); subagent=<id> answers one of the conversation's subagents on its own, read-only.
func (s *Server) handleChat(w http.ResponseWriter, r *http.Request) {
	mc, err := s.machineFor(r, "")
	if err != nil {
		httpErr(w, 404, err)
		return
	}
	paneID, sessionID, dir := r.URL.Query().Get("pane"), r.URL.Query().Get("session"), r.URL.Query().Get("dir")
	if sessionID != "" && !sessionIDRe.MatchString(sessionID) {
		httpErr(w, 400, fmt.Errorf("bad session id"))
		return
	}
	subagent := r.URL.Query().Get("subagent")
	if subagent != "" && !transcript.SubagentID(subagent) && !transcript.OpencodeSessionID(subagent) {
		httpErr(w, 400, fmt.Errorf("bad subagent id"))
		return
	}
	if paneID == "" && (dir == "" || sessionID == "") {
		httpErr(w, 400, fmt.Errorf("pane, or dir and session, required"))
		return
	}
	last := 0
	if v := r.URL.Query().Get("last"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxLastTurns {
			httpErr(w, 400, fmt.Errorf("last must be 1..%d", maxLastTurns))
			return
		}
		last = n
	}
	open := s.Chat.Open
	if auth.IsViewer(r.Context()) {
		open = s.Chat.OpenOwn
	}
	conv, err := open(mc, paneID, sessionID, dir, last > 0 || subagent != "")
	var notFound *chat.NotFoundError
	switch {
	case errors.As(err, &notFound):
		httpErr(w, 404, err)
		return
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	if subagent != "" {
		s.writeSubagent(w, r, conv, subagent)
		return
	}
	if looksAtPane(r, paneID, last) {
		s.Radar.Seen(mc.ID(), paneID)
	}
	if conv.Path == "" {
		writeChatJSON(w, r, map[string]any{"sessions": []any{}, "turns": []any{}, "subagents": []any{}})
		return
	}
	etag := conv.ETag()
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	var tail chat.Tail
	if last > 0 {
		tail, err = conv.LastTurns(last)
	} else if tail.Turns, err = conv.Turns(); err == nil {
		tail.Plan = transcript.Plan(tail.Turns)
	}
	if err != nil {
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	sessions := conv.Sessions
	if sessions == nil || auth.IsViewer(r.Context()) { // a viewer reads the conversation the pane is in
		sessions = []transcript.SessionInfo{}
	}
	answer := map[string]any{"session_id": conv.ID, "sessions": sessions, "turns": tail.Turns}
	if paneID != "" {
		answer["own"] = conv.Own // the pane's own session (or the one asked for), never the folder's newest fallback
	}
	if len(tail.Plan) > 0 {
		answer["plan"] = tail.Plan
	}
	if last == 0 { // the lens's notice of the calls Claude Code refused without asking; a tile shows none
		if denied := transcript.DeniedAfter(tail.Turns, "").Calls; len(denied) > 0 {
			answer["denied"] = denied
		}
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-store")
	answer["subagents"] = subagentsOf(conv, tail.Turns)
	writeChatJSON(w, r, answer)
}

// writeSubagent answers one subagent's conversation: no sessions, nothing marked seen, an ETag of its own file.
func (s *Server) writeSubagent(w http.ResponseWriter, r *http.Request, conv chat.Conversation, id string) {
	turns, version, err := conv.Subagent(id)
	var notFound *chat.NotFoundError
	switch {
	case errors.As(err, &notFound):
		httpErr(w, 404, err)
		return
	case err != nil:
		httpErr(w, http.StatusBadGateway, err)
		return
	}
	etag := fmt.Sprintf(`"%s-%s-%s"`, conv.ID, id, version)
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-store")
	writeChatJSON(w, r, map[string]any{"session_id": conv.ID, "subagent": id, "sessions": []any{}, "turns": turns, "subagents": subagentsOf(conv, turns)})
}

// writeChatJSON writes a chat answer, gzipped when the client takes it and only then: a long conversation's answer is
// megabytes, and the page's own fetch inflates it as it reads.
func writeChatJSON(w http.ResponseWriter, r *http.Request, v any) {
	if !acceptsGzip(r.Header.Get("Accept-Encoding")) {
		writeJSON(w, v)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Vary", "Accept-Encoding")
	gz, err := gzip.NewWriterLevel(w, gzip.BestSpeed)
	if err != nil {
		return
	}
	_ = json.NewEncoder(gz).Encode(v)
	_ = gz.Close()
}

// acceptsGzip says the client takes gzip and did not refuse it with q=0.
func acceptsGzip(header string) bool {
	for _, coding := range strings.Split(header, ",") {
		parts := strings.Split(strings.TrimSpace(coding), ";")
		if !strings.EqualFold(strings.TrimSpace(parts[0]), "gzip") {
			continue
		}
		quality := 1.0
		for _, param := range parts[1:] {
			name, value, ok := strings.Cut(strings.TrimSpace(param), "=")
			if ok && strings.EqualFold(name, "q") {
				if parsed, err := strconv.ParseFloat(value, 64); err == nil {
					quality = parsed
				}
			}
		}
		return quality > 0
	}
	return false
}

// subagentsOf is the conversation's subagents the turns answered have a use for, never null on the wire.
func subagentsOf(conv chat.Conversation, turns []transcript.Turn) []transcript.Subagent {
	if list := conv.SubagentsOf(turns); list != nil {
		return list
	}
	return []transcript.Subagent{}
}
