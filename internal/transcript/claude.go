// Package transcript reads Claude Code session files (JSONL under
// ~/.claude/projects/<encoded-cwd>/<uuid>.jsonl) into chat turns, read-only.
package transcript

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/dev1antdev/remuda/internal/text"
)

// Part is one piece of a turn, a tagged union.
type Part struct {
	Type     string          `json:"type"` // text | thinking | tool | queued (a message sent while the agent worked)
	Text     string          `json:"text,omitempty"`
	From     string          `json:"from,omitempty"` // a queued message another agent sent, by its name; "" for the person's
	ToolName string          `json:"tool_name,omitempty"`
	ToolID   string          `json:"tool_id,omitempty"` // the tool_use id: what its result and a subagent's meta name
	At       string          `json:"at,omitempty"`      // the record's timestamp: when a tool was called, a queued message sent, or a text or a thought written
	Took     float64         `json:"took,omitempty"`    // seconds from the call to its result, 0 while it runs
	Input    json.RawMessage `json:"input,omitempty"`
	Output   string          `json:"output,omitempty"`
	IsError  bool            `json:"is_error,omitempty"`
	// Record is the uuid of the record the part came from, where the format has one: what tells a part a compaction
	// copied into the next file from new work.
	Record string `json:"-"`
	// Written is the record's own time on a part of the person's turn, where the format has one: what places a prompt
	// on the machine's clock. Not served.
	Written string `json:"-"`
}

// Turn is one chat turn. Adjacent assistant records merge into one turn.
// An assistant turn also says what it spent (spent.go): Took and Tokens from the file, Cost and Model once priced.
type Turn struct {
	Role      string        `json:"role"` // user | assistant
	Ts        string        `json:"ts,omitempty"`
	IDs       []string      `json:"ids,omitempty"` // the records merged into it
	Parts     []Part        `json:"parts"`
	Took      float64       `json:"took,omitempty"`   // seconds from the person's prompt to the turn's last record
	Tokens    int64         `json:"tokens,omitempty"` // input, output and cache tokens of its API responses, each once
	Output    int64         `json:"output,omitempty"` // its output tokens alone: what the CLI counts as ↓
	Cost      float64       `json:"cost,omitempty"`   // USD at API prices, set by usage.PriceTurns
	Model     string        `json:"model,omitempty"`  // the model of its last response, set by usage.PriceTurns
	Responses []UsageRecord `json:"-"`                // its API responses, one per message id, the last record of each
	// Notifications are the harness's task notifications handed to the model while the turn ran, as their text.
	Notifications []string `json:"-"`
	ended         string   // the timestamp of the last record merged into it
}

// SessionInfo describes one session file for the picker.
type SessionInfo struct {
	ID      string    `json:"id"`
	Path    string    `json:"-"`
	ModTime time.Time `json:"mod_time"`
	Size    int64     `json:"-"`
	Title   string    `json:"title,omitempty"`
	Agent   string    `json:"agent,omitempty"` // codex or gemini; "" for Claude Code
}

