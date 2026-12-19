package updates

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/jobs"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/watch"
)

func everywhereService(t *testing.T) *Service {
	bus := events.NewBus()
	fleet := corefake.Manager(t.TempDir())
	return &Service{Health: health.New("", fleet, "dev", false), Jobs: jobs.New(bus), Restart: restart.New(fleet), Watch: watch.New(fleet, bus), Machines: fleet}
}

func TestOnlyAnUpdateWithSomethingNewerIsAStepEverywhere(t *testing.T) {
	report := &health.Report{Claude: "2.1.300", Codex: "0.80.0", CodeServer: "4.139.0"}
	latest := health.Latest{Claude: "2.1.300", Code: "4.140.0"}
	for what, want := range map[string]bool{
		"claude": false, "codex": false, "gemini": false, "code": true, "core": true,
		"remuda-release": true, "mcp": false, "restart-claude": false,
	} {
		if got := pendingUpdate(what, report, latest); got != want {
			t.Errorf("pendingUpdate(%q) = %v, want %v", what, got, want)
		}
	}
	if pendingUpdate("code", &health.Report{}, latest) {
		t.Error("nothing installed counts as an update")
	}
}

func TestEverywhereRefusesAStepThatMovedAndRunsNoneOfThem(t *testing.T) {
	s := everywhereService(t)
	if plan := s.EverywherePlan(); len(plan) != 0 {
		t.Fatalf("nothing is known, nothing offered: %+v", plan)
	}
	if _, err := s.StartEverywhere(nil); err == nil {
		t.Fatal("a run of no step started")
	}
	_, err := s.StartEverywhere([]Step{{Machine: "local", Label: "This Mac", What: "claude", Title: "Update Claude Code", Command: "npm install -g @anthropic-ai/claude-code@latest"}})
	var stale *StaleError
	if !errors.As(err, &stale) {
		t.Fatalf("a step the plan no longer holds = %v, want a StaleError", err)
	}
}

func TestARunGoesOnPastAStepThatFailsAndEndsDone(t *testing.T) {
	s := everywhereService(t)
	stepPoll = 10 * time.Millisecond
	batch := &Batch{ID: "b1", Started: time.Now(), Steps: []StepRun{
		{Step: Step{Machine: "gone", Label: "Gone", What: "claude"}, State: "waiting"},
		{Step: Step{Machine: "local", Label: "This Mac", What: "skynet", Command: "x"}, State: "waiting"},
	}}
	s.runs.list = append(s.runs.list, batch)
	s.runBatch(batch)
	got, ok := s.Everywhere("b1")
	if !ok || !got.Done || got.Ended.IsZero() {
		t.Fatalf("the run did not end: %+v", got)
	}
	if got.Steps[0].State != "skipped" || got.Steps[1].State != "skipped" || got.Steps[1].Error != "nothing left to do: up to date now" {
		t.Fatalf("steps %+v", got.Steps)
	}
	s.runs.list = append(s.runs.list, &Batch{ID: "b2"})
	if _, err := s.StartEverywhere([]Step{{Machine: "local", What: "claude"}}); !errors.Is(err, ErrBatchRunning) {
		t.Fatalf("a second run while one goes = %v, want ErrBatchRunning", err)
	}
}

// Every update a machine offers is a step, in the order, each marked pending when something newer is known; an
// update the machine is not offered is none.
func TestStepsCarryEveryOfferedUpdateMarkedPendingWhenNewerIsKnown(t *testing.T) {
	fleet := corefake.Manager(t.TempDir())
	host, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	report := &health.Report{Claude: "2.1.300", Codex: "0.80.0", Opencode: "2.6.3"}
	latest := health.Latest{Claude: "2.1.300", Codex: "0.81.0", Opencode: "2.6.4"}
	offered := map[string]Update{
		"claude":   {What: "claude", Title: "Update Claude Code", Command: "claude update"},
		"codex":    {What: "codex", Title: "Update Codex", Command: "npm install -g @openai/codex@latest"},
		"opencode": {What: "opencode", Title: "Update OpenCode", Command: "opencode upgrade"},
		"mcp":      {What: "mcp", Title: "Connect the agents (MCP)", Command: "remuda mcp install"},
	}
	steps := stepsOf(host, everywhereOrder, offered, report, latest)
	if len(steps) != 3 || steps[0].What != "claude" || steps[1].What != "codex" || steps[2].What != "opencode" {
		t.Fatalf("steps %+v: the order, and mcp is no step", steps)
	}
	if steps[0].Pending || !steps[1].Pending || !steps[2].Pending {
		t.Fatalf("pending marks: %+v", steps)
	}
	if steps[1].Machine != host.ID() || steps[1].Label != host.Label() || steps[1].Title != "Update Codex" {
		t.Fatalf("step fields: %+v", steps[1])
	}
}

