package restart

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// flappingHerdr is a client whose snapshot stays as given, and whose start can be made to run the watcher's snapshots
// in between.
type flappingHerdr struct {
	snap    *coreapi.Snapshot
	onStart func()
	started []string
}

func (f *flappingHerdr) SessionSnapshot() (*coreapi.Snapshot, error) { return f.snap, nil }

func (f *flappingHerdr) AgentStartWith(paneID, kind, name string, args []string, timeout time.Duration) error {
	f.started = append(f.started, paneID+" "+kind+" "+strings.Join(args, " "))
	if f.onStart != nil {
		f.onStart()
	}
	return nil
}

func TestMemoryRemembersTheLaunchAndStoppedShowsTheResumeLine(t *testing.T) {
	noGrace(t)
	dir := t.TempDir()
	m := OpenMemory(dir)
	started := agentPane("w1:p1", "claude", "/work/api")
	started.AgentArgs = []string{"--model", "sonnet", "--permission-mode", "plan", "--resume", sid}
	observe(m, "local", true, started)
	c := m.chats["local|w1:p1"]
	if c.Launch == nil || c.Launch.Model != "sonnet" || !slices.Equal(c.Launch.Args, []string{"--permission-mode", "plan"}) || len(c.Launch.Dropped) != 0 {
		t.Fatalf("launch: %+v", c.Launch)
	}
	if c2 := OpenMemory(dir).chats["local|w1:p1"]; c2.Launch == nil || !slices.Equal(c2.Launch.Args, []string{"--permission-mode", "plan"}) {
		t.Fatalf("chats.json round trip: %+v", c2.Launch)
	}
	observe(m, "local", true, shellPane("w1:p1", "/work/api"))
	s := m.Stopped("local")
	if len(s) != 1 {
		t.Fatalf("stopped: %+v", s)
	}
	if s[0].Command != "claude --resume "+sid+" --model sonnet --permission-mode plan" || s[0].Bare != "claude --resume "+sid || s[0].Warning != "" {
		t.Fatalf("stopped entry: %+v", s[0])
	}

	// a dropped flag names itself, and by D10 only the model is carried
	m2 := OpenMemory("")
	dropped := agentPane("w1:p1", "claude", "/work/api")
	dropped.AgentArgs = []string{"--model", "sonnet", "--debug"}
	observe(m2, "local", true, dropped)
	observe(m2, "local", true, shellPane("w1:p1", "/work/api"))
	s2 := m2.Stopped("local")
	if len(s2) != 1 || s2[0].Command != "claude --resume "+sid+" --model sonnet" || !strings.Contains(s2[0].Warning, "not carried: --debug") {
		t.Fatalf("dropped entry: %+v", s2)
	}

	// a credential in an inline settings JSON is in no saved file
	secretDir := t.TempDir()
	mSecret := OpenMemory(secretDir)
	secretPane := agentPane("w1:p1", "claude", "/work/api")
	secretPane.AgentArgs = []string{"--settings", `{"env":{"X":"q7opaqueVALUE2k"}}`}
	observe(mSecret, "local", true, secretPane)
	raw, err := os.ReadFile(filepath.Join(secretDir, chatsFile))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "q7opaque") {
		t.Fatalf("the credential was saved: %s", raw)
	}

	// not recorded, as records from before the change
	m3 := OpenMemory("")
	observe(m3, "local", true, agentPane("w1:p1", "claude", "/work/api"))
	observe(m3, "local", true, shellPane("w1:p1", "/work/api"))
	s3 := m3.Stopped("local")
	if len(s3) != 1 || s3[0].Command != "claude --resume "+sid || s3[0].Warning != "its model and arguments were not recorded: Claude Code's defaults apply" {
		t.Fatalf("unrecorded entry: %+v", s3)
	}
}

func TestAPlainSnapshotDoesNotRewriteChats(t *testing.T) {
	dir := t.TempDir()
	m := OpenMemory(dir)
	p := agentPane("w1:p1", "claude", "/work/api")
	p.AgentArgs = []string{"--model", "sonnet"}
	observe(m, "local", true, p)
	path := filepath.Join(dir, chatsFile)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	observe(m, "local", false, p)
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("an unchanged snapshot rewrote chats.json: %v", err)
	}
}

func TestANilForegroundKeepsTheRecordedLaunch(t *testing.T) {
	m := OpenMemory("")
	p := agentPane("w1:p1", "claude", "/work/api")
	p.AgentArgs = []string{"--model", "sonnet"}
	observe(m, "local", true, p)
	p.AgentArgs = nil
	observe(m, "local", false, p)
	if l := m.chats["local|w1:p1"].Launch; l == nil || l.Model != "sonnet" {
		t.Fatalf("launch erased: %+v", l)
	}
}