// baseName is the file name of a path in either a POSIX or a Windows spelling.
func baseName(path string) string {
	if i := strings.LastIndexAny(path, `/\`); i >= 0 {
		return path[i+1:]
	}
	return path
}

// SessionID is the session id a transcript path names: the file's stem for Claude Code, the thread id in a
// rollout's name for Codex, the id a Gemini chat's metadata carries.
func SessionID(path string) string {
	switch FormatOf(path) {
	case Codex:
		return CodexSessionID(path)
	case Gemini:
		return GeminiSessionID(path)
	case Opencode:
		_, id, _ := opencodePathParts(path)
		return id
	}
	return strings.TrimSuffix(baseName(path), ".jsonl")
}

// EncodePath mirrors Claude Code's project-dir encoding: every character
// outside [A-Za-z0-9] becomes '-'.
func EncodePath(cwd string) string {
	// Claude Code replaces per UTF-16 code unit (a JavaScript regexp): an astral rune is two dashes
	var b strings.Builder
	for _, r := range cwd {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' {
			b.WriteRune(r)
			continue
		}
		n := utf16.RuneLen(r)
		if n < 1 {
			n = 1
		}
		b.WriteString(strings.Repeat("-", n))
	}
	return b.String()
}

// Sessions is the session files of one format for a working directory in the folders this machine's reader knows, its
// agents' own included, newest first.
func (r *Reader) Sessions(format Format, cwd string) ([]SessionInfo, error) {
	if format == Opencode {
		return r.opencodeSessions(cwd)
	}
	return sessionsIn(r.Roots(), r.host.Home(), format, cwd)
}

func sessionsIn(roots Roots, home string, format Format, cwd string) ([]SessionInfo, error) {
	switch format {
	case Codex:
		return codexSessions(roots[Codex], cwd), nil
	case Gemini:
		return geminiSessions(home, cwd), nil
	}
	var out []SessionInfo
	for _, projects := range roots[Claude] {
		sessions, err := claudeSessions(projects, cwd)
		if err != nil {
			continue
		}
		out = append(out, sessions...)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ModTime.After(out[j].ModTime) })
	for i := range min(5, len(out)) {
		out[i].Title = sessionTitle(out[i].Path, out[i].Size)
	}
	return out, nil
}

// claudeSessions is Sessions in one Claude Code projects folder.
func claudeSessions(projects, cwd string) ([]SessionInfo, error) {
	dir := filepath.Join(projects, EncodePath(cwd))
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []SessionInfo{}, nil
		}
		return nil, err
	}
	var out []SessionInfo
	for _, e := range entries {
		name := e.Name()
		if !e.Type().IsRegular() || !strings.HasSuffix(name, ".jsonl") {
			continue
		}
		fi, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, SessionInfo{
			ID:      SessionID(name),
			Path:    filepath.Join(dir, name),
			ModTime: fi.ModTime(),
			Size:    fi.Size(),
		})
	}
	return out, nil
}

// Titles are cached per path; a session file is append-only, so a title once found is final.
var (
	titleMu    sync.Mutex
	titleCache = map[string]titleEntry{}
)

type titleEntry struct {
	title string
	final bool
	size  int64
}

const titleScanLines = 400 // the ai-title record, when there is one, comes early

// sessionTitle is the ai-title record if present, else the first words of the first real user prompt.
func sessionTitle(path string, size int64) string {
	titleMu.Lock()
	e, ok := titleCache[path]
	titleMu.Unlock()
	if ok && (e.final || e.size == size) {
		return e.title
	}

	title, final := scanTitle(path)

	titleMu.Lock()
	if len(titleCache) > 256 {
		titleCache = map[string]titleEntry{}
	}
	titleCache[path] = titleEntry{title: title, final: final, size: size}
	titleMu.Unlock()
	return title
}

// scanTitle reads up to titleScanLines; final says whether more of the file could still change the answer.
func scanTitle(path string) (title string, final bool) {
	f, err := OpenSession(path)
	if err != nil {
		return "", false
	}
	defer f.Close()
	first, title := "", ""
	n := 0
	_ = Lines(f, 8*1024*1024, func(line []byte) {
		if title != "" || n >= titleScanLines {
			return
		}
		n++
		var rec record
		if json.Unmarshal(line, &rec) != nil {
			return
		}
		if rec.AiTitle != "" {
			title = rec.AiTitle
			return
		}
		if first == "" && rec.Type == "user" && !rec.IsMeta {
			if t := plainUserText(rec.Message); t != "" {
				first = truncate(t, 80)
			}
		}
	})
	if title != "" {
		return title, true
	}
	return first, n >= titleScanLines
}

// findSessionIn locates a session file by id in one format, or in every format when none is named, in the folders of one
// machine: a home's own and any an agent named for itself.
func findSessionIn(roots Roots, format Format, cwd, id string) (string, error) {
	formats := []Format{format}
	if format == "" {
		formats = []Format{Claude, Codex, Gemini}
	}
	for _, f := range formats {
		var path string
		var err error
		switch f {
		case Codex:
			path, err = findCodexIn(roots[Codex], id)
		case Gemini:
			path, err = findGeminiSession(homeDir(), cwd, id)
		default:
			path, err = findClaudeIn(roots[Claude], cwd, id)
		}
		if err == nil {
			return path, nil
		}
	}
	return "", os.ErrNotExist
}

// findClaudeIn is a Claude Code session id's file in the project folders of a machine, each tried in turn.
func findClaudeIn(projects []string, cwd, id string) (string, error) {
	if !text.SessionID(id) { // the id is the agent's own word: a path in it must name no file here
		return "", os.ErrNotExist
	}
	for _, projects := range projects {
		if cwd != "" {
			p := filepath.Join(projects, EncodePath(cwd), id+".jsonl")
			if sessionFile(p) {
				return p, nil
			}
		}
		entries, err := os.ReadDir(projects)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if !e.IsDir() {
				continue
			}
			p := filepath.Join(projects, e.Name(), id+".jsonl")
			if sessionFile(p) {
				return p, nil
			}
		}
	}
	return "", os.ErrNotExist
}

// Version is a cheap change token for a transcript: its size and mtime.
type Version struct {
	Size  int64
	MTime int64 // unix nanoseconds locally, seconds from a remote stat
}

// String is the HTTP ETag form.
func (v Version) String() string { return fmt.Sprintf("%d-%d", v.Size, v.MTime) }

// Time is the modification time, from nanoseconds (a local stat) or seconds (a remote one).
func (v Version) Time() time.Time {
	if v.MTime > 1e12 {
		return time.Unix(0, v.MTime)
	}
	return time.Unix(v.MTime, 0)
}

// Lines calls fn for every line of r (without the newline); a line longer than max is dropped whole.
func Lines(r io.Reader, max int, fn func(line []byte)) error {
	br := bufio.NewReaderSize(r, 64*1024)
	var acc []byte
	skipping := false
	for {
		chunk, err := br.ReadSlice('\n')
		if len(chunk) > 0 && !skipping {
			if len(acc)+len(chunk) > max {
				skipping = true
				acc = acc[:0]
			} else {
				acc = append(acc, chunk...)
			}
		}
		switch {
		case err == nil:
			if !skipping {
				fn(bytes.TrimSuffix(acc, []byte("\n")))
			}
			acc, skipping = acc[:0], false
		case err == bufio.ErrBufferFull:
			continue
		case err == io.EOF:
			if len(acc) > 0 && !skipping {
				fn(acc)
			}
			return nil
		default:
			return err
		}
	}
}

// record is the JSONL envelope; message holds Anthropic API content blocks.
type record struct {
	UUID        string          `json:"uuid"`
	Cwd         string          `json:"cwd"`
	Type        string          `json:"type"`
	IsMeta      bool            `json:"isMeta"`
	IsSidechain bool            `json:"isSidechain"`
	IsAPIError  bool            `json:"isApiErrorMessage"`
	Timestamp   string          `json:"timestamp"`
	Message     json.RawMessage `json:"message"`
	Attachment  json.RawMessage `json:"attachment"`
	AiTitle     string          `json:"aiTitle"`
}

type apiMessage struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

type contentBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	Thinking  string          `json:"thinking"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"` // tool_result payload
	IsError   bool            `json:"is_error"`
	ToolName  string          `json:"tool_name"` // a tool_reference block's: the tool a ToolSearch result points to
}

const tailWindow = 16 * 1024 * 1024

// Parse reads the tail of a session file into turns, by the format its path says; a torn last line (the agent
// mid-append) is skipped, never fatal. A subagent's records (sidechain ones) are left out: they are its own
// conversation (Reader.SubagentTurns).
func Parse(path string) ([]Turn, error) {
	switch FormatOf(path) {
	case Codex:
		return parseCodexFile(path)
	case Gemini:
		return parseGeminiFile(path)
	}
	return parseFile(path, false)
}

// ParseBytes parses Claude Code transcript content already in memory.
func ParseBytes(data []byte) ([]Turn, error) {
	return parseBytes(data, false)
}

// ParseBytesOf parses transcript content already in memory, in the given format.
func ParseBytesOf(format Format, data []byte) ([]Turn, error) {
	if len(data) > tailWindow {
		data = data[len(data)-tailWindow:]
	}
	switch format {
	case Codex:
		return parseCodex(bytes.NewReader(data))
	case Gemini:
		return parseGemini(data)
	}
	return parseRecords(bytes.NewReader(data), false)
}

func parseBytes(data []byte, keepSidechain bool) ([]Turn, error) {
	if len(data) > tailWindow {
		data = data[len(data)-tailWindow:]
	}
	return parseRecords(bytes.NewReader(data), keepSidechain)
}

func parseRecords(r io.Reader, keepSidechain bool) ([]Turn, error) {
	var turns []Turn
	// indexes, not pointers: a later append to the same turn reallocates Parts
	type partRef struct{ turn, part int }
	pending := map[string]partRef{}

	appendPart := func(role, ts, uuid string, p Part) {
		p.Record = uuid
		if role == "user" {
			p.Written = ts
		}
		n := len(turns)
		if n > 0 && turns[n-1].Role == role {
			t := &turns[n-1]
			t.Parts = append(t.Parts, p)
			t.ended = ts
			if uuid != "" && t.IDs[len(t.IDs)-1] != uuid {
				t.IDs = append(t.IDs, uuid)
			}
			return
		}
		turns = append(turns, Turn{Role: role, Ts: ts, IDs: []string{uuid}, Parts: []Part{p}, ended: ts})
	}

	err := Lines(r, 16*1024*1024, func(line []byte) {
		if len(line) == 0 {
			return
		}
		var rec record
		if json.Unmarshal(line, &rec) != nil {
			return
		}
		if (rec.IsSidechain && !keepSidechain) || rec.IsMeta || rec.IsAPIError {
			return
		}
		switch rec.Type {
		case "attachment":
			if text, from, ok := queuedOf(rec.Attachment); ok {
				turns = sentMidTurn(turns, rec, text, from)
			} else if note, ok := taskNotificationOf(rec.Attachment); ok && len(turns) > 0 {
				turns[len(turns)-1].Notifications = append(turns[len(turns)-1].Notifications, note)
			}
		case "user":
			var msg apiMessage
			if json.Unmarshal(rec.Message, &msg) != nil {
				return
			}
			for _, b := range blocks(msg.Content) {
				switch b.Type {
				case "text", "":
					t := b.Text
					if t == "" && b.Type == "" {
						continue
					}
					if skipUserText(t) {
						continue
					}
					appendPart("user", rec.Timestamp, rec.UUID, Part{Type: "text", Text: userText(t)})
				case "tool_result":
					if ref, ok := pending[b.ToolUseID]; ok {
						p := &turns[ref.turn].Parts[ref.part]
						p.Output = truncate(resultText(b.Content), 16*1024)
						p.IsError = b.IsError
						p.Took = secondsBetween(p.At, rec.Timestamp)
						delete(pending, b.ToolUseID)
					}
				case "image":
					appendPart("user", rec.Timestamp, rec.UUID, Part{Type: "text", Text: "[image]"})
				}
			}
			if s := stringContent(msg.Content); s != "" && !skipUserText(s) {
				appendPart("user", rec.Timestamp, rec.UUID, Part{Type: "text", Text: userText(s)})
			}
		case "assistant":
			var msg apiMessage
			if json.Unmarshal(rec.Message, &msg) != nil {
				return
			}
			for _, b := range blocks(msg.Content) {
				switch b.Type {
				case "text":
					if strings.TrimSpace(b.Text) == "" {
						continue
					}
					appendPart("assistant", rec.Timestamp, rec.UUID, Part{Type: "text", Text: b.Text, At: rec.Timestamp})
				case "thinking":
					if strings.TrimSpace(b.Thinking) == "" {
						continue
					}
					appendPart("assistant", rec.Timestamp, rec.UUID, Part{Type: "thinking", Text: b.Thinking, At: rec.Timestamp})
				case "tool_use":
					appendPart("assistant", rec.Timestamp, rec.UUID, Part{
						Type: "tool", ToolName: b.Name, ToolID: b.ID, At: rec.Timestamp,
						Input: truncateJSON(b.Input, 8*1024),
					})
					last := len(turns) - 1
					pending[b.ID] = partRef{turn: last, part: len(turns[last].Parts) - 1}
				}
			}
			if n := len(turns); n > 0 && turns[n-1].Role == "assistant" {
				turns[n-1].spend(line, rec.Timestamp)
			}
		}
	})
	settleSpending(turns)
	return turns, err
}

// secondsBetween is the seconds from one record's timestamp to another's: 0 when either is missing or they run backwards.
func secondsBetween(from, to string) float64 {
	a, err := time.Parse(time.RFC3339Nano, from)
	if err != nil {
		return 0
	}
	b, err := time.Parse(time.RFC3339Nano, to)
	if err != nil || !b.After(a) {
		return 0
	}
	return b.Sub(a).Seconds()
}

// ---- search ----

// Match is one record that contains a searched text.
type Match struct {
	UUID    string
	Ts      time.Time
	Role    string // user | assistant
	Cwd     string
	Snippet string
}

// MatchLine says whether a user or assistant text in one raw record contains q, case-folded.
func MatchLine(line []byte, q string) (Match, bool) {
	var rec record
	if json.Unmarshal(line, &rec) != nil || rec.IsSidechain || rec.IsMeta || rec.IsAPIError {
		return Match{}, false
	}
	role := rec.Type
	var texts []string
	switch rec.Type {
	case "attachment": // a message sent while the agent worked is the person's words too
		text, _, ok := queuedOf(rec.Attachment)
		if !ok {
			return Match{}, false
		}
		role, texts = "user", []string{text}
	case "user", "assistant":
		var msg apiMessage
		if json.Unmarshal(rec.Message, &msg) != nil {
			return Match{}, false
		}
		if t := stringContent(msg.Content); t != "" {
			texts = append(texts, t)
		}
		for _, b := range blocks(msg.Content) {
			if b.Type == "text" || (b.Type == "" && b.Text != "") {
				texts = append(texts, b.Text)
			}
		}
	default:
		return Match{}, false
	}
	needle := strings.ToLower(q)
	for _, t := range texts {
		if rec.Type == "user" {
			if skipUserText(t) {
				continue
			}
			t = userText(t)
		}
		folded := strings.ToLower(t)
		i := strings.Index(folded, needle)
		if i < 0 {
			continue
		}
		if len(folded) != len(t) { // i indexes the folded text: when folding moved bytes, the snippet is cut from it
			t = folded
		}
		ts, _ := time.Parse(time.RFC3339Nano, rec.Timestamp)
		return Match{UUID: rec.UUID, Ts: ts, Role: role, Cwd: rec.Cwd, Snippet: snippet(t, i, len(needle))}, true
	}
	return Match{}, false
}

// snippet is the text around [at, at+n), whitespace collapsed, an ellipsis where it was cut.
func snippet(t string, at, n int) string {
	start, end := at, at+n
	for i := 0; i < 90 && start > 0; i++ {
		_, size := utf8.DecodeLastRuneInString(t[:start])
		start -= size
	}
	for i := 0; i < 160 && end < len(t); i++ {
		_, size := utf8.DecodeRuneInString(t[end:])
		end += size
	}
	out := strings.Join(strings.Fields(t[start:end]), " ")
	if start > 0 {
		out = "…" + out
	}
	if end < len(t) {
		out += "…"
	}
	return out
}

// blocks decodes an array-form content field; nil for string form.
func blocks(raw json.RawMessage) []contentBlock {
	var bs []contentBlock
	if json.Unmarshal(raw, &bs) != nil {
		return nil
	}
	return bs
}

func stringContent(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	return ""
}

// skipUserText hides runtime-injected envelopes that aren't the user speaking.
func skipUserText(t string) bool {
	tt := strings.TrimSpace(t)
	return strings.HasPrefix(tt, "<command-name>") ||
		strings.HasPrefix(tt, "<local-command-stdout>") ||
		strings.HasPrefix(tt, "<system-reminder>") ||
		strings.HasPrefix(tt, "Caveat: The messages below")
}

var (
	commandNameRe = regexp.MustCompile(`<command-name>([^<]*)</command-name>`)
	commandArgsRe = regexp.MustCompile(`(?s)<command-args>(.*?)</command-args>`)
	commandTagRe  = regexp.MustCompile(`(?s)<command-message>.*?</command-message>\s*`)
)

// pastedTagRe is the wrapper Claude Code puts around what reached its prompt box as a paste. A message sent from a
// composer arrives so when it is long or has several lines, the person's own words inside the tags.
var pastedTagRe = regexp.MustCompile(`</?pasted_content(?: id="[^"]*")?>\n?`)

// userText reads a user record as typed: a slash command, which Claude Code logs wrapped in tags, becomes "/name args",
// and what was pasted into the prompt box stands without its wrapper.
func userText(t string) string {
	if strings.Contains(t, "<pasted_content") {
		t = strings.TrimSpace(pastedTagRe.ReplaceAllString(t, ""))
	}
	if !strings.Contains(t, "<command-message>") {
		return t
	}
	name := ""
	if m := commandNameRe.FindStringSubmatch(t); m != nil {
		name = strings.TrimSpace(m[1])
	}
	args := ""
	if m := commandArgsRe.FindStringSubmatch(t); m != nil {
		args = strings.TrimSpace(m[1])
	}
	if name == "" {
		return strings.TrimSpace(commandTagRe.ReplaceAllString(t, ""))
	}
	return strings.TrimSpace(name + " " + args)
}

func plainUserText(raw json.RawMessage) string {
	var msg apiMessage
	if json.Unmarshal(raw, &msg) != nil {
		return ""
	}
	if s := stringContent(msg.Content); s != "" && !skipUserText(s) {
		return s
	}
	for _, b := range blocks(msg.Content) {
		if b.Type == "text" && !skipUserText(b.Text) {
			return b.Text
		}
	}
	return ""
}

// resultText flattens a tool_result content (string or blocks) to text; a picture alone reads "[image]" and a
// ToolSearch result, tool_reference blocks alone, reads as the tools' names, so the call still counts as answered.
func resultText(raw json.RawMessage) string {
	if s := stringContent(raw); s != "" {
		return s
	}
	var parts, tools []string
	pictures := 0
	for _, b := range blocks(raw) {
		switch {
		case b.Type == "text" && b.Text != "":
			parts = append(parts, b.Text)
		case b.Type == "image":
			pictures++
		case b.Type == "tool_reference":
			if b.ToolName == "" {
				b.ToolName = "[tool]"
			}
			tools = append(tools, b.ToolName)
		}
	}
	if len(parts) == 0 {
		switch {
		case len(tools) > 0:
			return strings.Join(tools, ", ")
		case pictures > 0:
			return "[image]"
		}
	}
	return strings.Join(parts, "\n")
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := s[:n]
	// don't split a UTF-8 sequence
	for len(cut) > 0 && cut[len(cut)-1]&0xC0 == 0x80 {
		cut = cut[:len(cut)-1]
	}
	return cut + "…"
}

func truncateJSON(raw json.RawMessage, n int) json.RawMessage {
	if len(raw) <= n {
		return raw
	}
	b, _ := json.Marshal(truncate(string(raw), n))
	return b
}

// ---- continuations ----

var (
	parentRe      = regexp.MustCompile(`"parentUuid":"([0-9a-f-]{36})"`)
	uuidRe        = regexp.MustCompile(`"uuid":"([0-9a-f-]{36})"`)
	continuedInRe = regexp.MustCompile(`"continuedInSessionId":"([0-9a-f-]{36})"`)
)

const continuedInTail = 64 * 1024 // the continued-in record is among the old file's last lines

// continuedIn is the session a file says its conversation went on in: Claude Code's continued-in record, written at
// the end of the old file when the conversation moves to a new one; "" when the file says nothing.
func continuedIn(path string) string {
	tail, err := tailBytes(path, continuedInTail)
	if err != nil {
		return ""
	}
	found := continuedInRe.FindAllSubmatch(tail, -1)
	if len(found) == 0 {
		return ""
	}
	return string(found[len(found)-1][1])
}

// tailBytes is the last n bytes of a file, the whole of a shorter one.
func tailBytes(path string, n int64) ([]byte, error) {
	f, err := OpenSession(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	start := max(st.Size()-n, 0)
	buf := make([]byte, st.Size()-start)
	read, err := f.ReadAt(buf, start)
	if err != nil && err != io.EOF {
		return nil, err
	}
	return buf[:read], nil
}

// firstParent is the first parentUuid in the head of a session file.
func firstParent(path string) string {
	return firstInHead(path, parentRe)
}

// forkOf says later copies earlier from its first record on, as a fork does; a compaction carries a tail at most.
func forkOf(later, earlier string) bool {
	first := firstInHead(earlier, uuidRe)
	return first != "" && hasRecord(later, first)
}

// forkCopy says path copies an older sibling that starts the same way — the same first parent — from its first record
// on: a fork of that sibling, which continues nothing. The file it copies appeared first, which is the one sign a fork
// leaves that its content does not.
func forkCopy(path, parent string) bool {
	if parent == "" {
		return false
	}
	st, err := os.Stat(path)
	if err != nil {
		return false
	}
	dir := filepath.Dir(path)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		sibling := filepath.Join(dir, e.Name())
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") || sibling == path {
			continue
		}
		info, err := e.Info()
		if err != nil || !info.ModTime().Before(st.ModTime()) || firstParent(sibling) != parent {
			continue
		}
		if forkOf(path, sibling) {
			return true
		}
	}
	return false
}

