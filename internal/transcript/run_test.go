package transcript

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/shell"
)

func userTextTurn(rec, text string) Turn {
	return Turn{Role: "user", Parts: []Part{{Type: "text", Text: text, Record: rec}}}
}

func assistantTurn(rec, mid string) Turn {
	return Turn{Role: "assistant", Ts: "2026-10-23T10:00:05Z", Parts: []Part{{Type: "text", Text: "ok", Record: rec}}, Responses: []UsageRecord{{MessageID: mid, Model: "claude-fable-5-1", Input: 10}}}
}

func turnTexts(run []Turn) []string {
	var out []string
	for _, t := range run {
		for _, p := range t.Parts {
			if p.Type == "text" {
				out = append(out, t.Role+":"+p.Text)
			}
		}
	}
	return out
}

func TestRunTurns(t *testing.T) {
	const prompt = "Look around the project"
	fresh := [][]Turn{{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		userTextTurn("u2", "thanks"),
	}}
	run, file, ok := RunTurns(fresh, prompt)
	if !ok || file != 0 || len(run) != 2 {
		t.Fatalf("fresh conversation: ok=%v file=%d len=%d", ok, file, len(run))
	}
	if _, _, ok := RunTurns(fresh, "another prompt"); ok {
		t.Fatal("no prompt in the conversation should not match")
	}
	if _, _, ok := RunTurns(fresh, "   "); ok {
		t.Fatal("an empty prompt should not match")
	}

	// whitespace differences still match
	if _, _, ok := RunTurns([][]Turn{{userTextTurn("p1", "Look   around\n the project"), assistantTurn("a1", "m1")}}, prompt); !ok {
		t.Fatal("whitespace differences should still match")
	}

	// the person's next prompt ends the run
	twoPrompts := [][]Turn{{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		userTextTurn("u2", "now something else"),
		assistantTurn("a2", "m2"),
	}}
	run, _, _ = RunTurns(twoPrompts, prompt)
	if len(run) != 2 {
		t.Fatalf("the person's next prompt should end the run, got %d turns", len(run))
	}

	// a task report and a compaction summary continue it; an interruption ends it
	continuing := [][]Turn{{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		userTextTurn("n1", "<task-notification>\n<task-id>b1</task-id>\n</task-notification>"),
		assistantTurn("a2", "m2"),
		userTextTurn("c1", continuedWords+"."),
		assistantTurn("a3", "m3"),
	}}
	run, _, _ = RunTurns(continuing, prompt)
	if len(run) != 6 {
		t.Fatalf("task report and compaction summary should continue the run: %d turns", len(run))
	}
	interrupted := [][]Turn{{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		userTextTurn("i1", "[Request interrupted by user]"),
		assistantTurn("a2", "m2"),
	}}
	if run, _, _ = RunTurns(interrupted, prompt); len(run) != 2 {
		t.Fatalf("an interruption should end the run: %d turns", len(run))
	}

	// a continuation summary and a real prompt in one parsed user turn end it
	merged := [][]Turn{{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		{Role: "user", Parts: []Part{
			{Type: "text", Text: continuedWords + ".", Record: "c1"},
			{Type: "text", Text: "do this next", Record: "u3"},
		}},
		assistantTurn("a2", "m2"),
	}}
	if run, _, _ = RunTurns(merged, prompt); len(run) != 2 {
		t.Fatalf("a merged [summary, prompt] turn should end the run: %d turns", len(run))
	}

	// a queued part inside an assistant turn stays
	queued := [][]Turn{{
		userTextTurn("p1", prompt),
		{Role: "assistant", Parts: []Part{{Type: "text", Text: "ok", Record: "a1"}, {Type: "queued", Text: "also this", Record: "q1"}}},
	}}
	run, _, _ = RunTurns(queued, prompt)
	if len(run) != 2 || len(run[1].Parts) != 2 || run[1].Parts[1].Type != "queued" {
		t.Fatalf("a queued part should stay in the run: %+v", run)
	}

	// the person's text after the prompt in the anchor turn leaves only the anchor turn
	sameTurn := [][]Turn{{
		{Role: "user", Parts: []Part{{Type: "text", Text: prompt, Record: "p1"}, {Type: "text", Text: "and more", Record: "p1b"}}},
		assistantTurn("a1", "m1"),
	}}
	if run, _, _ = RunTurns(sameTurn, prompt); len(run) != 1 {
		t.Fatalf("person's text after the prompt in the anchor turn: want the anchor turn only, got %d", len(run))
	}
}

