package chat

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
)

// runspend fixtures: Claude Code session files laid out as the CLI writes them, read by a local reader.

const (
	rsUser = `{"type":"user","uuid":"%s","timestamp":"%s","message":{"role":"user","content":%s}}`
	rsText = `{"type":"assistant","uuid":"%s","timestamp":"%s","message":{"id":"%s","model":"%s","content":[{"type":"text","text":%s}],"usage":{"input_tokens":%d,"output_tokens":%d}}}`
	rsTool = `{"type":"assistant","uuid":"%s","timestamp":"%s","message":{"id":"%s","model":"claude-fable-5-1","content":[{"type":"tool_use","id":"%s","name":"%s","input":%s}],"usage":{"input_tokens":10,"output_tokens":5}}}`
	rsRes  = `{"type":"user","uuid":"%s","timestamp":"%s","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"%s","content":"done"}]}}`
	rsErr  = `{"type":"assistant","uuid":"%s","timestamp":"%s","isApiErrorMessage":true,"message":{"id":"%s","model":"claude-fable-5-1","content":[{"type":"text","text":"API Error"}],"usage":{"input_tokens":0,"output_tokens":0}}}`
)

func quote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func rsLine(format string, args ...any) string { return fmt.Sprintf(format, args...) }

func rsWrite(t *testing.T, path string, lines ...string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func rsSub(t *testing.T, sessionPath, id, toolUseID string, finished bool, lines ...string) {
	t.Helper()
	dir := transcript.SubagentsDir(sessionPath)
	meta, _ := json.Marshal(map[string]any{"toolUseId": toolUseID, "description": "work", "finished": finished})
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	rsWrite(t, filepath.Join(dir, id+".jsonl"), lines...)
	rsWrite(t, filepath.Join(dir, id+".meta.json"), string(meta))
}

// rsConv reads a conversation on a local reader. Service.RunSpent's one synchronous session reread (a pane whose
// session is not named yet) is covered by the code path only: the Conversation tests below cover the accounting.
func rsConv(path string) Conversation {
	return Conversation{Path: path, reader: transcript.NewReader(shell.Local{})}
}

func rsRun(t *testing.T, sessionPath, prompt string) (usage.Totals, error) {
	t.Helper()
	return rsConv(sessionPath).RunSpent(prompt, transcript.Span{})
}

func rsCount(t *testing.T, tot usage.Totals, wantTurns int, wantInput, wantOutput, wantUnknown int, wantCost bool) {
	t.Helper()
	if tot.Turns != wantTurns || tot.Input != int64(wantInput) || tot.Output != int64(wantOutput) || tot.Unknown != wantUnknown {
		t.Fatalf("totals = %+v, want turns %d input %d output %d unknown %d", tot, wantTurns, wantInput, wantOutput, wantUnknown)
	}
	if wantCost && tot.Cost <= 0 || !wantCost && tot.Cost != 0 {
		t.Fatalf("cost %v, want > 0 = %v", tot.Cost, wantCost)
	}
}

func TestRunSpentCountsOnlyTheRun(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u0", "2026-10-24T09:00:00Z", quote("earlier work")),
		rsLine(rsText, "a0", "2026-10-24T09:00:05Z", "m0", "claude-fable-5-1", quote("earlier"), 999, 99),
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		rsLine(rsUser, "u2", "2026-10-24T10:01:00Z", quote("what did you find?")),
		rsLine(rsText, "a2", "2026-10-24T10:01:05Z", "m2", "claude-fable-5-1", quote("Stuff."), 200, 20),
	)
	tot, err := rsRun(t, path, "Scan the repo")
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 1, 100, 10, 0, true)
	model, ok := usage.Lookup("claude-fable-5-1")
	if !ok {
		t.Fatal("the catalog should know Fable 5.1")
	}
	want := usage.Cost(model, usage.Tokens{Input: 100, Output: 10}, "", "")
	if tot.Cost != want {
		t.Fatalf("cost %v, want the catalog's %v", tot.Cost, want)
	}
}

func TestRunSpentCountsARepeatedMessageOnce(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		rsLine(rsText, "a1b", "2026-10-24T10:00:06Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
	)
	tot, err := rsRun(t, path, "Scan the repo")
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 1, 100, 10, 0, true)
}

func spawnParent(t *testing.T, extra ...string) (path string) {
	dir := t.TempDir()
	path = filepath.Join(dir, "s.jsonl")
	lines := []string{
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsTool, "a1", "2026-10-24T10:00:01Z", "m-call", "toolu_run", "Agent", `{"description":"work","prompt":"do it"}`),
		rsLine(rsRes, "u2", "2026-10-24T10:00:05Z", "toolu_run"),
		rsLine(rsText, "a2", "2026-10-24T10:00:06Z", "m-final", "claude-fable-5-1", quote("Done."), 20, 2),
	}
	lines = append(lines, extra...)
	rsWrite(t, path, lines...)
	return path
}

