package chat

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/transcript"
)

// codex fixtures: real Codex 0.177.4 rollouts (anonymized) copied into a temp HOME's Codex sessions folder.

var codexRootFiles = map[string]string{
	"waited":     "rollout-2026-12-18T02-11-00-01a286b3-cdf3-7281-a956-c66207dfd47e.jsonl",
	"unreported": "rollout-2026-12-18T02-12-02-01a286b4-c1e5-7ca2-865d-ae7a6d7e6b7c.jsonl",
}

func rsCodexSet(t *testing.T, set string) (dir, root string) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	src := filepath.Join("..", "transcript", "testdata", "codex-delegation", set)
	dir = filepath.Join(home, ".codex", "sessions", "2026", "12", "18")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(src, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, e.Name()), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir, filepath.Join(dir, codexRootFiles[set])
}

func rsRewriteLines(t *testing.T, path string, change func(lines []string) []string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimRight(string(data), "\n"), "\n")
	if err := os.WriteFile(path, []byte(strings.Join(change(lines), "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestCodexRunSpentCountsTheRootAndItsChildren(t *testing.T) {
	_, root := rsCodexSet(t, "waited")
	tot, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{})
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 7, 20925, 185, 7, false)
	if tot.CacheRead != 90871 {
		t.Fatalf("cache read = %d", tot.CacheRead)
	}
}

func TestCodexRunSpentWaitsForAnUnreportedChild(t *testing.T) {
	_, root := rsCodexSet(t, "unreported")
	_, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this, in order: 1) Run the shell command: echo start. 2) After you have its output, use the spawn_agent tool to start ONE sub-agent with task_name 'sleeper'. Its task: 'Use the sleep tool to pause for 25 seconds, then reply with the single word done.' 3) Do NOT call wait_agent. Right after spawning, end your turn by replying with the single word spawned.", transcript.Span{})
	if !errors.Is(err, transcript.ErrBackgroundRunning) {
		t.Fatalf("an unreported child should be still running: %v", err)
	}
}

func TestCodexRunSpentWaitsForAChildTurnNotEnded(t *testing.T) {
	dir, root := rsCodexSet(t, "waited")
	echo := filepath.Join(dir, "rollout-2026-12-18T02-11-08-01a286b3-ecdb-7901-97c5-da121a49be83.jsonl")
	rsRewriteLines(t, echo, func(lines []string) []string {
		var kept []string
		for _, line := range lines {
			if strings.Contains(line, `"type":"task_complete"`) {
				continue
			}
			kept = append(kept, line)
		}
		return kept
	})
	_, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{})
	if !errors.Is(err, transcript.ErrBackgroundRunning) {
		t.Fatalf("a child with a turn not ended should be still running: %v", err)
	}
}

func TestCodexRunSpentRefusesAMissingReportedChild(t *testing.T) {
	dir, root := rsCodexSet(t, "waited")
	if err := os.Remove(filepath.Join(dir, "rollout-2026-12-18T02-11-08-01a286b3-ecdb-7901-97c5-da121a49be83.jsonl")); err != nil {
		t.Fatal(err)
	}
	_, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{})
	if err == nil || errors.Is(err, transcript.ErrBackgroundRunning) || !strings.Contains(err.Error(), "could not be found") {
		t.Fatalf("a reported child that cannot be found should be an error: %v", err)
	}
}

func TestCodexRunSpentRefusesAChildOfAnotherConversation(t *testing.T) {
	dir, root := rsCodexSet(t, "waited")
	echo := filepath.Join(dir, "rollout-2026-12-18T02-11-08-01a286b3-ecdb-7901-97c5-da121a49be83.jsonl")
	rsRewriteLines(t, echo, func(lines []string) []string {
		var rec map[string]any
		if err := json.Unmarshal([]byte(lines[0]), &rec); err != nil {
			t.Fatal(err)
		}
		payload, _ := rec["payload"].(map[string]any)
		payload["session_id"] = "another-root"
		data, _ := json.Marshal(rec)
		lines[0] = string(data)
		return lines
	})
	_, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{})
	if err == nil || !strings.Contains(err.Error(), "not of its conversation") {
		t.Fatalf("a child of another root should be refused: %v", err)
	}
}