func TestRunTurnsAnchorsTheLastPrompt(t *testing.T) {
	const prompt = "Scan"
	resumed := [][]Turn{{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		userTextTurn("p2", prompt),
		assistantTurn("a2", "m2"),
	}}
	run, _, ok := RunTurns(resumed, prompt)
	if !ok || len(run) != 2 || run[0].Parts[0].Record != "p2" {
		t.Fatalf("in a resumed conversation the earlier identical prompt must not be the anchor: %+v", turnTexts(run))
	}
}

func TestRunTurnsDropsCopiedRecordsAndResponses(t *testing.T) {
	const prompt = "Scan"
	// the anchor copied into the newer file: the older file's anchor is the one taken
	old := []Turn{userTextTurn("p1", prompt), assistantTurn("a1", "m1")}
	newer := []Turn{
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		userTextTurn("u2", "next"),
	}
	run, file, ok := RunTurns([][]Turn{old, newer}, prompt)
	if !ok || file != 0 || len(run) != 2 || run[0].Parts[0].Record != "p1" {
		t.Fatalf("the anchor copied into the newer file: file=%d ok=%v run=%v", file, ok, turnTexts(run))
	}

	// a continuation turn merging a copied assistant record and a new one
	old = []Turn{userTextTurn("p1", prompt), assistantTurn("a1", "m1")}
	mergedNext := []Turn{{
		Role:  "assistant",
		Parts: []Part{{Type: "text", Text: "ok", Record: "a1"}, {Type: "text", Text: "more", Record: "a2"}},
		Responses: []UsageRecord{
			{MessageID: "m1", Model: "claude-fable-5-1", Input: 10},
			{MessageID: "m2", Model: "claude-fable-5-1", Input: 20},
		},
	}}
	run, _, ok = RunTurns([][]Turn{old, mergedNext}, prompt)
	if !ok || len(run) != 3 {
		t.Fatalf("merged continuation turn: ok=%v turns=%d", ok, len(run))
	}
	last := run[2]
	if len(last.Parts) != 1 || last.Parts[0].Record != "a2" {
		t.Fatalf("only the new part should stay: %+v", last.Parts)
	}
	if len(last.Responses) != 1 || last.Responses[0].MessageID != "m2" {
		t.Fatalf("only the new response should stay: %+v", last.Responses)
	}

	// a continuation copying a pre-anchor response, the anchor and part of the answer, then a new response
	old = []Turn{
		userTextTurn("u0", "the day's first prompt"),
		assistantTurn("a0", "m0"),
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
	}
	copier := []Turn{
		assistantTurn("a0", "m0"),
		userTextTurn("p1", prompt),
		assistantTurn("a1", "m1"),
		{
			Role:      "assistant",
			Parts:     []Part{{Type: "text", Text: "still going", Record: "a2"}},
			Responses: []UsageRecord{{MessageID: "m2", Model: "claude-fable-5-1", Input: 30}},
		},
	}
	run, _, ok = RunTurns([][]Turn{old, copier}, prompt)
	if !ok {
		t.Fatal("the second run should be found")
	}
	var ids []string
	for _, turn := range run {
		for _, r := range turn.Responses {
			ids = append(ids, r.MessageID)
		}
	}
	if got := strings.Join(ids, ","); got != "m1,m2" {
		t.Fatalf("responses of the run = %s, want m1,m2 (never the copied pre-anchor m0)", got)
	}
}