// A step runs unless its command moved, or it was pending when shown and nothing newer is left now; one picked by
// hand while nothing newer was known always runs.
func TestAStepIsSkippedOnlyWhenItsCommandMovedOrItsNewerVersionWent(t *testing.T) {
	pending := Step{Machine: "gog", What: "claude", Command: "npm install -g @anthropic-ai/claude-code@latest", Pending: true}
	hand := Step{Machine: "gog", What: "claude", Command: "npm install -g @anthropic-ai/claude-code@latest"}
	upToDate := hand
	moved := pending
	moved.Command = "brew upgrade claude-code"
	for _, c := range []struct {
		name       string
		shown, now Step
		found      bool
		want       string
	}{
		{"gone from the plan", pending, Step{}, false, "nothing left to do: up to date now"},
		{"moved command", pending, moved, true, "its command changed since it was shown; look again"},
		{"moved command of a hand-picked step", hand, moved, true, "its command changed since it was shown; look again"},
		{"pending when shown, newest now", pending, pending, true, ""},
		{"pending when shown, up to date by its turn", pending, upToDate, true, "nothing left to do: up to date now"},
		{"hand-picked without anything newer", hand, upToDate, true, ""},
		{"hand-picked, moved from an older command", hand, pending, true, ""},
	} {
		if got := skipReason(c.shown, c.now, c.found); got != c.want {
			t.Errorf("%s: skipReason = %q, want %q", c.name, got, c.want)
		}
	}
}

func TestARunGoesInThePlansOrderTheHostLast(t *testing.T) {
	plan := []Step{
		{Machine: "gog", What: "claude", Command: "npm install -g @anthropic-ai/claude-code@latest", Pending: true},
		{Machine: "gog", What: "remuda-release", Command: "curl gog"},
		{Machine: "local", What: "remuda-release", Command: "curl here"},
	}
	steps, err := inPlanOrder(plan, []Step{{Machine: "local", What: "remuda-release", Command: "curl here"}, {Machine: "gog", What: "claude", Command: "npm install -g @anthropic-ai/claude-code@latest"}, plan[1]})
	if err != nil {
		t.Fatal(err)
	}
	if !steps[0].Pending {
		t.Fatalf("pending comes from the plan, not the request: %+v", steps)
	}
	var order []string
	for _, step := range steps {
		order = append(order, step.Machine+"/"+step.What)
	}
	if got := strings.Join(order, " "); got != "gog/claude gog/remuda-release local/remuda-release" {
		t.Fatalf("the run's order %s: the page's own host must restart last", got)
	}
	if steps, _ := inPlanOrder(plan, []Step{plan[2]}); len(steps) != 1 || steps[0].Machine != "local" {
		t.Fatalf("only the steps asked for run: %+v", steps)
	}
	var stale *StaleError
	if _, err := inPlanOrder(plan, []Step{{Machine: "gog", What: "claude", Command: "brew upgrade claude-code"}}); !errors.As(err, &stale) {
		t.Fatalf("a command other than the one shown = %v, want a StaleError", err)
	}
}

func TestAServersHostIsOfferedItsReleaseAlone(t *testing.T) {
	offered := []Update{{What: "core"}, {What: "mcp"}, {What: "remuda-release", Command: "curl"}, {What: "restart-claude"}}
	if kept := serverHostOnly(offered); len(kept) != 1 || kept[0].What != "remuda-release" {
		t.Fatalf("a server's host is offered %+v", kept)
	}
	if kept := serverHostOnly([]Update{{What: "core"}}); kept == nil || len(kept) != 0 {
		t.Fatalf("nothing to offer is an empty list, not %+v", kept)
	}
	s := everywhereService(t)
	s.Machines.SetServer(true)
	host, err := s.Machines.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range s.Available(host) {
		if u.What != "remuda-release" {
			t.Errorf("a server's host is offered %s", u.What)
		}
	}
}

func TestRemudaCoreFollowsARemotesReleaseAndPrecedesTheHosts(t *testing.T) {
	at := func(order []string, what string) int { return slices.Index(order, what) }
	if at(remoteOrder, "core") < at(remoteOrder, "remuda-release") {
		t.Error("a remote's remuda-core step runs before its new remuda, the one that knows `remuda core`")
	}
	if at(everywhereOrder, "core") > at(everywhereOrder, "remuda-release") {
		t.Error("the host's remuda-core step comes after the release that restarts this very remuda")
	}
}

// TestHerdrsOwnUpdatesAreGone: herdr's update, its hooks, integrations and plugins and a restart of its server are not
// offered or run any more, whichever tab sends them back.
func TestHerdrsOwnUpdatesAreGone(t *testing.T) {
	for _, what := range []string{"herdr", "hooks", "integrations", "plugins", "restart-herdr"} {
		if u, err := Plan(what, &health.Report{Claude: "2.1.300"}); err == nil {
			t.Errorf("Plan(%q) still offers %q", what, u.Title)
		}
	}
	s := everywhereService(t)
	host, err := s.Machines.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	for what, said := range map[string]string{"herdr": "nothing to update", "hooks": "nothing to update", "integrations": "nothing to update", "plugins": "nothing to update", "restart-herdr": "nothing to restart"} {
		if _, err := s.Start(host, what, "brew upgrade herdr"); err == nil || !strings.Contains(err.Error(), said) {
			t.Errorf("Start(%q) = %v, want %q", what, err, said)
		}
	}
}
