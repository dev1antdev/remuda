package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/feed"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/icons"
	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notes"
	"github.com/dev1antdev/remuda/internal/progress"
	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/push"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/said"
	"github.com/dev1antdev/remuda/internal/scratch"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/sleep"
	"github.com/dev1antdev/remuda/internal/subagents"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/triggers"
	"github.com/dev1antdev/remuda/internal/usage"
	"github.com/dev1antdev/remuda/internal/watch"
	"github.com/dev1antdev/remuda/internal/worktrees"
)

// updateGolden rewrites the roster golden files from the fixture: go test ./internal/server -run RosterGolden -update
var updateGolden = flag.Bool("update", false, "rewrite the roster golden files")

// rosterFixture is a Server whose roster names every shape the page reads: a machine with a repository workspace (a
// worktree and a folder), a tab the person named and one herdr numbered, an agent pane and a shell pane, an icon, a
// note and a Jira site, a dev server offered, a booking to continue, a workspace asleep and a folder muted. Services
// with no simple fixture are left nil — their absent branches are part of the contract. It returns the dev server
// offer's time too, which the golden keeps as a placeholder.
func rosterFixture(t *testing.T) (*Server, time.Time) {
	t.Helper()
	dir := t.TempDir()
	// the moments are fixed, so the golden does not move with the clock
	const moment = "2031-01-02T03:04:05Z"
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("limits.json", `{"bookings":{"local|w1:p1":{"machine":"local","pane":"w1:p1","at":"`+moment+`","text":"continue"}}}`)
	write("asleep.json", `{"local":{"w2":{"name":"notes","dir":"/code/notes","at":"`+moment+`","agents":[{"pane":"w2:p1","tab":"w2:t1","kind":"claude","session":"s1","dir":"/code/notes"},{"pane":"w2:p2","tab":"w2:t1","kind":"claude","session":"s2","dir":"/code/notes","title":"Fix the tests","idle":true,"unseen":true,"at":"`+moment+`"}]}}}`)
	write("mutes.json", `[{"machine":"local","dir":"/code/app","until":"`+moment+`"}]`)
	write("progress.json", `[{"machine":"local","workspace":"w1","pane":"w1:p1","agent":"claude","text":"Reproducing the test failure","at":"`+moment+`"},{"machine":"local","workspace":"w1","pane":"w1:p2","agent":"codex","text":"Checking the old branch","at":"`+moment+`","outdated":true}]`)
	// two events of the activity: the newest unread, the older one read (no field at all)
	write("feed.json", `[{"id":2,"at":"`+moment+`","kind":"input","machine":"local","pane":"w1:p1","title":"asks","unread":true},{"id":1,"at":"2031-01-02T03:04:04Z","kind":"done","machine":"local","pane":"w1:p1","title":"finished"}]`)
	snap := &coreapi.Snapshot{
		FocusedPaneID: "w1:p1",
		Workspaces: []coreapi.WorkspaceInfo{
			{WorkspaceID: "w1", Label: "api", ActiveTabID: "w1:t1", AgentStatus: coreapi.StatusWorking,
				Worktree: &coreapi.WorktreeInfo{RepoKey: "/code/app", RepoName: "app", CheckoutPath: "/code/app"}},
			{WorkspaceID: "w2", Label: "notes", ActiveTabID: "w2:t1", AgentStatus: coreapi.StatusIdle, Folder: "/code/notes"},
			{WorkspaceID: "w3", Label: "shell", ActiveTabID: "w3:t1", AgentStatus: coreapi.StatusIdle, Folder: "/tmp/shell"},
		},
		Tabs: []coreapi.TabInfo{
			{TabID: "w1:t1", WorkspaceID: "w1", Label: "review", Number: 1, AgentStatus: coreapi.StatusWorking},
			{TabID: "w2:t1", WorkspaceID: "w2", Label: "2", Number: 2, AgentStatus: coreapi.StatusIdle},
			{TabID: "w3:t1", WorkspaceID: "w3", Label: "1", Number: 1, AgentStatus: coreapi.StatusIdle},
		},
		Panes: []coreapi.PaneInfo{
			{PaneID: "w1:p1", TabID: "w1:t1", WorkspaceID: "w1", Agent: "claude", AgentStatus: coreapi.StatusBlocked, CWD: "/code/app", TerminalID: "t1"},
			{PaneID: "w1:p2", TabID: "w1:t1", WorkspaceID: "w1", CWD: "/code/app", TerminalID: "t2"},
			{PaneID: "w2:p1", TabID: "w2:t1", WorkspaceID: "w2", CWD: "/code/notes", TerminalID: "t3"},
			{PaneID: "w2:p2", TabID: "w2:t1", WorkspaceID: "w2", CWD: "/code/notes", TerminalID: "t5"},
			{PaneID: "w3:p1", TabID: "w3:t1", WorkspaceID: "w3", CWD: "/tmp/shell", TerminalID: "t4"},
		},
	}
	api := &corefake.API{Snapshot: func() (*coreapi.Snapshot, error) { return snap, nil }}
	fleet := machines.NewManagerWith(dir, nil, false, api, &corefake.Terminals{})
	watcher := watch.New(fleet, events.NewBus())
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := watcher.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	// the floating terminal's shell, as its store keeps it: one of remuda's own, which a viewer never gets
	if err := os.WriteFile(filepath.Join(dir, "scratch.json"), []byte(`{"local":"w3"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	shells := scratch.Open(dir)
	icon := icons.New(dir)
	if err := icon.SetEmoji(machines.LocalID, "/code/app", "🚀"); err != nil {
		t.Fatal(err)
	}
	kept := notes.Open(dir)
	if _, err := kept.Set(machines.LocalID, "/code/app", "the checkout's note"); err != nil {
		t.Fatal(err)
	}
	issues := jira.New(dir)
	if err := issues.Replace("https://acme.atlassian.net", "ann@acme.io", "test-token"); err != nil {
		t.Fatal(err)
	}
	alerts, err := push.New(dir)
	if err != nil {
		t.Fatal(err)
	}
	// the agent's last answer and the pull request it named, as the transcript reader would give them
	dictation := said.New(said.Inputs{
		Version: func(machine, pane string) (string, bool) { return "v1", machine == machines.LocalID && pane == "w1:p1" },
		Answer:  func(string, string) (string, string) { return "The API is ready — PR #15.", "v1" },
		Link: func(string, string) (transcript.Link, bool) {
			return transcript.Link{URL: "https://github.com/acme/app/pull/15", Label: "PR #15"}, true
		},
	}, nil)
	dictation.OnStatus(events.PaneStatus{
		Pane: events.PaneRef{Machine: machines.LocalID, Pane: "w1:p1"}, Kind: "claude", To: coreapi.StatusDone,
	})
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if dictation.Line(machines.LocalID, "w1:p1") != "" {
			break
		}
	}
	if dictation.Line(machines.LocalID, "w1:p1") == "" {
		t.Fatal("the agent's answer never came")
	}
	// one subagent of that conversation at work, as the sidebar lists it
	minions := subagents.New(func(machine, pane string, _ time.Time) (string, []transcript.Subagent, error) {
		if machine == machines.LocalID && pane == "w1:p1" {
			return "s1", []transcript.Subagent{{
				ID: "agent-a", Description: "explore · cart", Status: transcript.SubagentWorking, Started: "2026-01-01T00:00:00Z",
			}}, nil
		}
		return "", nil, nil
	}, func(string) bool { return true })
	minions.Observe(machines.LocalID, snap)
	minions.Touch()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if minions.Count(machines.LocalID, "w1:p1") != nil {
			break
		}
	}
	if minions.Count(machines.LocalID, "w1:p1") == nil {
		t.Fatal("the subagent count never came")
	}
	// a dev server the agent announced, found listening by the previews: the pane is offered as a preview
	watches := triggers.New(dir)
	watches.Listening = func(string, int) (string, bool) { return "vite", true }
	watches.Observe(events.Snapshot{Machine: machines.LocalID, Snap: snap, At: time.Now(), First: true})
	watches.OnMatch(events.OutputMatched{
		Pane: events.PaneRef{Machine: machines.LocalID, Pane: "w1:p1"}, Watch: triggers.WatchServe,
		Line: "Local: http://localhost:5173/", Pos: 1, Carried: true, At: time.Now(),
	})
	var offer *triggers.Offer
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if offer = watches.OfferOf(machines.LocalID, "w1:p1"); offer != nil {
			break
		}
	}
	if offer == nil {
		t.Fatal("the dev server offer never came")
	}
	// background creates: one waiting on its fetch, one failed at its checkout, one whose workspace w1 already stands
	// open and is on its setup step
	creations := worktrees.NewCreations()
	tick := time.Date(2031, 1, 2, 3, 0, 0, 0, time.UTC)
	creations.Clock = func() time.Time { v := tick; tick = tick.Add(time.Second); return v }
	first, err := creations.Begin(machines.LocalID, worktrees.Request{Root: "/code/app", Branch: "feature-y"}, "feature-y", "new")
	if err != nil {
		t.Fatal(err)
	}
	creations.Step(first, worktrees.StepFetch)
	second, err := creations.Begin(machines.LocalID, worktrees.Request{Root: "/code/app", Branch: "broken"}, "broken", "new")
	if err != nil {
		t.Fatal(err)
	}
	creations.Fail(second, worktrees.StepCheckout, errors.New("git worktree add: fatal: invalid reference: nope"))
	third, err := creations.Begin(machines.LocalID, worktrees.Request{Root: "/code/app", Branch: "review"}, "review", "new")
	if err != nil {
		t.Fatal(err)
	}
	creations.Opened(third, "w1")
	creations.Step(third, worktrees.StepSetup)
	return &Server{
		Machines:  fleet,
		Watch:     watcher,
		Radar:     radar.New(dir, nil),
		Said:      dictation,
		PRs:       prstatus.New(func(string) (shell.Shell, bool) { return nil, false }),
		Usage:     usage.NewTracker(),
		Review:    review.New(dir),
		Icons:     icon,
		Notes:     kept,
		Progress:  progress.Open(dir),
		Push:      alerts,
		Scratch:   shells,
		Jira:      issues,
		Limits:    limits.New(dir),
		Sleep:     &sleep.Service{Store: sleep.Open(dir)},
		Triggers:  watches,
		Subagents: minions,
		Feed:      feed.New(dir),
		Health:    health.New(dir, fleet, "v0.0.0-test", false),
		Creations: creations,
	}, offer.At
}

// TestRosterGolden pins the roster JSON and its ETag byte for byte: the plain answer, the viewer's, a restricted
// caller's (an agent's key: no login URL) and a host that serves the page only. The files do not change when the model
// moves packages.
func TestRosterGolden(t *testing.T) {
	s, servedAt := rosterFixture(t)
	mc, err := s.Machines.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	// the answer names this machine and this system: the golden keeps those two as placeholders, so it pins the model
	// and not the runner
	served, err := json.Marshal(servedAt)
	if err != nil {
		t.Fatal(err)
	}
	// the creations' ids are random, so the golden keeps them as placeholders, in the order the records started
	creationIDs := []string{}
	for _, c := range s.Creations.Of(machines.LocalID) {
		creationIDs = append(creationIDs, c.ID)
	}
	// the activity's revision starts with the clock: the golden keeps it as a placeholder, as it keeps the moment
	feedRev := strconv.FormatInt(s.Feed.Rev(), 10)
	feedRevRe := regexp.MustCompile(`"feed_rev":\d+`)
	pin := func(body []byte) []byte {
		text := strings.ReplaceAll(string(body), `"label":"`+mc.Label()+`"`, `"label":"${label}"`)
		text = strings.ReplaceAll(text, `"os":"`+runtime.GOOS+`"`, `"os":"${os}"`)
		text = strings.ReplaceAll(text, string(served), `"${served_at}"`)
		text = feedRevRe.ReplaceAllString(text, `"feed_rev":"$${feed_rev}"`)
		for i, id := range creationIDs {
			text = strings.ReplaceAll(text, `"id":"`+id+`"`, `"id":"${creation_`+strconv.Itoa(i+1)+`}"`)
		}
		return []byte(text)
	}
	unpin := func(body []byte) []byte {
		text := strings.NewReplacer("${label}", mc.Label(), "${os}", runtime.GOOS, "\"${served_at}\"", string(served), "\"${feed_rev}\"", feedRev).Replace(string(body))
		for i, id := range creationIDs {
			text = strings.ReplaceAll(text, `"id":"${creation_`+strconv.Itoa(i+1)+`}"`, `"id":"`+id+`"`)
		}
		return []byte(text)
	}
	cases := []struct {
		name       string
		viewer     bool
		restricted bool
		server     bool
	}{
		{name: "roster.json"},
		{name: "roster-viewer.json", viewer: true, restricted: true},
		{name: "roster-restricted.json", restricted: true},
		{name: "roster-server.json", server: true},
	}
	for _, c := range cases {
		s.Machines.SetServer(c.server)
		body, etag := s.rosterFor(c.viewer, c.restricted)
		path := filepath.Join("testdata", c.name)
		if *updateGolden {
			if err := os.MkdirAll("testdata", 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, append(pin(body), '\n'), 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		want, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("%s: %v (run with -update to record it)", c.name, err)
		}
		expected := bytes.TrimSuffix(unpin(want), []byte("\n"))
		if got, want := string(body), string(expected); got != want {
			t.Errorf("%s differs from the golden:\n got %s\nwant %s", c.name, got, want)
			continue
		}
		// the ETag is the server's own hash of that very answer, so it is computed from the expected bytes
		sum := sha256.Sum256(expected)
		if want := `"` + hex.EncodeToString(sum[:12]) + `"`; etag != want {
			t.Errorf("%s: ETag %q, want %q", c.name, etag, want)
		}
	}
}
