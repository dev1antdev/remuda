package server

import (
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/icons"
	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notes"
	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/radar"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/said"
	"github.com/dev1antdev/remuda/internal/scratch"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/subagents"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/triggers"
	"github.com/dev1antdev/remuda/internal/usage"
	"github.com/dev1antdev/remuda/internal/watch"
)

// updateGolden rewrites the roster golden files from the fixture: go test ./internal/server -run RosterGolden -update
var updateGolden = flag.Bool("update", false, "rewrite the roster golden files")

// rosterFixture is a Server whose roster names every shape the page reads: a machine with a repository workspace (a
// worktree and a folder), a tab the person named and one herdr numbered, an agent pane and a shell pane, an icon, a
// note and a Jira site. Services with no simple fixture are left nil — their absent branches are part of the contract.
func rosterFixture(t *testing.T) *Server {
	t.Helper()
	dir := t.TempDir()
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
	return &Server{
		Machines: fleet,
		Watch:    watcher,
		Radar:    radar.New(dir, nil),
		Said:     said.New(said.Inputs{}, nil),
		PRs:      prstatus.New(func(string) (shell.Shell, bool) { return nil, false }),
		Usage:    usage.NewTracker(),
		Review:   review.New(dir),
		Icons:    icon,
		Notes:    kept,
		Scratch:  shells,
		Jira:     issues,
		Limits:   limits.New(dir),
		Triggers: triggers.New(dir),
		Subagents: subagents.New(func(string, string, time.Time) (string, []transcript.Subagent, error) {
			return "", nil, nil
		}, func(string) bool { return false }),
		Health: health.New(dir, fleet, "v0.0.0-test", false),
	}
}

// TestRosterGolden pins the roster JSON and its ETag byte for byte: the plain answer, the viewer's, a restricted
// caller's (an agent's key: no login URL) and a host that serves the page only. The files do not change when the model
// moves packages.
func TestRosterGolden(t *testing.T) {
	s := rosterFixture(t)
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
	etags := map[string]string{}
	for _, c := range cases {
		s.Machines.SetServer(c.server)
		body, etag := s.rosterFor(c.viewer, c.restricted)
		etags[c.name] = etag
		path := filepath.Join("testdata", c.name)
		if *updateGolden {
			if err := os.MkdirAll("testdata", 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, append(body, '\n'), 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		want, err := os.ReadFile(path)
		if err != nil {
			t.Fatalf("%s: %v (run with -update to record it)", c.name, err)
		}
		if got, want := string(body), string(want); got+"\n" != want && got != want {
			t.Errorf("%s differs from the golden:\n got %s\nwant %s", c.name, got, want)
		}
	}
	if *updateGolden {
		raw, _ := json.MarshalIndent(etags, "", "  ")
		if err := os.WriteFile(filepath.Join("testdata", "roster-etags.json"), append(raw, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(filepath.Join("testdata", "roster-etags.json"))
	if err != nil {
		t.Fatalf("roster-etags.json: %v (run with -update to record it)", err)
	}
	var saved map[string]string
	if err := json.Unmarshal(want, &saved); err != nil {
		t.Fatal(err)
	}
	for name, etag := range etags {
		if saved[name] != etag {
			t.Errorf("%s: ETag %q, want %q", name, etag, saved[name])
		}
	}
}