// firstInHead is the first match of re in a session file's first 64 KB.
func firstInHead(path string, re *regexp.Regexp) string {
	f, err := OpenSession(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	head := make([]byte, 64*1024)
	n, _ := io.ReadFull(f, head)
	m := re.FindSubmatch(head[:n])
	if m == nil {
		return ""
	}
	return string(m[1])
}

// hasRecord says whether the file holds a record with this uuid.
// The parent of a continuation sits near the old file's end, so the tail is read first.
func hasRecord(path, uuid string) bool {
	needle := []byte(`"uuid":"` + uuid + `"`)
	f, err := OpenSession(path)
	if err != nil {
		return false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return false
	}
	const tail = 4 << 20
	if st.Size() > tail {
		buf := make([]byte, tail)
		if n, _ := f.ReadAt(buf, st.Size()-tail); bytes.Contains(buf[:n], needle) {
			return true
		}
		if _, err := f.Seek(0, io.SeekStart); err != nil {
			return false
		}
	}
	found := false
	_ = Lines(f, 16*1024*1024, func(line []byte) {
		if !found && bytes.Contains(line, needle) {
			found = true
		}
	})
	return found
}

// Continuation is the newer session file in path's folder that continues it, or ""; one step, callers loop.
// A compaction moves the conversation to a new file while herdr keeps naming the old id: the old file ends with a
// continued-in record naming the new session, and the new file's first parentUuid names a record of the old one (the
// only trace an older Claude Code left, and read when the record is missing). A fork copies the conversation it began
// from, its first record too (forkOf): it continues nothing, and has no predecessor.
func Continuation(path string) string {
	st, err := os.Stat(path)
	if err != nil {
		return ""
	}
	dir := filepath.Dir(path)
	if id := continuedIn(path); id != "" {
		if next := filepath.Join(dir, id+".jsonl"); next != path {
			if _, err := os.Stat(next); err == nil {
				return next
			}
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	type cand struct {
		path string
		mod  time.Time
	}
	var cands []cand
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") || filepath.Join(dir, e.Name()) == path {
			continue
		}
		info, err := e.Info()
		if err != nil || !info.ModTime().After(st.ModTime()) {
			continue
		}
		cands = append(cands, cand{filepath.Join(dir, e.Name()), info.ModTime()})
	}
	sort.Slice(cands, func(i, j int) bool { return cands[i].mod.Before(cands[j].mod) })
	for _, c := range cands {
		p := firstParent(c.path)
		if p != "" && hasRecord(path, p) && !forkOf(c.path, path) && !forkCopy(c.path, p) {
			return c.path
		}
	}
	return ""
}

// RecordedPredecessor is the sibling whose continued-in record names path's session, or "" with ok when every
// sibling was read and none does; ok is false when the folder or a sibling could not be read.
func RecordedPredecessor(path string) (string, bool) {
	dir := filepath.Dir(path)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", false
	}
	id := SessionID(path)
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") {
			continue
		}
		p := filepath.Join(dir, e.Name())
		if p == path {
			continue
		}
		tail, err := tailBytes(p, continuedInTail)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return "", false
		}
		found := continuedInRe.FindAllSubmatch(tail, -1)
		if len(found) > 0 && string(found[len(found)-1][1]) == id {
			return p, true
		}
	}
	return "", true
}