// TestRunTurnsOnAParsedContinuation reads two parsed Claude files the way a compaction lays them out: the new file
// opens with a copied assistant record and goes on with a new response before any user message.
func TestRunTurnsOnAParsedContinuation(t *testing.T) {
	dir := t.TempDir()
	const usage = `"usage":{"input_tokens":10,"output_tokens":5}`
	old := writeSession(t, dir, oldID, time.Now().Add(-2*time.Minute),
		`{"parentUuid":null,"type":"user","uuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"Run the checks"}}`,
		`{"parentUuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa0","type":"assistant","uuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","timestamp":"2026-10-06T20:00:05Z","message":{"id":"msg_1","model":"claude-fable-5-1","content":[{"type":"text","text":"Checking."}],`+usage+`}}`,
		`{"type":"continued-in","timestamp":"2026-10-06T21:17:48Z","sessionId":"`+oldID+`","continuedInSessionId":"`+newID+`"}`)
	next := writeSession(t, dir, newID, time.Now().Add(-time.Minute),
		`{"parentUuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","type":"assistant","uuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","timestamp":"2026-10-06T20:00:05Z","message":{"id":"msg_1","model":"claude-fable-5-1","content":[{"type":"text","text":"Checking."}],`+usage+`}}`,
		`{"parentUuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","type":"assistant","uuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2","timestamp":"2026-10-06T21:18:00Z","message":{"id":"msg_2","model":"claude-fable-5-1","content":[{"type":"text","text":"All good."}],`+usage+`}}`)
	oldTurns, err := Parse(old)
	if err != nil {
		t.Fatal(err)
	}
	nextTurns, err := Parse(next)
	if err != nil {
		t.Fatal(err)
	}
	run, _, ok := RunTurns([][]Turn{oldTurns, nextTurns}, "Run the checks")
	if !ok || len(run) != 3 {
		t.Fatalf("parsed continuation: ok=%v turns=%d", ok, len(run))
	}
	last := run[2]
	var got []string
	for _, r := range last.Responses {
		got = append(got, r.MessageID)
	}
	if strings.Join(got, ",") != "msg_2" {
		t.Fatalf("the new response of the continuation should be in the run, the copy once: %v", got)
	}
	for _, p := range last.Parts {
		if p.Record == "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1" {
			t.Fatalf("a copied part should be dropped: %+v", last.Parts)
		}
	}
}

func TestParserSetsPartRecordAndKeepsMidTurnNotifications(t *testing.T) {
	turns, err := Parse("testdata/queued.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	if len(turns) != 2 {
		t.Fatalf("turns: %d", len(turns))
	}
	if got := turns[0].Parts[0].Record; got != "q-u1" {
		t.Fatalf("the user part's record = %q", got)
	}
	if len(turns[1].Notifications) == 0 || !strings.Contains(turns[1].Notifications[0], "<task-notification>") {
		t.Fatalf("the mid-turn task notification should be kept: %v", turns[1].Notifications)
	}
	for _, p := range turns[1].Parts {
		if p.Type == "queued" && strings.Contains(p.Text, "<task-notification>") {
			t.Fatalf("the notification must stay out of the parts: %+v", p)
		}
	}
	line := `{"type":"user","uuid":"u-x","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"hello"}}` + "\n" +
		`{"type":"assistant","uuid":"a-x","timestamp":"2026-10-06T20:00:01Z","message":{"role":"assistant","content":[{"type":"text","text":"hi"},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/x"}}]}}`
	parsed, err := ParseBytes([]byte(line))
	if err != nil {
		t.Fatal(err)
	}
	if parsed[0].Parts[0].Record != "u-x" || len(parsed[1].Parts) != 2 {
		t.Fatalf("records: %+v", parsed)
	}
	for _, p := range parsed[1].Parts {
		if p.Record != "a-x" {
			t.Fatalf("every part of an assistant record carries its id: %+v", p)
		}
	}
}

func TestReaderWhole(t *testing.T) {
	local := NewReader(shell.Local{})
	if !local.Whole(Version{Size: 1 << 40}) {
		t.Fatal("a local file is parsed in full, however big")
	}
	remote := NewReader(&shell.Fake{Name: "gog", Remote: true})
	if !remote.Whole(Version{Size: int64(remoteTailCap)}) || remote.Whole(Version{Size: int64(remoteTailCap) + 1}) {
		t.Fatal("a remote file is whole within remoteTailCap, not past it")
	}
}

