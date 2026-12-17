// Package chat finds the conversation behind a pane: the session file
// herdr names — Claude Code's, Codex's or Gemini's, by the pane's agent —
// followed through the files a compaction moved it to, and what its last
// turn says. The transcript is read, never written.
package chat

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
	"github.com/dev1antdev/remuda/internal/watch"
)

// NotFoundError is a pane or session the lens cannot show.
type NotFoundError struct{ Err error }

func (e *NotFoundError) Error() string { return e.Err.Error() }

func (e *NotFoundError) Unwrap() error { return e.Err }

// Service reads conversations through the watcher's cache and each machine's transcripts.
type Service struct {
	Machines *machines.Manager
	Watch    *watch.Watcher

	tails tailCache
}

// namedFile is the session file the pane's agent names, as named, without following compactions.
func (c *Service) namedFile(machineID string, pane *coreapi.PaneInfo) (*machines.Machine, string, bool) {
	if pane.AgentSession == nil {
		return nil, "", false
	}
	mc, err := c.Machines.Get(machineID)
	if err != nil {
		return nil, "", false
	}
	path, err := mc.Transcripts.ResolveSession(pane.AgentSession.Agent, pane.Dir(), pane.AgentSession.Kind, pane.AgentSession.Value)
	if err != nil {
		return nil, "", false
	}
	return mc, path, true
}

// SessionFile is the file a pane's conversation lives in now, with the machine it is on.
func (c *Service) SessionFile(machineID string, pane *coreapi.PaneInfo) (*machines.Machine, string, bool) {
	mc, path, ok := c.namedFile(machineID, pane)
	if !ok {
		return nil, "", false
	}
	return mc, mc.Transcripts.Live(path), true
}

// LiveConversation is the id of the file the pane's own conversation began in, the same through Claude Code
// compactions: the pane's named session walked back through its continued-in records alone; "" when the pane names
// none or a step could not be read.
func (c *Service) LiveConversation(machineID, paneID string) (string, error) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return "", &NotFoundError{fmt.Errorf("pane %s not found", paneID)}
	}
	mc, path, ok := c.namedFile(machineID, pane)
	if !ok {
		return "", nil
	}
	origin, ok := mc.Transcripts.Origin(path)
	if !ok {
		return "", nil
	}
	return transcript.SessionID(origin), nil
}

// LastWrite is when the pane's session file was last written.
func (c *Service) LastWrite(machineID string, pane *coreapi.PaneInfo) (time.Time, bool) {
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return time.Time{}, false
	}
	version, err := mc.Transcripts.Version(path)
	if err != nil {
		return time.Time{}, false
	}
	return version.Time(), true
}

// LastWriteOf is LastWrite for the radar's recovery: zero when there is nothing to say.
func (c *Service) LastWriteOf(machineID string, pane *coreapi.PaneInfo) time.Time {
	at, _ := c.LastWrite(machineID, pane)
	return at
}

// SessionVersion is the version of the pane's session file, for a reader that skips an unchanged file.
func (c *Service) SessionVersion(machineID, paneID string) (string, bool) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return "", false
	}
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return "", false
	}
	version, err := mc.Transcripts.Version(path)
	if err != nil {
		return "", false
	}
	return version.String(), true
}

// ConversationVersion is what the chat's ETag follows — the live file's version and its subagents' stamp — false without a session file.
func (c *Service) ConversationVersion(machineID, paneID string) (string, bool) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return "", false
	}
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return "", false
	}
	version, err := mc.Transcripts.Version(path)
	if err != nil {
		return "", false
	}
	if stamp := mc.Transcripts.SubagentsStamp(path, time.Now()); stamp != "" {
		return version.String() + "-" + stamp, true
	}
	return version.String(), true
}

// RecentSubagents is what the pane's live conversation spawned that may still be at work at now (transcript.Reader's
// RecentSubagents: the ones silent past QuietAfter are not read), and the id of the file they belong to, which the
// transcript viewer opens a subagent of; none when the pane has no session file.
func (c *Service) RecentSubagents(machineID, paneID string, now time.Time) (string, []transcript.Subagent, error) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return "", nil, nil
	}
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return "", nil, nil
	}
	list, err := mc.Transcripts.RecentSubagents(path, now)
	return strings.TrimSuffix(rpath.For(mc.Home()).Base(path), ".jsonl"), list, err
}