// RecordedPredecessorScript is RecordedPredecessor as a POSIX shell one-liner for a remote machine: prints the older
// file, nothing when every sibling was read and none names the session, or a single "?" when a sibling or the folder
// could not be read.
func RecordedPredecessorScript(quotedPath string) string {
	return `new=` + quotedPath + `; dir=$(dirname "$new"); id=$(basename "$new" .jsonl); ` +
		`ls "$dir" >/dev/null 2>&1 || { printf '?'; exit 0; }; ` +
		`for f in "$dir"/*.jsonl; do [ -e "$f" ] || continue; [ "$f" = "$new" ] && continue; ` +
		`tmp=$(mktemp "${TMPDIR:-/tmp}/remuda-tail.XXXXXXXX") || { printf '?'; exit 0; }; ` +
		`trap 'rm -f "$tmp"' EXIT; ` +
		`tail -c 65536 "$f" >"$tmp" 2>/dev/null || { printf '?'; exit 0; }; ` +
		`if grep -qF "\"continuedInSessionId\":\"$id\"" "$tmp"; then printf %s "$f"; exit 0; fi; ` +
		`rm -f "$tmp"; done; exit 0`
}

// Predecessor is the older file in path's folder that path continues, or "": the sibling whose continued-in record
// names path's session, else the one holding the record path's first parentUuid names.
func Predecessor(path string) string {
	dir := filepath.Dir(path)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	var siblings []string
	for _, e := range entries {
		p := filepath.Join(dir, e.Name())
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") || p == path {
			continue
		}
		siblings = append(siblings, p)
	}
	id := SessionID(path)
	for _, p := range siblings {
		if continuedIn(p) == id {
			return p
		}
	}
	parent := firstParent(path)
	if parent == "" || forkCopy(path, parent) {
		return ""
	}
	for _, p := range siblings {
		if hasRecord(p, parent) && !forkOf(path, p) {
			return p
		}
	}
	return ""
}