func TestRunSpentCountsTheRunsSubagents(t *testing.T) {
	path := spawnParent(t)
	rsSub(t, path, "agent-run", "toolu_run", true,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:04Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30),
	)
	tot, err := rsRun(t, path, "Scan the repo")
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 3, 330, 37, 0, true)

	// the same subagent, without the meta's finish, is done before its spawn call's result was handed over
	dir := t.TempDir()
	p2 := filepath.Join(dir, "s.jsonl")
	rsWrite(t, p2,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsTool, "a1", "2026-10-24T10:00:01Z", "m-call", "toolu_run", "Agent", `{"description":"work","prompt":"do it"}`),
		rsLine(rsRes, "u2", "2026-10-24T10:00:05Z", "toolu_run"),
		rsLine(rsText, "a2", "2026-10-24T10:00:06Z", "m-final", "claude-fable-5-1", quote("Done."), 20, 2),
	)
	rsSub(t, p2, "agent-run", "toolu_run", false,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:04Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30),
	)
	tot, err = rsRun(t, p2, "Scan the repo")
	if err != nil {
		t.Fatalf("a foreground subagent whose last record precedes its spawn call's result should count: %v", err)
	}
	rsCount(t, tot, 3, 330, 37, 0, true)
}

func TestRunSpentRefusesAnUnfinishedOrUnreadSubagent(t *testing.T) {
	build := func(t *testing.T) string {
		path := filepath.Join(t.TempDir(), "s.jsonl")
		rsWrite(t, path,
			rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
			rsLine(rsTool, "a1", "2026-10-24T10:00:01Z", "m-call", "toolu_run", "Agent", `{"description":"work","prompt":"do it"}`),
			rsLine(rsRes, "u2", "2026-10-24T10:00:05Z", "toolu_run"),
			rsLine(rsText, "a2", "2026-10-24T10:00:06Z", "m-final", "claude-fable-5-1", quote("Done."), 20, 2),
		)
		return path
	}
	// records after the result: not finished
	path := build(t)
	rsSub(t, path, "agent-run", "toolu_run", false,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:10Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30),
	)
	if _, err := rsRun(t, path, "Scan the repo"); !errors.Is(err, transcript.ErrSubagentNotDone) {
		t.Fatalf("a subagent with records after its spawn call's result: %v", err)
	}
	// silent past ReportedAfter (status done by silence), no meta finish, records after the result: not proof
	path = build(t)
	rsSub(t, path, "agent-run", "toolu_run", false,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:10Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30),
	)
	for _, name := range []string{"agent-run.jsonl", "agent-run.meta.json"} {
		p := filepath.Join(transcript.SubagentsDir(path), name)
		old := time.Now().Add(-time.Hour)
		if err := os.Chtimes(p, old, old); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := rsRun(t, path, "Scan the repo"); !errors.Is(err, transcript.ErrSubagentNotDone) {
		t.Fatalf("silence must not prove a subagent finished: %v", err)
	}
	// only its prompt record: not finished
	path = build(t)
	rsSub(t, path, "agent-run", "toolu_run", false,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
	)
	if _, err := rsRun(t, path, "Scan the repo"); !errors.Is(err, transcript.ErrSubagentNotDone) {
		t.Fatalf("a subagent that has not answered: %v", err)
	}
	// the meta says it finished: counted
	path = build(t)
	rsSub(t, path, "agent-run", "toolu_run", true,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:10Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30),
	)
	if _, err := rsRun(t, path, "Scan the repo"); err != nil {
		t.Fatalf("the meta's finish should count: %v", err)
	}
	// a spawn call with a result but no subagent file is an error; so is one whose meta is missing
	path = build(t)
	if _, err := rsRun(t, path, "Scan the repo"); err == nil || !strings.Contains(err.Error(), "could not be read") {
		t.Fatalf("a spawn call whose subagent is not found: %v", err)
	}
	path = build(t)
	dir := transcript.SubagentsDir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	rsWrite(t, filepath.Join(dir, "agent-run.jsonl"),
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:04Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30))
	if _, err := rsRun(t, path, "Scan the repo"); err == nil {
		t.Fatal("a subagent whose meta is missing cannot be matched to its spawn call")
	}
}