// Background is what the pane's agent has running off its own loop: background calls (run_in_background) not
// reported back and subagents working or quiet, in a few words; "" when none. An error says the look could not be
// sure — no session file, a transcript read only in part (remote over remoteTailCap), a conversation that continues
// an earlier one, a read that failed — so the idle sleep never takes it for nothing running.
func (c *Service) Background(machineID, paneID string, now time.Time) (string, error) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return "", errors.New("no such pane")
	}
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return "", errors.New("its conversation could not be read")
	}
	version, err := mc.Transcripts.Version(path)
	if err != nil {
		return "", err
	}
	if !mc.Transcripts.Whole(version) {
		return "", errors.New("its conversation is too long to read whole")
	}
	earlier, err := mc.Transcripts.PredecessorOf(path)
	if err != nil {
		return "", err
	}
	if earlier != "" {
		return "", errors.New("it continues an earlier conversation")
	}
	turns, err := mc.Transcripts.Turns(path, version)
	if err != nil {
		return "", err
	}
	running, known := transcript.BackgroundTasks(turns)
	if !known {
		return "", errors.New("it continues an earlier conversation")
	}
	_, subagents, err := c.RecentSubagents(machineID, paneID, now)
	if err != nil {
		return "", err
	}
	notDone := 0
	for _, s := range subagents {
		if s.Status == transcript.SubagentWorking || s.Status == transcript.SubagentQuiet {
			notDone++
		}
	}
	var words []string
	if n := len(running); n > 0 {
		words = append(words, fmt.Sprintf("%d background %s running", n, plural(n, "task", "tasks")))
	}
	if notDone > 0 {
		words = append(words, fmt.Sprintf("%d %s not done", notDone, plural(notDone, "subagent", "subagents")))
	}
	return strings.Join(words, ", "), nil
}

func plural(n int, one, many string) string {
	if n == 1 {
		return one
	}
	return many
}

// LastWriteOfPane is LastWrite by pane id, for the watchdog.
func (c *Service) LastWriteOfPane(machineID, paneID string) (time.Time, bool) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return time.Time{}, false
	}
	return c.LastWrite(machineID, pane)
}

// LastTurn is the assistant's latest turn in a pane's conversation; false when the turn is the person's or there is none.
func (c *Service) LastTurn(machineID, paneID string) (transcript.Turn, bool) {
	turns, ok := c.paneTurns(machineID, paneID)
	if !ok || len(turns) == 0 {
		return transcript.Turn{}, false
	}
	last := turns[len(turns)-1]
	return last, last.Role == "assistant"
}

// paneTurns parses a pane's live conversation whole; false when the pane or its file is unknown.
func (c *Service) paneTurns(machineID, paneID string) ([]transcript.Turn, bool) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return nil, false
	}
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return nil, false
	}
	version, err := mc.Transcripts.Version(path)
	if err != nil {
		return nil, false
	}
	turns, err := mc.Transcripts.Turns(path, version)
	if err != nil {
		return nil, false
	}
	return turns, true
}

// PullRequest is the last pull or merge request the pane's agent named in an answer.
func (c *Service) PullRequest(machineID, paneID string) (transcript.Link, bool) {
	turns, ok := c.paneTurns(machineID, paneID)
	if !ok {
		return transcript.Link{}, false
	}
	return transcript.PullRequest(turns)
}

// Texts is the last n texts of the pane's conversation, the person's prompts (those sent while the agent worked too)
// and the agent's answers alike, newest first: what an issue key the work is about is read from.
func (c *Service) Texts(machineID, paneID string, n int) []string {
	turns, ok := c.paneTurns(machineID, paneID)
	if !ok {
		return nil
	}
	var out []string
	for i := len(turns) - 1; i >= 0 && len(out) < n; i-- {
		parts := turns[i].Parts
		for j := len(parts) - 1; j >= 0 && len(out) < n; j-- {
			if (parts[j].Type == "text" || parts[j].Type == "queued") && parts[j].Text != "" {
				out = append(out, parts[j].Text)
			}
		}
	}
	return out
}