func TestTheObserverLeavesAHeldEntryWhileTheStartIsConfirmed(t *testing.T) {
	noGrace(t)
	dir := t.TempDir()
	m := OpenMemory(dir)
	ons := 0
	m.OnStopped = func(string) { ons++ }
	observe(m, "local", true, agentPane("w1:p1", "claude", "/work/api"))
	observe(m, "local", true, shellPane("w1:p1", "/work/api"))
	if len(m.Stopped("local")) != 1 {
		t.Fatal("not listed")
	}
	onsListed := ons
	shellSnap := snapshot(shellPane("w1:p1", "/work/api"))
	agentSnap := snapshot(agentPane("w1:p1", "claude", "/work/api"))
	client := &flappingHerdr{snap: shellSnap}
	client.onStart = func() {
		m.Observe(events.Snapshot{Machine: "local", Snap: agentSnap, At: time.Now()})
		m.Observe(events.Snapshot{Machine: "local", Snap: shellSnap, At: time.Now()})
	}
	r := &Restarter{Memory: m}
	var log []string
	out := r.resumeOne(client, "local", m.Stopped("local")[0], func(Stopped, string) error { return nil }, func(line string) { log = append(log, line) })
	if !out.failed || out.back {
		t.Fatalf("the agent left at once, and counts as back: %+v\n%s", out, strings.Join(log, "\n"))
	}
	if _, ok := m.chats["local|w1:p1"]; !ok {
		t.Fatal("chat forgotten after a failed start")
	}
	if len(m.Stopped("local")) != 1 || ons != onsListed {
		t.Fatalf("stopped %+v, OnStopped %d → %d", m.Stopped("local"), onsListed, ons)
	}
	if _, ok := OpenMemory(dir).chats["local|w1:p1"]; !ok {
		t.Fatal("chats.json lost the chat")
	}
	observe(m, "local", false, shellPane("w1:p1", "/work/api"))
	if len(m.Stopped("local")) != 1 || ons != onsListed {
		t.Fatalf("a later shell snapshot: %+v, OnStopped %d → %d", m.Stopped("local"), onsListed, ons)
	}
}