func TestCodexRunSpentStopsAtTheNextPersonsTurn(t *testing.T) {
	_, root := rsCodexSet(t, "waited")
	next := []string{
		`{"timestamp":"2026-12-18T01:12:00.000Z","ordinal":900,"type":"event_msg","payload":{"type":"task_started","turn_id":"next-turn","root_turn_id":"next-turn"}}`,
		`{"timestamp":"2026-12-18T01:12:01.000Z","ordinal":901,"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"A later prompt"}]}}`,
		`{"timestamp":"2026-12-18T01:12:02.000Z","ordinal":902,"type":"response_item","payload":{"type":"function_call","name":"spawn_agent","namespace":"collaboration","call_id":"call-later","arguments":"{}"}}`,
		`{"timestamp":"2026-12-18T01:12:03.000Z","ordinal":903,"type":"token_usage_record","payload":{"thread_id":"01a286b3-cdf3-7281-a956-c66207dfd47e","turn_id":"next-turn","session_id":"01a286b3-cdf3-7281-a956-c66207dfd47e","root_turn_id":"next-turn","response_id":"resp-later","model":"gpt-6.3-astra","usage":{"input_tokens":100,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":5}}}`,
		`{"timestamp":"2026-12-18T01:12:04.000Z","ordinal":904,"type":"event_msg","payload":{"type":"task_complete","turn_id":"next-turn","root_turn_id":"next-turn"}}`,
	}
	rsRewriteLines(t, root, func(lines []string) []string { return append(lines, next...) })
	tot, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{})
	if err != nil {
		t.Fatal(err)
	}
	rsCount(t, tot, 7, 20925, 185, 7, false)
}

func TestCodexRunSpentRefusesAnUnreadableRunTurn(t *testing.T) {
	_, root := rsCodexSet(t, "waited")
	rsRewriteLines(t, root, func(lines []string) []string {
		return append(lines, `{"timestamp":"2026-12-18T01:12:00.000Z","ordinal":900,"type":"event_msg","payload":{"type":"raw_response_completed","guardian":{"parent_turn_id":"01a286b3-d126-74a3-ba16-59d570132366","model":"gpt-6.3-astra"}}}`)
	})
	_, err := rsConv(root).RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{})
	if err == nil || !strings.Contains(err.Error(), "approval review") {
		t.Fatalf("an unreadable run turn should be refused: %v", err)
	}
}

func TestCodexRunSpentRefusesAPromptNotInTheRollout(t *testing.T) {
	_, root := rsCodexSet(t, "waited")
	_, err := rsConv(root).RunSpent("A prompt nobody sent", transcript.Span{})
	if !errors.Is(err, ErrPromptNotFound) {
		t.Fatalf("missing prompt: %v", err)
	}
}

func TestCodexRunSpentRefusesAShortRemoteRead(t *testing.T) {
	_, root := rsCodexSet(t, "waited")
	full, err := os.ReadFile(root)
	if err != nil {
		t.Fatal(err)
	}
	home := filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(root))))))
	host := &shell.Fake{Name: "gog", Dir: home, Remote: true, Answer: func(line string) (string, error) {
		if strings.Contains(line, "tail -c +1") {
			return string(full[:len(full)-5]), nil
		}
		out, err := exec.Command("sh", "-c", line).Output()
		return string(out), err
	}}
	conv := Conversation{Path: root, reader: transcript.NewReader(host)}
	if _, err := conv.RunSpent("This is a test of sub-agent delegation. Do exactly this: 1) Use the spawn_agent tool to start ONE sub-agent with task_name 'relay'. Its task: 'Use spawn_agent to start one sub-agent with task_name echo whose task is to reply with the single word pong; wait for it with wait_agent; then reply with what it said.' 2) Wait for the relay agent with wait_agent until it has finished. 3) Reply with one line: what the relay agent reported. Do not run any shell commands.", transcript.Span{}); err == nil || !strings.Contains(err.Error(), "too long to read whole") {
		t.Fatalf("a short read should be refused: %v", err)
	}
}

func TestRunSpentRefusesAGeminiConversation(t *testing.T) {
	conv := Conversation{Path: "/home/me/.gemini/tmp/x/chats/session-1.jsonl", reader: transcript.NewReader(shell.Local{})}
	if _, err := conv.RunSpent("anything", transcript.Span{}); err == nil || !strings.Contains(err.Error(), "not counted") {
		t.Fatalf("Gemini should not be counted: %v", err)
	}
}