// LastToolCalls is the last n tool calls of the assistant's latest turn, for the loop check.
func (c *Service) LastToolCalls(machineID, paneID string, n int) []string {
	last, ok := c.LastTurn(machineID, paneID)
	if !ok {
		return nil
	}
	calls := last.ToolCalls()
	if len(calls) > n {
		calls = calls[len(calls)-n:]
	}
	return calls
}

// RateLimited says whether the pane's conversation ends in the harness's note that a subscription limit stopped the
// agent, read off the last 64 KB of its live file, with when it was written and its words.
func (c *Service) RateLimited(machineID, paneID string) (time.Time, string, bool) {
	pane, _ := c.Watch.Pane(machineID, paneID)
	if pane == nil {
		return time.Time{}, "", false
	}
	mc, path, ok := c.SessionFile(machineID, pane)
	if !ok {
		return time.Time{}, "", false
	}
	version, err := mc.Transcripts.Version(path)
	if err != nil {
		return time.Time{}, "", false
	}
	tail, err := mc.Transcripts.ReadFrom(path, max(0, version.Size-64<<10))
	if err != nil {
		return time.Time{}, "", false
	}
	return transcript.RateLimited(tail)
}

// Denied is what Claude Code refused without asking in the pane's conversation after a record ("" for all of it): the
// calls nobody was there to approve, and whether the latest turn stopped on one.
func (c *Service) Denied(machineID, paneID, after string) transcript.Denials {
	turns, ok := c.paneTurns(machineID, paneID)
	if !ok {
		return transcript.Denials{}
	}
	return transcript.DeniedAfter(turns, after)
}

// LastAnswer is the text the assistant's latest turn ended with and the id of its last record; "" when the turn ends in a tool call.
func (c *Service) LastAnswer(machineID, paneID string) (string, string) {
	last, ok := c.LastTurn(machineID, paneID)
	if !ok {
		return "", ""
	}
	return last.Answer(), last.LastID()
}

// Conversation is what the chat lens shows: one session file and its neighbours in the folder.
type Conversation struct {
	ID       string
	Path     string // "" when the pane has no conversation yet
	Dir      string
	Own      bool // the session asked for by id or the pane's own agent session: never the folder's newest fallback
	Version  transcript.Version
	Sessions []transcript.SessionInfo

	reader *transcript.Reader
	tails  *tailCache
	stamp  string // of the subagents' files, so the ETag moves with them
}

// ETag changes whenever the file does, or one of its subagents' files.
func (conv Conversation) ETag() string {
	if conv.stamp != "" {
		return fmt.Sprintf(`"%s-%s-%s"`, conv.ID, conv.Version, conv.stamp)
	}
	return fmt.Sprintf(`"%s-%s"`, conv.ID, conv.Version)
}

// spawnTools are the tools whose call starts a subagent: Agent today, Task in older transcripts.
var spawnTools = map[string]bool{"Agent": true, "Task": true}

// SubagentsOf is the conversation's subagents the turns given have a use for, as they stand: the ones their Agent
// calls spawned, and the ones that may still be at work (transcript.Reader.SubagentsFor) — never every subagent of a
// long session, whose transcripts weigh a gigabyte between them.
func (conv Conversation) SubagentsOf(turns []transcript.Turn) []transcript.Subagent {
	if conv.reader == nil || conv.Path == "" {
		return nil
	}
	spawnedBy := map[string]bool{}
	for _, turn := range turns {
		for _, part := range turn.Parts {
			if part.Type == "tool" && part.ToolID != "" && spawnTools[part.ToolName] {
				spawnedBy[part.ToolID] = true
			}
		}
	}
	list, _ := conv.reader.SubagentsFor(conv.Path, spawnedBy, time.Now())
	return list
}