func TestADisplacedChatWaitsInReopenOnItsAgentsFolder(t *testing.T) {
	noGrace(t)
	dir := t.TempDir()
	m := OpenMemory(dir)
	ran := agentPane("w1:p1", "claude", "/work/api")
	ran.ForegroundCWD = "/work/api/sub"
	ran.AgentArgs = []string{"--model", "sonnet"}
	observe(m, "local", true, ran)
	restored := shellPane("w1:p1", "/work/api")
	restored.Restored = true
	observe(m, "local", false, restored)
	stopped := m.Stopped("local")
	if len(stopped) != 1 {
		t.Fatalf("stopped: %+v", stopped)
	}
	otherPane := withSession(agentPane("w1:p1", "claude", "/work/api"), otherSid)
	client := &flappingHerdr{snap: snapshot(otherPane)}
	r := &Restarter{Memory: m}
	var log []string
	r.resume(client, "local", stopped, func(Stopped, string) error { return nil }, func(line string) { log = append(log, line) })
	closed := m.Closed()
	if len(closed) != 1 || closed[0].Dir != "/work/api/sub" || closed[0].Session != sid || closed[0].Launch == nil || closed[0].Launch.Model != "sonnet" {
		t.Fatalf("closed: %+v", closed)
	}
	if len(m.Stopped("local")) != 0 {
		t.Fatal("still listed")
	}
	if !strings.Contains(strings.Join(log, "\n"), "waits in Reopen a closed agent (Alt+Z)") {
		t.Fatalf("log:\n%s", strings.Join(log, "\n"))
	}
	if len(OpenMemory(dir).Closed()) != 1 {
		t.Fatal("the closed entry is not on disk")
	}
	observe(m, "local", false, otherPane)
	if len(m.Closed()) != 1 || m.chats["local|w1:p1"].Session != otherSid {
		t.Fatalf("after the next snapshot: %+v %+v", m.Closed(), m.chats["local|w1:p1"])
	}
	if len(m.Stopped("local")) != 0 {
		t.Fatal("a second Resume press still finds it")
	}
	// Reopen starts it in the folder its agent ran in
	placer := &fakePlacer{snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w9", Label: "sub", Folder: "/work/api/sub"}}}}
	place, err := r.reopenWith(placer, "local", closed[0])
	if err != nil || place.Pane != "w9:p7" || len(placer.tabs) != 1 || placer.tabs[0] != "w9 " {
		t.Fatalf("reopen: place %+v err %v tabs %v", place, err, placer.tabs)
	}
}

func TestTheBackAlreadyLookDisplacesAnotherSession(t *testing.T) {
	noGrace(t)
	m := OpenMemory("")
	observe(m, "local", true, agentPane("w1:p1", "claude", "/work/api"))
	observe(m, "local", true, shellPane("w1:p1", "/work/api"))
	otherPane := withSession(agentPane("w1:p1", "claude", "/work/api"), otherSid)
	client := &flappingHerdr{snap: snapshot(otherPane)}
	r := &Restarter{Memory: m}
	var log []string
	out := r.resumeOne(client, "local", m.Stopped("local")[0], func(Stopped, string) error { return nil }, func(line string) { log = append(log, line) })
	if out.back || len(client.started) != 0 {
		t.Fatalf("counted as back on another conversation: %+v, started %v", out, client.started)
	}
	closed := m.Closed()
	if len(closed) != 1 || closed[0].Session != sid {
		t.Fatalf("closed: %+v", closed)
	}
	if len(m.Stopped("local")) != 0 {
		t.Fatal("still listed")
	}
}

func TestADisplacementWhoseWriteFailsLeavesNoReopenEntry(t *testing.T) {
	noGrace(t)
	dir := t.TempDir()
	m := OpenMemory(dir)
	observe(m, "local", true, agentPane("w1:p1", "claude", "/work/api"))
	observe(m, "local", true, shellPane("w1:p1", "/work/api"))
	if err := os.Mkdir(filepath.Join(dir, closedFile), 0o755); err != nil {
		t.Fatal(err)
	}
	otherPane := withSession(agentPane("w1:p1", "claude", "/work/api"), otherSid)
	client := &flappingHerdr{snap: snapshot(otherPane)}
	r := &Restarter{Memory: m}
	var log []string
	r.resume(client, "local", m.Stopped("local"), func(Stopped, string) error { return nil }, func(line string) { log = append(log, line) })
	if len(m.Closed()) != 0 {
		t.Fatalf("a failed write listed a Reopen entry: %+v", m.Closed())
	}
	if len(m.Stopped("local")) != 0 {
		t.Fatal("source kept while its pane runs another conversation")
	}
	text := strings.Join(log, "\n")
	if !strings.Contains(text, "could not be kept for Reopen") || !strings.Contains(text, "bring it back by hand: claude --resume "+sid+" in its folder") {
		t.Fatalf("log:\n%s", text)
	}
	if strings.Contains(text, "waits in Reopen") {
		t.Fatalf("claimed Reopen after a failed write:\n%s", text)
	}
	if len(OpenMemory(dir).Closed()) != 0 {
		t.Fatal("a Reopen entry on disk after a failed write")
	}
}

func TestCarryOnResumesWithTheRecordedLaunchAndNamesWhatItLeftOut(t *testing.T) {
	m := onCore(OpenMemory(""))
	r := New(nil)
	r.Memory = m
	remembered(m, "gog", map[string]Chat{
		"w1:p1": {Kind: "claude", Session: sid, Dir: "/work/api", Title: "api", Launch: &sessions.Launch{Model: "sonnet", Args: []string{"--permission-mode", "plan"}}},
		"w1:p2": {Kind: "codex", Session: otherSid, Dir: "/work/api", Title: "api", Launch: &sessions.Launch{Model: "gpt-6.1-sol", Dropped: []string{"--debug"}}},
	})
	client := &fakeCore{snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "ws-1", Label: "api", Folder: "/work/api"}}}}
	var log []string
	out := r.carryOn(client, "gog", m.Stopped("gog"), func(Stopped, string) error { return nil }, func(line string) { log = append(log, line) })
	if len(client.started) != 2 ||
		client.started[0] != "t1 claude --resume "+sid+" --model sonnet --permission-mode plan" ||
		client.started[1] != "t2 codex resume "+otherSid+" --model gpt-6.1-sol" {
		t.Fatalf("started: %v", client.started)
	}
	text := strings.Join(log, "\n")
	if !strings.Contains(text, "! not carried: --debug") {
		t.Fatalf("log:\n%s", text)
	}
	var warned []string
	for _, o := range out {
		if o.warn != "" {
			warned = append(warned, o.warn)
		}
	}
	if len(warned) != 1 || !strings.Contains(warned[0], "--debug") {
		t.Fatalf("warnings: %v\n%s", warned, text)
	}
	if len(m.Stopped("gog")) != 0 || len(m.Closed()) != 0 {
		t.Fatalf("dealt with: %+v %+v", m.Stopped("gog"), m.Closed())
	}
}