func TestFreshLineageAsksForwardHopsAnew(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().Truncate(time.Second)
	old := writeSession(t, dir, oldID, now.Add(-2*time.Minute),
		`{"parentUuid":null,"type":"user","uuid":"u1","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"build it"}}`)
	reader := NewReader(shell.Local{})
	if got := reader.Lineage(old); len(got) != 1 {
		t.Fatalf("Lineage(old) before the compaction = %v", got)
	}
	// the compaction is written after Lineage cached "no continuation"
	if err := os.WriteFile(old, []byte(`{"parentUuid":null,"type":"user","uuid":"u1","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"build it"}}`+"\n"+
		`{"type":"continued-in","timestamp":"2026-10-06T21:17:48Z","sessionId":"`+oldID+`","continuedInSessionId":"`+newID+`"}`+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	writeSession(t, dir, newID, now.Add(-time.Minute),
		`{"parentUuid":"u1","type":"user","uuid":"u2","timestamp":"2026-10-06T21:17:49Z","message":{"role":"user","content":"carry on"}}`)
	if got := reader.Lineage(old); len(got) != 1 {
		t.Fatalf("Lineage(old) still trusts the minute's cache: %v", got)
	}
	got, err := reader.FreshLineage(old)
	if err != nil || len(got) != 2 || got[0] != old || got[1] != filepath.Join(dir, newID+".jsonl") {
		t.Fatalf("FreshLineage(old) = %v, %v", got, err)
	}
}

func TestFreshLineageReportsARemoteThatDoesNotAnswer(t *testing.T) {
	dir := t.TempDir()
	old, _ := continuedSession(t)
	_ = dir
	failing := func(prefix string) *shell.Fake {
		return &shell.Fake{Name: "gog", Remote: true, Answer: func(line string) (string, error) {
			if strings.HasPrefix(line, prefix) {
				return "", errors.New("ssh: the master is reconnecting")
			}
			out, err := exec.Command("sh", "-c", line).Output()
			return string(out), err
		}}
	}
	if _, err := NewReader(failing("old=")).FreshLineage(old); err == nil {
		t.Fatal("a failed continuation ask should be an error")
	}
	if _, err := NewReader(failing("new=")).FreshLineage(filepath.Join(filepath.Dir(old), newID+".jsonl")); err == nil {
		t.Fatal("a failed predecessor ask should be an error, never a shorter lineage")
	}
}

func writtenTurn(rec, text, at string) Turn {
	return Turn{Role: "user", Parts: []Part{{Type: "text", Text: text, Record: rec, Written: at}}}
}

func TestRunTurnsWrittenAnchorsOnTheSentPrompt(t *testing.T) {
	const prompt = "check CI"
	from := time.Date(2026, 12, 17, 11, 0, 0, 200_000_000, time.UTC)
	by := time.Date(2026, 12, 17, 11, 0, 1, 0, time.UTC)
	span := Sent{From: from, By: by}.OnMachine(0, 0)
	if !span.After.Equal(time.Date(2026, 12, 17, 10, 59, 59, 200_000_000, time.UTC)) ||
		!span.Before.Equal(time.Date(2026, 12, 17, 11, 0, 31, 0, time.UTC)) {
		t.Fatalf("span = %v .. %v", span.After, span.Before)
	}
	files := [][]Turn{{
		writtenTurn("p1", prompt, "2026-12-17T10:00:00.9Z"),
		assistantTurn("a1", "m1"),
		writtenTurn("p2", prompt, "2026-12-17T11:00:00.8Z"),
		assistantTurn("a2", "m2"),
		writtenTurn("p3", prompt, "2026-12-17T11:05:12Z"),
		assistantTurn("a3", "m3"),
	}}
	run, file, ok := RunTurnsWritten(files, prompt, span)
	if !ok || file != 0 || len(run) != 2 || run[0].Parts[0].Record != "p2" {
		t.Fatalf("the delivered prompt should be the anchor: ok=%v file=%d run=%v", ok, file, turnTexts(run))
	}
}

func TestRunTurnsWrittenRefusesWhenUnsure(t *testing.T) {
	const prompt = "check CI"
	span := Span{
		After:  time.Date(2026, 12, 17, 10, 59, 59, 200_000_000, time.UTC),
		Before: time.Date(2026, 12, 17, 11, 0, 31, 0, time.UTC),
	}
	in := "2026-12-17T11:00:00.8Z"
	cases := []struct {
		name  string
		files [][]Turn
		want  bool
	}{
		{"the first text in the span differs", [][]Turn{{writtenTurn("p1", "something else", in), assistantTurn("a1", "m1")}}, false},
		{"the first text is written after the span", [][]Turn{{writtenTurn("p1", prompt, "2026-12-17T11:00:31.1Z"), assistantTurn("a1", "m1")}}, false},
		{"a text has an unreadable time", [][]Turn{{writtenTurn("p1", prompt, "noon"), assistantTurn("a1", "m1")}}, false},
		{"no text at or after the span's start", [][]Turn{{writtenTurn("p1", prompt, "2026-12-17T10:59:59.1Z"), assistantTurn("a1", "m1")}}, false},
		{"an empty prompt", [][]Turn{{writtenTurn("p1", "  ", in)}}, false},
		{"another matching text in the span", [][]Turn{{writtenTurn("p1", prompt, in), writtenTurn("p2", prompt, "2026-12-17T11:00:05Z"), assistantTurn("a1", "m1")}}, false},
		{"a matching text after the span is the next prompt", [][]Turn{{writtenTurn("p1", prompt, in), assistantTurn("a1", "m1"), writtenTurn("p2", prompt, "2026-12-17T11:00:31.1Z")}}, true},
		{"a task report is not the person's text", [][]Turn{{writtenTurn("p1", "<task-notification>\n<task-id>b1</task-id>\n</task-notification>", "2026-12-17T10:59:00Z"), writtenTurn("p2", prompt, in), assistantTurn("a1", "m1")}}, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, _, ok := RunTurnsWritten(c.files, prompt, span)
			if ok != c.want {
				t.Fatalf("ok=%v, want %v", ok, c.want)
			}
		})
	}
}

func TestRunTurnsWrittenDropsCopiedRecords(t *testing.T) {
	const prompt = "check CI"
	span := Span{
		After:  time.Date(2026, 12, 17, 10, 59, 59, 200_000_000, time.UTC),
		Before: time.Date(2026, 12, 17, 11, 0, 31, 0, time.UTC),
	}
	old := []Turn{writtenTurn("p1", prompt, "2026-12-17T11:00:00.8Z"), assistantTurn("a1", "m1")}
	newer := []Turn{
		writtenTurn("p1", prompt, "2026-12-17T11:00:00.8Z"),
		assistantTurn("a1", "m1"),
		{Role: "assistant", Parts: []Part{{Type: "text", Text: "more", Record: "a2"}}, Responses: []UsageRecord{{MessageID: "m2", Model: "claude-fable-5-1", Input: 20}}},
		writtenTurn("p2", "next", "2026-12-17T11:05:00Z"),
	}
	run, file, ok := RunTurnsWritten([][]Turn{old, newer}, prompt, span)
	if !ok || file != 0 || len(run) != 3 || run[0].Parts[0].Record != "p1" {
		t.Fatalf("the older file's anchor should be taken: ok=%v file=%d run=%v", ok, file, turnTexts(run))
	}
	if len(run[1].Responses) != 1 || run[1].Responses[0].MessageID != "m1" || len(run[2].Responses) != 1 || run[2].Responses[0].MessageID != "m2" {
		t.Fatalf("the copy must be dropped and the new response kept: %+v", run)
	}
}

func TestParserSetsWrittenOnThePersonsParts(t *testing.T) {
	line := `{"type":"user","uuid":"u-x","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"hello"}}` + "\n" +
		`{"type":"user","uuid":"u-y","timestamp":"2026-10-06T20:00:02Z","message":{"role":"user","content":[{"type":"text","text":"again"}]}}`
	parsed, err := ParseBytes([]byte(line))
	if err != nil {
		t.Fatal(err)
	}
	if len(parsed) != 1 || len(parsed[0].Parts) != 2 {
		t.Fatalf("turns: %+v", parsed)
	}
	if got := parsed[0].Parts[0].Written; got != "2026-10-06T20:00:00Z" {
		t.Fatalf("the string content part's written = %q", got)
	}
	if got := parsed[0].Parts[1].Written; got != "2026-10-06T20:00:02Z" {
		t.Fatalf("the text block part's written = %q", got)
	}
	b, err := json.Marshal(parsed[0].Parts[0])
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "written") || strings.Contains(string(b), `"at"`) {
		t.Fatalf("the person's part must carry neither written nor at in JSON: %s", b)
	}
}