func TestRunSpentCountsResponsesOnceAcrossCompactions(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "11111111-1111-1111-1111-111111111111.jsonl")
	next := filepath.Join(dir, "22222222-2222-2222-2222-222222222222.jsonl")
	rsWrite(t, old,
		rsLine(rsUser, "u0", "2026-10-24T09:00:00Z", quote("the day's first prompt")),
		rsLine(rsText, "a0", "2026-10-24T09:00:05Z", "m0", "claude-fable-5-1", quote("earlier"), 999, 99),
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		`{"type":"continued-in","timestamp":"2026-10-24T10:00:06Z","sessionId":"11111111-1111-1111-1111-111111111111","continuedInSessionId":"22222222-2222-2222-2222-222222222222"}`,
	)
	// the continuation opens with copies of an earlier response, the prompt and part of the answer, then new work
	rsWrite(t, next,
		rsLine(rsText, "a0", "2026-10-24T09:00:05Z", "m0", "claude-fable-5-1", quote("earlier"), 999, 99),
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		rsLine(rsText, "a2", "2026-10-24T10:00:10Z", "m2", "claude-fable-5-1", quote("Found it."), 200, 20),
	)
	tot, err := rsConv(old).RunSpent("Scan the repo", transcript.Span{})
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 2, 300, 30, 0, true)
}

func TestRunSpentSeesACompactionWrittenAfterTheLineageWasCached(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "11111111-1111-1111-1111-111111111111.jsonl")
	next := filepath.Join(dir, "22222222-2222-2222-2222-222222222222.jsonl")
	rsWrite(t, old,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
	)
	conv := rsConv(old)
	if got := conv.reader.Lineage(old); len(got) != 1 {
		t.Fatalf("Lineage before the compaction = %v", got)
	}
	// now the compaction is written, after Lineage cached "no continuation"
	rsWrite(t, old,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		`{"type":"continued-in","timestamp":"2026-10-24T10:00:06Z","sessionId":"11111111-1111-1111-1111-111111111111","continuedInSessionId":"22222222-2222-2222-2222-222222222222"}`,
	)
	rsWrite(t, next,
		rsLine(rsText, "a2", "2026-10-24T10:00:10Z", "m2", "claude-fable-5-1", quote("Found it."), 200, 20),
	)
	if got := conv.reader.Lineage(old); len(got) != 1 {
		t.Fatalf("Lineage still trusts the minute's cache: %v", got)
	}
	tot, err := conv.RunSpent("Scan the repo", transcript.Span{})
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 2, 300, 30, 0, true)
}

func TestRunSpentCountsASubagentBesideThePredecessorFile(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "11111111-1111-1111-1111-111111111111.jsonl")
	next := filepath.Join(dir, "22222222-2222-2222-2222-222222222222.jsonl")
	rsWrite(t, old,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsTool, "a1", "2026-10-24T10:00:01Z", "m-call", "toolu_run", "Agent", `{"description":"work","prompt":"do it"}`),
		rsLine(rsRes, "u2", "2026-10-24T10:00:05Z", "toolu_run"),
		rsLine(rsText, "a2", "2026-10-24T10:00:06Z", "m-final", "claude-fable-5-1", quote("Done."), 20, 2),
		`{"type":"continued-in","timestamp":"2026-10-24T10:00:07Z","sessionId":"11111111-1111-1111-1111-111111111111","continuedInSessionId":"22222222-2222-2222-2222-222222222222"}`,
	)
	rsSub(t, old, "agent-run", "toolu_run", true,
		rsLine(rsUser, "s1", "2026-10-24T10:00:02Z", quote("do it")),
		rsLine(rsText, "s2", "2026-10-24T10:00:04Z", "m-sub", "claude-fable-5-1", quote("done"), 300, 30),
	)
	rsWrite(t, next,
		rsLine(rsUser, "u3", "2026-10-24T10:05:00Z", quote("what next?")),
		rsLine(rsText, "a3", "2026-10-24T10:05:05Z", "m-later", "claude-fable-5-1", quote("More."), 700, 70),
	)
	tot, err := rsConv(next).RunSpent("Scan the repo", transcript.Span{})
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 3, 330, 37, 0, true)
}

func TestRunSpentCountsAForkCopyOnce(t *testing.T) {
	path := spawnParent(t)
	rsSub(t, path, "agent-fork", "toolu_run", true,
		rsLine(rsText, "f1", "2026-10-24T10:00:06Z", "m-final", "claude-fable-5-1", quote("Done."), 20, 2),
		rsLine(rsText, "f2", "2026-10-24T10:00:09Z", "m-fork", "claude-fable-5-1", quote("fork work"), 50, 5),
	)
	tot, err := rsRun(t, path, "Scan the repo")
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 3, 80, 12, 0, true)
}