// otherCore is a fakeCore whose started agent comes up on another conversation.
type otherCore struct {
	*fakeCore
	after string
}

func (o *otherCore) AgentStartWith(paneID, kind, name string, args []string, timeout time.Duration) error {
	if err := o.fakeCore.AgentStartWith(paneID, kind, name, args, timeout); err != nil {
		return err
	}
	for i := range o.fakeCore.snap.Panes {
		if o.fakeCore.snap.Panes[i].PaneID == paneID {
			o.fakeCore.snap.Panes[i].AgentSession = &coreapi.AgentSession{Kind: "id", Value: o.after}
		}
	}
	return nil
}

func TestAHerdrChatStaysWhenItsDisplacementCannotBeWritten(t *testing.T) {
	dir := t.TempDir()
	m := onCore(OpenMemory(dir))
	if err := os.Mkdir(filepath.Join(dir, closedFile), 0o755); err != nil {
		t.Fatal(err)
	}
	r := New(nil)
	r.Memory = m
	remembered(m, "gog", map[string]Chat{
		"w1:p1": {Kind: "codex", Session: sid, Dir: "/work/api", Title: "api"},
	})
	api := &otherCore{fakeCore: &fakeCore{snap: &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "ws-1", Label: "api", Folder: "/work/api"}}}}, after: otherSid}
	var log []string
	out := r.carryOn(api, "gog", m.Stopped("gog"), func(Stopped, string) error { return nil }, func(line string) { log = append(log, line) })
	if len(out.failed()) != 1 {
		t.Fatalf("outcome: %+v\n%s", out, strings.Join(log, "\n"))
	}
	if len(m.Closed()) != 0 {
		t.Fatalf("a Reopen entry after a failed write: %+v", m.Closed())
	}
	if len(m.Stopped("gog")) != 1 {
		t.Fatalf("the herdr chat left the list: %+v", m.Stopped("gog"))
	}
	if !strings.Contains(strings.Join(log, "\n"), "it could not be kept for Reopen") {
		t.Fatalf("log:\n%s", strings.Join(log, "\n"))
	}
}

// swapHerdr is a coreapi.API whose agent leaves on /exit and starts again as it is asked.
type swapHerdr struct {
	corefake.API
	pane      coreapi.PaneInfo
	readCalls int
	started   []string
}