func TestReaderClockOffset(t *testing.T) {
	if lo, hi, err := NewReader(shell.Local{}).ClockOffset(); err != nil || lo != 0 || hi != 0 {
		t.Fatalf("this machine: lo=%v hi=%v err=%v", lo, hi, err)
	}
	var scripts []string
	remote := &shell.Fake{Name: "gog", Remote: true, Answer: func(script string) (string, error) {
		scripts = append(scripts, script)
		return "1797500000\n", nil
	}}
	before := time.Now()
	lo, hi, err := NewReader(remote).ClockOffset()
	after := time.Now()
	if err != nil {
		t.Fatal(err)
	}
	if len(scripts) != 1 || scripts[0] != "date +%s" {
		t.Fatalf("scripts = %v", scripts)
	}
	secs := time.Unix(1797500000, 0)
	if lo < secs.Sub(after) || lo > secs.Sub(before) {
		t.Fatalf("lo=%v outside [%v, %v]", lo, secs.Sub(after), secs.Sub(before))
	}
	end := secs.Add(time.Second)
	if hi < end.Sub(after) || hi > end.Sub(before) {
		t.Fatalf("hi=%v outside [%v, %v]", hi, end.Sub(after), end.Sub(before))
	}
	bad := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return "noon\n", nil }}
	if _, _, err := NewReader(bad).ClockOffset(); err == nil {
		t.Fatal("a non-integer answer should be refused")
	}
	failing := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return "", errors.New("ssh: down") }}
	if _, _, err := NewReader(failing).ClockOffset(); err == nil {
		t.Fatal("a failed read should be an error")
	}
	oldSpan := maxClockSpan
	maxClockSpan = 10 * time.Millisecond
	t.Cleanup(func() { maxClockSpan = oldSpan })
	slow := &shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) {
		time.Sleep(30 * time.Millisecond)
		return "1797500000\n", nil
	}}
	if _, _, err := NewReader(slow).ClockOffset(); err == nil {
		t.Fatal("a reading slower than maxClockSpan should be refused")
	}
}