// Subagent is one of the conversation's subagents on its own, for the viewer: its turns priced, with its file's version.
func (conv Conversation) Subagent(id string) ([]transcript.Turn, transcript.Version, error) {
	if conv.reader == nil {
		return nil, transcript.Version{}, &NotFoundError{fmt.Errorf("subagent %s not found", id)}
	}
	if transcript.FormatOf(conv.Path) == transcript.Opencode {
		turns, version, found, err := conv.reader.OpencodeSubagent(conv.Path, id)
		if err != nil {
			return nil, version, err
		}
		if !found {
			return nil, version, &NotFoundError{fmt.Errorf("subagent %s not found", id)}
		}
		return usage.PriceTurns(turns), version, nil
	}
	if !conv.reader.HasSubagent(conv.Path, id, time.Now()) {
		return nil, transcript.Version{}, &NotFoundError{fmt.Errorf("subagent %s not found", id)}
	}
	turns, version, err := conv.reader.SubagentTurns(conv.Path, id)
	if err != nil {
		return nil, version, err
	}
	return usage.PriceTurns(turns), version, nil
}

// Turns parses the conversation at the version Open saw, every answer priced.
func (conv Conversation) Turns() ([]transcript.Turn, error) {
	turns, err := conv.reader.Turns(conv.Path, conv.Version)
	if err != nil {
		return nil, err
	}
	return usage.PriceTurns(turns), nil
}

// TurnsThroughCompactions is Turns over every file the conversation lived in, oldest first: a compaction moves it to a
// new file, and a recap of the period wants what came before it too.
func (conv Conversation) TurnsThroughCompactions() ([]transcript.Turn, error) {
	var all []transcript.Turn
	for _, path := range conv.reader.Lineage(conv.Path) {
		version, err := conv.reader.Version(path)
		if err != nil {
			continue
		}
		turns, err := conv.reader.Turns(path, version)
		if err != nil {
			return nil, err
		}
		all = append(all, turns...)
	}
	return usage.PriceTurns(all), nil
}

// Tail is what a tile asks for at a file version: the last turns, and the agent's plan over the whole conversation, which
// a plan set thirty turns ago would otherwise leave out.
type Tail struct {
	Turns []transcript.Turn
	Plan  []transcript.PlanItem
}

// LastTurns is the conversation's last n turns and its plan at the version Open saw, parsed once per version however many tiles ask for them.
func (conv Conversation) LastTurns(n int) (Tail, error) {
	key := tailKey{path: conv.Path, version: conv.Version, n: n}
	if conv.tails != nil {
		if tail, ok := conv.tails.lookup(key); ok {
			return tail, nil
		}
	}
	turns, err := conv.Turns()
	if err != nil {
		return Tail{}, err
	}
	tail := Tail{Turns: lastTurns(turns, n), Plan: transcript.Plan(turns)}
	if conv.tails != nil {
		conv.tails.remember(key, tail)
	}
	return tail, nil
}

// lastTurns is the last n of the turns, all of them when there are no more than n: a copy, so the cache that
// keeps the tail does not pin the whole parsed conversation behind it.
func lastTurns(turns []transcript.Turn, n int) []transcript.Turn {
	if n <= 0 || len(turns) <= n {
		return turns
	}
	return append([]transcript.Turn(nil), turns[len(turns)-n:]...)
}

// tailCache keeps the tail of a session file at a version: the pollers of a tail ask for the same slice within seconds of each other.
type tailCache struct {
	mu      sync.Mutex
	entries map[tailKey]Tail
	order   []tailKey // oldest first
}

type tailKey struct {
	path    string
	version transcript.Version
	n       int
}

const tailCacheSize = 64

func (c *tailCache) lookup(key tailKey) (Tail, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	tail, ok := c.entries[key]
	return tail, ok
}

func (c *tailCache) remember(key tailKey, tail Tail) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[tailKey]Tail{}
	}
	if _, known := c.entries[key]; !known {
		c.order = append(c.order, key)
	}
	c.entries[key] = tail
	for len(c.order) > tailCacheSize {
		delete(c.entries, c.order[0])
		c.order = c.order[1:]
	}
}