// PredecessorScript is Predecessor as a POSIX shell one-liner for a remote machine: prints the older file, or nothing.
func PredecessorScript(quotedPath string) string {
	return `new=` + quotedPath + `; dir=$(dirname "$new"); id=$(basename "$new" .jsonl); ` +
		`for f in "$dir"/*.jsonl; do [ "$f" = "$new" ] && continue; if tail -c 65536 "$f" 2>/dev/null | grep -qF "\"continuedInSessionId\":\"$id\""; then printf %s "$f"; exit 0; fi; done; ` +
		`p=$(head -c 65536 "$new" | grep -o '"parentUuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); [ -n "$p" ] || exit 0; ` +
		`for f in "$dir"/*.jsonl; do [ "$f" = "$new" ] && continue; [ "$f" -ot "$new" ] || continue; ` +
		`fp=$(head -c 65536 "$f" | grep -o '"parentUuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); [ "$fp" = "$p" ] || continue; ` +
		`u=$(head -c 65536 "$f" | grep -o '"uuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); [ -n "$u" ] || continue; ` +
		`grep -q "\"uuid\":\"$u\"" "$new" && exit 0; done; ` +
		`for f in "$dir"/*.jsonl; do [ "$f" = "$new" ] && continue; grep -q "\"uuid\":\"$p\"" "$f" 2>/dev/null || continue; ` +
		`u=$(head -c 65536 "$f" | grep -o '"uuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); ` +
		`if [ -n "$u" ] && grep -q "\"uuid\":\"$u\"" "$new"; then continue; fi; printf %s "$f"; exit 0; done`
}