func bgPart(toolID, output string, input json.RawMessage) Part {
	return Part{Type: "tool", ToolName: "Bash", ToolID: toolID, At: "2026-10-06T20:00:01Z", Output: output, Input: input}
}

func TestBackgroundLaunchAndPending(t *testing.T) {
	launch := bgPart("toolu_bg1", "Command running in background with ID: bcw0x\nOutput is being written to: /tmp/x.output", json.RawMessage(`{"command":"make test","run_in_background":true}`))
	if id, ok := BackgroundLaunch(launch); !ok || id != "bcw0x" {
		t.Fatalf("a background Bash launch: id=%q ok=%v", id, ok)
	}
	agent := Part{Type: "tool", ToolName: "Agent", ToolID: "toolu_ag1", Input: json.RawMessage(`{"prompt":"x","run_in_background":true}`)}
	if _, ok := BackgroundLaunch(agent); !ok {
		t.Fatal("run_in_background in an object input is a background launch")
	}
	cut, _ := json.Marshal(`{"prompt":"x","run_in_background":true`)
	cutAgent := Part{Type: "tool", ToolName: "Agent", ToolID: "toolu_ag2", Input: cut}
	if _, ok := BackgroundLaunch(cutAgent); !ok {
		t.Fatal("run_in_background in a cut string input is a background launch")
	}
	ordinary := Part{Type: "tool", ToolName: "Agent", ToolID: "toolu_ag3", Input: json.RawMessage(`{"prompt":"x"}`)}
	if _, ok := BackgroundLaunch(ordinary); ok {
		t.Fatal("an ordinary call is not a background launch")
	}

	run := func(extra ...Turn) []Turn {
		base := []Turn{
			{Role: "assistant", Parts: []Part{launch, {Type: "text", Text: "Checking."}}},
		}
		return append(base, extra...)
	}
	if got := BackgroundPending(run()); len(got) != 1 || got[0] != "toolu_bg1" {
		t.Fatalf("a launch with no ending yet should be pending: %v", got)
	}
	note := func(inner string) Turn {
		return Turn{Role: "user", Parts: []Part{{Type: "text", Text: "<task-notification>\n" + inner + "\n</task-notification>"}}}
	}
	if got := BackgroundPending(run(note("<tool-use-id>toolu_bg1</tool-use-id>"))); len(got) != 0 {
		t.Fatalf("a user-record notification naming the call ends it: %v", got)
	}
	if got := BackgroundPending(run(Turn{Notifications: []string{"<task-notification>\n<task-id>bcw0x</task-id>\n</task-notification>"}})); len(got) != 0 {
		t.Fatalf("a mid-turn notification by task id ends it: %v", got)
	}
	if got := BackgroundPending(run(Turn{Notifications: []string{"<task-notification>\n<tool-use-id>toolu_bg1</tool-use-id>\n</task-notification>"}})); len(got) != 0 {
		t.Fatalf("a mid-turn notification by tool-use-id ends it: %v", got)
	}
	stop := Turn{Role: "assistant", Parts: []Part{{Type: "tool", ToolName: "TaskStop", ToolID: "toolu_stop", Output: "Stopped", Input: json.RawMessage(`{"task_id":"bcw0x"}`)}}}
	if got := BackgroundPending(run(stop)); len(got) != 0 {
		t.Fatalf("a successful TaskStop naming the task ends it: %v", got)
	}
}