// Open finds the conversation to show: a pane's live one (followed through compactions, unless a session of its folder is asked for by id),
// or, without a pane, a session by folder and id, read-only. An unknown pane or session is a NotFoundError; a Path of "" is an empty chat.
// For a tail only (a tile's last turns) the folder's sessions are not listed: a tile never shows them, and the listing reads every file's title.
func (c *Service) Open(mc *machines.Machine, paneID, sessionID, dir string, tail bool) (Conversation, error) {
	return c.open(mc, paneID, sessionID, dir, tail, true)
}

// OpenOwn is Open for a reader who may see only the pane's own conversation: a pane whose session cannot be found is an
// empty chat, never the newest session of its folder, which may be anyone's.
func (c *Service) OpenOwn(mc *machines.Machine, paneID, sessionID, dir string, tail bool) (Conversation, error) {
	return c.open(mc, paneID, sessionID, dir, tail, false)
}

func (c *Service) open(mc *machines.Machine, paneID, sessionID, dir string, tail, newest bool) (Conversation, error) {
	conv := Conversation{reader: mc.Transcripts, tails: &c.tails}
	if paneID == "" {
		path, err := mc.Transcripts.ResolveSession("", dir, "id", sessionID)
		if err != nil {
			return conv, &NotFoundError{fmt.Errorf("session %s: %w", sessionID, err)}
		}
		conv.Dir, conv.Path = dir, path
		conv.Own = true
	} else {
		pane, _ := c.Watch.Pane(mc.ID(), paneID)
		if pane == nil {
			return conv, &NotFoundError{fmt.Errorf("pane %s not found", paneID)}
		}
		conv.Dir = pane.Dir()
		format := transcript.FormatOfAgent(pane.Agent) // the folder's sessions of the pane's own agent: those it can resume
		if sessionID != "" {                           // only a session of this folder: another folder's is the viewer's business
			if mc.Local() {
				conv.Sessions, _ = mc.Transcripts.Sessions(format, conv.Dir)
				for _, session := range conv.Sessions {
					if session.ID == sessionID {
						conv.Path = session.Path
					}
				}
			} else if path, err := mc.Transcripts.ResolveSession(pane.Agent, conv.Dir, "id", sessionID); err == nil && mc.Transcripts.OwnsSession(format, conv.Dir, path) {
				conv.Path = path
			}
			conv.Own = conv.Path != ""
		}
		// a session asked for by id is never swapped for the pane's current one: an empty chat says it is gone
		if conv.Path == "" && sessionID == "" && pane.AgentSession != nil {
			conv.Path, _ = mc.Transcripts.ResolveSession(pane.AgentSession.Agent, conv.Dir, pane.AgentSession.Kind, pane.AgentSession.Value)
			conv.Own = conv.Path != ""
		}
		if conv.Path == "" && sessionID == "" && (mc.Local() || format == transcript.Opencode) && newest {
			if conv.Sessions == nil {
				conv.Sessions, _ = mc.Transcripts.Sessions(format, conv.Dir)
			}
			if len(conv.Sessions) > 0 {
				conv.Path = conv.Sessions[0].Path
			}
		}
	}
	if conv.Path == "" {
		return conv, nil
	}
	// a compacted conversation went on in a newer file, unless this very file was asked for
	if sessionID == "" {
		conv.Path = mc.Transcripts.Live(conv.Path)
	}
	version, err := mc.Transcripts.Version(conv.Path)
	if err != nil {
		return conv, err
	}
	conv.Version = version
	conv.ID = transcript.SessionID(conv.Path)
	conv.stamp = mc.Transcripts.SubagentsStamp(conv.Path, time.Now())
	if conv.Sessions == nil && (mc.Local() || transcript.FormatOf(conv.Path) == transcript.Opencode) && paneID != "" && !tail {
		conv.Sessions, _ = mc.Transcripts.Sessions(transcript.FormatOf(conv.Path), conv.Dir)
	}
	return conv, nil
}