// ContinuationScript is Continuation as a POSIX shell one-liner for a remote machine: prints the continuing file, or
// nothing. The listing is read a line at a time, so a path with a space stays whole.
func ContinuationScript(quotedPath string) string {
	return `old=` + quotedPath + `; dir=$(dirname "$old"); ` +
		`id=$(tail -c 65536 "$old" 2>/dev/null | grep -o '"continuedInSessionId":"[0-9a-f-]*"' | tail -1 | cut -d'"' -f4); ` +
		`if [ -n "$id" ] && [ "$dir/$id.jsonl" != "$old" ] && [ -f "$dir/$id.jsonl" ]; then printf %s "$dir/$id.jsonl"; exit 0; fi; ` +
		`u=$(head -c 65536 "$old" | grep -o '"uuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); ` +
		`ls -t "$dir"/*.jsonl 2>/dev/null | while IFS= read -r f; do ` +
		`[ "$f" = "$old" ] && break; [ "$f" -nt "$old" ] || continue; ` +
		`p=$(head -c 65536 "$f" | grep -o '"parentUuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); [ -n "$p" ] || continue; ` +
		`grep -q "\"uuid\":\"$p\"" "$old" || continue; if [ -n "$u" ] && grep -q "\"uuid\":\"$u\"" "$f"; then continue; fi; ` +
		`cp=; for g in "$dir"/*.jsonl; do [ "$g" = "$f" ] && continue; [ "$g" -ot "$f" ] || continue; ` +
		`gp=$(head -c 65536 "$g" | grep -o '"parentUuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); [ "$gp" = "$p" ] || continue; ` +
		`gu=$(head -c 65536 "$g" | grep -o '"uuid":"[0-9a-f-]*"' | head -1 | cut -d'"' -f4); [ -n "$gu" ] || continue; ` +
		`grep -q "\"uuid\":\"$gu\"" "$f" && { cp=1; break; }; done; [ -n "$cp" ] && continue; printf %s "$f"; break; done`
}

// ---- what a turn ended with ----

// LastID is the id of the last record merged into the turn, "" for none.
func (t Turn) LastID() string {
	if len(t.IDs) == 0 {
		return ""
	}
	return t.IDs[len(t.IDs)-1]
}

// Answer is the text the turn ended with: what came after its last tool call.
// A turn that ends in a tool call is a stop, not an answer, and answers "".
func (t Turn) Answer() string {
	var texts []string
	for _, part := range t.Parts {
		switch part.Type {
		case "tool":
			texts = texts[:0]
		case "text":
			if text := strings.TrimSpace(part.Text); text != "" {
				texts = append(texts, text)
			}
		}
	}
	return strings.Join(texts, "\n\n")
}

// ToolCalls is a fingerprint, name and input, of each tool call in the turn, in order.
func (t Turn) ToolCalls() []string {
	var out []string
	for _, part := range t.Parts {
		if part.Type == "tool" {
			out = append(out, part.ToolName+"\x00"+string(part.Input))
		}
	}
	return out
}