func (s *swapHerdr) snapshot() *coreapi.Snapshot {
	return &coreapi.Snapshot{Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api"}}, Panes: []coreapi.PaneInfo{s.pane}}
}

func TestSwapResumesWithTheLivePanesLaunchAndReportsWhatItLeftOut(t *testing.T) {
	wasLeave := LeavePoll
	LeavePoll = time.Millisecond
	t.Cleanup(func() { LeavePoll = wasLeave })
	pane := agentPane("w1:p1", "claude", "/work/api")
	pane.PaneID, pane.Title = "w1:p1", "api"
	pane.AgentArgs = []string{"--model", "sonnet", "--permission-mode", "plan"}
	h := &swapHerdr{pane: pane}
	h.Snapshot = func() (*coreapi.Snapshot, error) { return h.snapshot(), nil }
	h.PaneReadF = func(string) (string, error) {
		h.readCalls++
		if h.readCalls == 1 {
			return "❯ Reply with PROBE-OK.", nil
		}
		return "❯ /restart\nUnknown command: /restart", nil
	}
	h.AgentPromptF = func(target, text string) error {
		if text == "/exit" {
			h.pane.Agent, h.pane.AgentStatus, h.pane.AgentSession = "", "", nil
		}
		return nil
	}
	h.AgentStartWithF = func(paneID, kind, name string, args []string, timeout time.Duration) error {
		h.started = append(h.started, paneID+" "+kind+" "+strings.Join(args, " "))
		h.pane.Agent, h.pane.AgentStatus, h.pane.AgentSession = kind, coreapi.StatusIdle, nil
		return nil
	}
	m := OpenMemory("")
	var notes []string
	m.Note = func(machineID, title, body string) { notes = append(notes, title+" | "+body) }
	r := New(nil)
	r.Memory = m
	client := &h.API
	var warn string
	var err error
	func() {
		var log []string
		warn, err = r.swap("local|w1:p1", client, pane, agents["claude"], sid, func(line string) { log = append(log, line) })
		if err == nil && !strings.Contains(strings.Join(log, "\n"), "claude --resume "+sid+" --model sonnet --permission-mode plan") {
			t.Errorf("log:\n%s", strings.Join(log, "\n"))
		}
	}()
	if err != nil {
		t.Fatalf("swap: %v", err)
	}
	if len(h.started) != 1 || h.started[0] != "w1:p1 claude --resume "+sid+" --model sonnet --permission-mode plan" {
		t.Fatalf("started: %v", h.started)
	}
	if warn != "" || len(notes) != 0 {
		t.Fatalf("warn %q notes %v", warn, notes)
	}

	// a dropped flag names itself and, by D10, only the model is carried
	h.pane = pane
	h.pane.AgentArgs = []string{"--model", "sonnet", "--debug"}
	h.started = nil
	h.readCalls = 0
	warn, err = r.swap("local|w1:p1", client, h.pane, agents["claude"], sid, func(string) {})
	if err != nil {
		t.Fatalf("swap with a dropped flag: %v", err)
	}
	if len(h.started) != 1 || h.started[0] != "w1:p1 claude --resume "+sid+" --model sonnet" {
		t.Fatalf("started: %v", h.started)
	}
	if warn != "not carried: --debug" {
		t.Fatalf("warn %q", warn)
	}
	// r.Pane writes the activity row; called here through swap by Pane is tested in noteWarn
	r.noteWarn("local", "Claude Code in api restarted without all of its options", warn)
	if len(notes) != 1 || !strings.Contains(notes[0], "--debug") {
		t.Fatalf("notes: %v", notes)
	}
}

func TestSwapReportsAnAgentThatLeavesAtOnce(t *testing.T) {
	wasLeave := LeavePoll
	LeavePoll = time.Millisecond
	t.Cleanup(func() { LeavePoll = wasLeave })
	pane := agentPane("w1:p1", "claude", "/work/api")
	h := &swapHerdr{pane: pane}
	h.Snapshot = func() (*coreapi.Snapshot, error) { return h.snapshot(), nil }
	h.PaneReadF = func(string) (string, error) {
		h.readCalls++
		if h.readCalls == 1 {
			return "❯ Reply with PROBE-OK.", nil
		}
		return "❯ /restart\nUnknown command: /restart", nil
	}
	h.AgentPromptF = func(target, text string) error {
		if text == "/exit" {
			h.pane.Agent, h.pane.AgentStatus, h.pane.AgentSession = "", "", nil
		}
		return nil
	}
	h.AgentStartWithF = func(paneID, kind, name string, args []string, timeout time.Duration) error {
		h.pane.Agent, h.pane.AgentStatus, h.pane.AgentSession = "", "", nil // leaves at once
		return nil
	}
	r := New(nil)
	r.Memory = OpenMemory("")
	_, err := r.swap("local|w1:p1", &h.API, pane, agents["claude"], sid, func(string) {})
	if err == nil || !strings.Contains(err.Error(), "left right after it started") || !strings.Contains(err.Error(), "claude --resume "+sid) {
		t.Fatalf("err: %v", err)
	}
}

func TestSwapDisplacesAConversationThatComesUpOnAnother(t *testing.T) {
	wasLeave := LeavePoll
	LeavePoll = time.Millisecond
	t.Cleanup(func() { LeavePoll = wasLeave })
	pane := agentPane("w1:p1", "claude", "/work/api")
	pane.ForegroundCWD = "/work/api/sub"
	h := &swapHerdr{pane: pane}
	h.Snapshot = func() (*coreapi.Snapshot, error) { return h.snapshot(), nil }
	h.PaneReadF = func(string) (string, error) {
		h.readCalls++
		if h.readCalls == 1 {
			return "❯ Reply with PROBE-OK.", nil
		}
		return "❯ /restart\nUnknown command: /restart", nil
	}
	h.AgentPromptF = func(target, text string) error {
		if text == "/exit" {
			h.pane.Agent, h.pane.AgentStatus, h.pane.AgentSession = "", "", nil
		}
		return nil
	}
	h.AgentStartWithF = func(paneID, kind, name string, args []string, timeout time.Duration) error {
		h.pane.Agent, h.pane.AgentStatus = kind, coreapi.StatusIdle
		h.pane.AgentSession = &coreapi.AgentSession{Kind: "id", Value: otherSid}
		return nil
	}
	m := OpenMemory("")
	r := New(nil)
	r.Memory = m
	_, err := r.swap("local|w1:p1", &h.API, pane, agents["claude"], sid, func(string) {})
	if err == nil || !strings.Contains(err.Error(), "waits in Reopen a closed agent") {
		t.Fatalf("err: %v", err)
	}
	closed := m.Closed()
	if len(closed) != 1 || closed[0].Session != sid || closed[0].Dir != "/work/api/sub" {
		t.Fatalf("closed: %+v", closed)
	}
}