func TestRunSpentRefusesABackgroundLaunchUntilItReports(t *testing.T) {
	launch := rsLine(rsTool, "a1", "2026-10-24T10:00:01Z", "m-call", "toolu_bg", "Agent", `{"description":"work","prompt":"do it","run_in_background":true}`)
	lines := func(extra ...string) []string {
		base := []string{
			rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
			launch,
			rsLine(rsText, "a2", "2026-10-24T10:00:03Z", "m-final", "claude-fable-5-1", quote("Done."), 20, 2),
		}
		return append(base, extra...)
	}
	// not reported back yet
	dir := t.TempDir()
	p1 := filepath.Join(dir, "s.jsonl")
	rsWrite(t, p1, lines()...)
	if _, err := rsRun(t, p1, "Scan the repo"); !errors.Is(err, transcript.ErrBackgroundRunning) {
		t.Fatalf("a background launch not reported back: %v", err)
	}
	// reported back mid-turn: a queued_command attachment of origin task-notification naming its task
	dir = t.TempDir()
	p2 := filepath.Join(dir, "s.jsonl")
	note := `{"type":"attachment","uuid":"q-n1","timestamp":"2026-10-24T10:00:02Z","attachment":{"type":"queued_command","prompt":"<task-notification>\n<task-id>task-bg</task-id>\n<tool-use-id>toolu_bg</tool-use-id>\n</task-notification>","commandMode":"task-notification","origin":{"kind":"task-notification"}}}`
	rsWrite(t, p2, lines(note)...)
	tot, err := rsRun(t, p2, "Scan the repo")
	if err != nil {
		t.Fatalf("a background launch that reported back mid-turn: %v", err)
	}
	if tot.Turns != 2 {
		t.Fatalf("the parent's own records of the run are measured: %+v", tot)
	}
}

func TestRunSpentCountsBackgroundBash(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		`{"type":"assistant","uuid":"a1","timestamp":"2026-10-24T10:00:01Z","message":{"id":"m-call","model":"claude-fable-5-1","content":[{"type":"tool_use","id":"toolu_bg","name":"Bash","input":{"command":"make test","run_in_background":true}}],"usage":{"input_tokens":10,"output_tokens":5}}}`,
	)
	// no result yet at all: the launch part has no output but the input asks for the background
	if _, err := rsRun(t, path, "Scan the repo"); !errors.Is(err, transcript.ErrBackgroundRunning) {
		t.Fatalf("a background Bash not reported back: %v", err)
	}
}

func TestRunSpentOnAnUnpricedModel(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "some-unknown-model", quote("Looking."), 100, 10),
	)
	tot, err := rsRun(t, path, "Scan the repo")
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 1, 100, 10, 1, false)
}

func TestRunSpentErrorsWhenNothingToCount(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsErr, "a1", "2026-10-24T10:00:05Z", "m1"),
	)
	if _, err := rsRun(t, path, "Scan the repo"); !errors.Is(err, ErrNoUsage) {
		t.Fatalf("a prompt with no usage record: %v", err)
	}
	path2 := filepath.Join(dir, "other.jsonl")
	rsWrite(t, path2,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("something else")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
	)
	if _, err := rsRun(t, path2, "Scan the repo"); !errors.Is(err, ErrPromptNotFound) {
		t.Fatalf("a prompt not in the conversation: %v", err)
	}
}

func TestRunSpentRefusesAPartAfterTheAnchorThatIsTooLongToReadWhole(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "11111111-1111-1111-1111-111111111111.jsonl")
	next := filepath.Join(dir, "22222222-2222-2222-2222-222222222222.jsonl")
	rsWrite(t, old,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		`{"type":"continued-in","timestamp":"2026-10-24T10:00:06Z","sessionId":"11111111-1111-1111-1111-111111111111","continuedInSessionId":"22222222-2222-2222-2222-222222222222"}`,
	)
	big := strings.Repeat("x", 1<<20)
	lines := make([]string, 0, 18)
	for i := 0; i < 17; i++ {
		lines = append(lines, rsLine(rsUser, fmt.Sprintf("u-big-%d", i), "2026-10-24T10:01:00Z", quote(big)))
	}
	rsWrite(t, next, lines...)
	// a local file is parsed in full, so the cut only befalls a remote file over remoteTailCap
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(line string) (string, error) {
		out, err := exec.Command("sh", "-c", line).Output()
		return string(out), err
	}}
	conv := Conversation{Path: old, reader: transcript.NewReader(host)}
	if _, err := conv.RunSpent("Scan the repo", transcript.Span{}); err == nil || !strings.Contains(err.Error(), "too long to read whole") {
		t.Fatalf("a remote file after the anchor's over a whole read: %v", err)
	}
}

func rsSpan(from, by string) transcript.Span {
	f, _ := time.Parse(time.RFC3339, from)
	b, _ := time.Parse(time.RFC3339, by)
	return transcript.Sent{From: f, By: b}.OnMachine(0, 0)
}

func TestRunSpentWindowedCountsOnlyTheDeliveredRunInAReusedSession(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u0", "2026-10-24T09:00:00Z", quote("check CI")),
		rsLine(rsText, "a0", "2026-10-24T09:00:05Z", "m0", "claude-fable-5-1", quote("earlier"), 999, 99),
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("check CI")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		rsLine(rsUser, "u2", "2026-10-24T10:05:00Z", quote("check CI")),
		rsLine(rsText, "a2", "2026-10-24T10:05:05Z", "m2", "claude-fable-5-1", quote("Later."), 700, 70),
	)
	tot, err := rsConv(path).RunSpent("check CI", rsSpan("2026-10-24T10:00:00Z", "2026-10-24T10:00:01Z"))
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 1, 100, 10, 0, true)
}

func TestRunSpentWindowedRefusesAMessageSentMidRun(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("Scan the repo")),
		`{"type":"attachment","uuid":"q1","timestamp":"2026-10-24T10:00:02Z","attachment":{"type":"queued_command","prompt":"also this","commandMode":"prompt","humanTurn":true,"origin":{"kind":"human"}}}`,
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
	)
	span := rsSpan("2026-10-24T10:00:00Z", "2026-10-24T10:00:01Z")
	if _, err := rsConv(path).RunSpent("Scan the repo", span); !errors.Is(err, ErrMessageMidRun) {
		t.Fatalf("a message sent mid-run: %v", err)
	}
	// the zero span keeps REM-33's behaviour: the queued part stays in the run
	if _, err := rsConv(path).RunSpent("Scan the repo", transcript.Span{}); err != nil {
		t.Fatalf("the zero span: %v", err)
	}
}

func TestRunSpentWindowedRefusesWhenTheFirstTextIsNotThePrompt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	rsWrite(t, path,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00Z", quote("something else")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
		rsLine(rsUser, "u2", "2026-10-24T10:00:10Z", quote("Scan the repo")),
		rsLine(rsText, "a2", "2026-10-24T10:00:15Z", "m2", "claude-fable-5-1", quote("Looking."), 200, 20),
	)
	span := rsSpan("2026-10-24T10:00:00Z", "2026-10-24T10:00:01Z")
	if _, err := rsConv(path).RunSpent("Scan the repo", span); !errors.Is(err, ErrPromptNotSent) {
		t.Fatalf("another text before the prompt in the window: %v", err)
	}
}

func TestRunSpentWindowedSkipsALineageFileUntouchedSinceTheWindow(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, "11111111-1111-1111-1111-111111111111.jsonl")
	next := filepath.Join(dir, "22222222-2222-2222-2222-222222222222.jsonl")
	// the old file holds a matching text inside the window: were it parsed, the window would hold two and the run
	// would be refused; its mtime, before the window, says it is not parsed
	rsWrite(t, old,
		rsLine(rsUser, "u0", "2026-10-24T10:00:00.500Z", quote("Scan the repo")),
		rsLine(rsText, "a0", "2026-10-24T10:00:03Z", "m0", "claude-fable-5-1", quote("earlier"), 888, 88),
		`{"type":"continued-in","timestamp":"2026-10-24T09:30:00Z","sessionId":"11111111-1111-1111-1111-111111111111","continuedInSessionId":"22222222-2222-2222-2222-222222222222"}`,
	)
	rsWrite(t, next,
		rsLine(rsUser, "u1", "2026-10-24T10:00:00.800Z", quote("Scan the repo")),
		rsLine(rsText, "a1", "2026-10-24T10:00:05Z", "m1", "claude-fable-5-1", quote("Looking."), 100, 10),
	)
	conv := rsConv(next)
	if got := conv.reader.Predecessor(next); got != old {
		t.Fatalf("predecessor = %q, want %q", got, old)
	}
	oldTime := time.Date(2026, 10, 24, 9, 0, 0, 0, time.UTC)
	if err := os.Chtimes(old, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	tot, err := conv.RunSpent("Scan the repo", rsSpan("2026-10-24T10:00:00Z", "2026-10-24T10:00:01Z"))
	if err != nil {
		t.Fatalf("the old file should not be parsed: %v", err)
	}
	rsCount(t, tot, 1, 100, 10, 0, true)
}
