package transcript

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	codexRootID   = "01a286b3-cdf3-7281-a956-c66207dfd47e"
	codexRootTurn = "01a286b3-d126-74a3-ba16-59d570132366"
	codexRelayID  = "01a286b3-dffa-7fa0-b843-0947bd358671"
	codexRelayRun = "01a286b3-e007-7be3-a5ae-9cdd4454b5e7"
	codexEchoID   = "01a286b3-ecdb-7901-97c5-da121a49be83"
	codexEchoRun  = "01a286b3-ecea-7fe0-a950-aadb7c762d00"
)

func codexFixture(t *testing.T, set, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", "codex-delegation", set, name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestParseCodexThreadReadsTheWaitedTree(t *testing.T) {
	rootData := codexFixture(t, "waited", "rollout-2026-12-18T02-11-00-01a286b3-cdf3-7281-a956-c66207dfd47e.jsonl")
	root := ParseCodexThread(rootData)
	if root.ID != codexRootID || root.Session != codexRootID || root.Reverted {
		t.Fatalf("root identity: %+v", root)
	}
	if len(root.Turns) != 1 || root.Turns[0].ID != codexRootTurn || root.Turns[0].Root != codexRootTurn || !root.Turns[0].Ended {
		t.Fatalf("root turns: %+v", root.Turns)
	}
	if len(root.Turns[0].Prompts) != 1 || !strings.HasPrefix(root.Turns[0].Prompts[0], "This is a test of sub-agent delegation.") {
		t.Fatalf("root prompt: %q", root.Turns[0].Prompts)
	}
	if len(root.Turns[0].Usage) != 3 || root.Turns[0].Usage[0].MessageID == "" || root.Turns[0].Usage[0].Model != "gpt-6.3-astra" {
		t.Fatalf("root usage: %+v", root.Turns[0].Usage)
	}
	if len(root.Spawns) != 1 || root.Spawns[0] != (CodexSpawn{Turn: codexRootTurn, Thread: codexRelayID}) {
		t.Fatalf("root spawns: %+v", root.Spawns)
	}
	if !root.Reported[codexRelayID] || len(root.Unread) != 0 {
		t.Fatalf("root reports/unread: %v %v", root.Reported, root.Unread)
	}

	relayData := codexFixture(t, "waited", "rollout-2026-12-18T02-11-04-01a286b3-dffa-7fa0-b843-0947bd358671.jsonl")
	relay := ParseCodexThread(relayData)
	if relay.ID != codexRelayID || relay.Session != codexRootID {
		t.Fatalf("relay identity: %+v", relay)
	}
	if len(relay.Turns) != 1 || relay.Turns[0].ID != codexRelayRun || relay.Turns[0].Root != codexRootTurn || !relay.Turns[0].Ended || len(relay.Turns[0].Prompts) != 0 {
		t.Fatalf("relay turns: %+v", relay.Turns)
	}
	if len(relay.Turns[0].Usage) != 3 {
		t.Fatalf("relay usage: %d records", len(relay.Turns[0].Usage))
	}
	if len(relay.Spawns) != 1 || relay.Spawns[0] != (CodexSpawn{Turn: codexRelayRun, Thread: codexEchoID}) || !relay.Reported[codexEchoID] {
		t.Fatalf("relay spawns/reported: %+v %v", relay.Spawns, relay.Reported)
	}
	if len(relay.Unread) != 0 {
		t.Fatalf("a copied parent spawn call must not make the relay unreadable: %v", relay.Unread)
	}

	echoData := codexFixture(t, "waited", "rollout-2026-12-18T02-11-08-01a286b3-ecdb-7901-97c5-da121a49be83.jsonl")
	echo := ParseCodexThread(echoData)
	if echo.ID != codexEchoID || echo.Session != codexRootID {
		t.Fatalf("echo identity: %+v", echo)
	}
	if len(echo.Turns) != 1 || echo.Turns[0].ID != codexEchoRun || echo.Turns[0].Root != codexRootTurn || !echo.Turns[0].Ended || len(echo.Turns[0].Usage) != 1 {
		t.Fatalf("echo turns: %+v", echo.Turns)
	}
	if len(echo.Spawns) != 0 || len(echo.Unread) != 0 {
		t.Fatalf("echo spawns/unread: %+v %v", echo.Spawns, echo.Unread)
	}
}

func TestParseCodexThreadReadsAnUnreportedSpawn(t *testing.T) {
	root := ParseCodexThread(codexFixture(t, "unreported", "rollout-2026-12-18T02-12-02-01a286b4-c1e5-7ca2-865d-ae7a6d7e6b7c.jsonl"))
	if len(root.Spawns) != 1 || root.Spawns[0].Thread != "01a286b4-e6d5-71b1-b1ee-71e29f92e906" || len(root.Reported) != 0 {
		t.Fatalf("unreported root: spawns %+v reported %v", root.Spawns, root.Reported)
	}
	sleeper := ParseCodexThread(codexFixture(t, "unreported", "rollout-2026-12-18T02-12-12-01a286b4-e6d5-71b1-b1ee-71e29f92e906.jsonl"))
	if len(sleeper.Turns) != 1 || !sleeper.Turns[0].Ended || sleeper.Turns[0].Root != "01a286b4-c4b1-7623-81ab-b43af41e27f5" {
		t.Fatalf("sleeper turn: %+v", sleeper.Turns)
	}
}

func TestCodexThreadRunSlicesThePromptThroughTheTurnsWithoutAPrompt(t *testing.T) {
	th := CodexThread{Turns: []CodexTurn{
		{ID: "b", Prompts: []string{"Look around"}},
		{ID: "a", Prompts: []string{"  Look   around  "}},
		{ID: "child-report", Prompts: nil},
		{ID: "next", Prompts: []string{"Something else"}},
		{ID: "later", Prompts: []string{"Look around"}},
	}}
	run, ok := th.Run("Look around")
	if !ok || len(run) != 1 || run[0].ID != "later" {
		t.Fatalf("last anchor wins: %+v %v", run, ok)
	}
	th.Turns = []CodexTurn{
		{ID: "a", Prompts: []string{"Look around"}},
		{ID: "child-report", Prompts: nil},
		{ID: "next", Prompts: []string{"Something else"}},
	}
	run, ok = th.Run("  Look   around ")
	if !ok || len(run) != 2 || run[0].ID != "a" || run[1].ID != "child-report" {
		t.Fatalf("a report-only turn goes on with the run: %+v %v", run, ok)
	}
	if _, ok := th.Run("missing"); ok {
		t.Fatal("an absent prompt should not match")
	}
	if _, ok := th.Run("   "); ok {
		t.Fatal("an empty prompt should not match")
	}
}

func crLine(ordinal int, kind, payload string) string {
	return fmt.Sprintf(`{"timestamp":"2026-12-18T01:00:%02d.000Z","ordinal":%d,"type":%q,"payload":%s}`, ordinal, ordinal, kind, payload)
}

func crToken(ordinal int, thread, turn, root, response string) string {
	return crLine(ordinal, "token_usage_record", fmt.Sprintf(
		`{"thread_id":%q,"turn_id":%q,"session_id":"root","root_turn_id":%q,"response_id":%q,"model":"gpt-6.3-astra","usage":{"input_tokens":10,"cached_input_tokens":4,"cache_write_input_tokens":0,"output_tokens":2}}`,
		thread, turn, root, response))
}

func crBase(ordinal int) []string {
	return []string{
		`{"timestamp":"2026-12-18T01:00:00.000Z","ordinal":0,"type":"session_meta","payload":{"session_id":"root","id":"root"}}`,
		crLine(ordinal, "event_msg", `{"type":"task_started","turn_id":"t1","root_turn_id":"t1"}`),
		crLine(ordinal+1, "response_item", `{"type":"message","role":"user","content":[{"type":"input_text","text":"Look around"}]}`),
	}
}

func TestParseCodexThreadRefusesDelegationInFormsItDoesNotRead(t *testing.T) {
	cases := []struct {
		name string
		line string
	}{
		{"a spawn call without its started activity", strings.Join(crBase(1), "\n") + "\n" +
			crLine(4, "response_item", `{"type":"function_call","name":"spawn_agent","namespace":"collaboration","call_id":"call_1","arguments":"{}"}`)},
		{"a v1 collab spawn tool call", strings.Join(crBase(1), "\n") + "\n" +
			crLine(4, "event_msg", `{"type":"item_completed","turn_id":"t1","item":{"type":"CollabAgentToolCall","tool":"spawn_agent","id":"call_1"}}`)},
		{"a legacy sub_agent_activity event", strings.Join(crBase(1), "\n") + "\n" +
			crLine(4, "event_msg", `{"type":"sub_agent_activity","agent_thread_id":"child"}`)},
		{"guardian usage", strings.Join(crBase(1), "\n") + "\n" +
			crLine(4, "event_msg", `{"type":"raw_response_completed","guardian":{"parent_turn_id":"t1","model":"gpt-5"}}`)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			th := ParseCodexThread([]byte(tc.line + "\n"))
			if th.Unread["t1"] == "" {
				t.Fatalf("unread = %v", th.Unread)
			}
		})
	}
}

func TestParseCodexThreadUnreadTokenRecordsAndAnotherThread(t *testing.T) {
	lines := append(crBase(1), crLine(4, "token_usage_record", `{"thread_id":"root","turn_id":"t1","session_id":"root","root_turn_id":"","response_id":"r0","usage":{"input_tokens":10,"output_tokens":2}}`))
	th := ParseCodexThread([]byte(strings.Join(lines, "\n") + "\n"))
	if th.Unread["t1"] == "" || len(th.Turns[0].Usage) != 0 {
		t.Fatalf("a response without its root turn: unread %v usage %+v", th.Unread, th.Turns[0].Usage)
	}
	lines = append(crBase(1), crToken(4, "other", "t1", "t1", "r1"))
	th = ParseCodexThread([]byte(strings.Join(lines, "\n") + "\n"))
	if len(th.Turns[0].Usage) != 0 {
		t.Fatalf("another thread's record was counted: %+v", th.Turns[0].Usage)
	}
	lines = append(crBase(1), crToken(4, "root", "t1", "t1", "r1"))
	th = ParseCodexThread([]byte(strings.Join(lines, "\n") + "\n"))
	if len(th.Turns[0].Usage) != 1 || th.Turns[0].Usage[0].Input != 6 || th.Turns[0].Usage[0].CacheRead != 4 || th.Turns[0].Usage[0].Output != 2 {
		t.Fatalf("an own response: %+v", th.Turns[0].Usage)
	}
}

func TestParseCodexThreadNotesARevertedThread(t *testing.T) {
	data := `{"timestamp":"2026-12-18T01:00:00.000Z","ordinal":0,"type":"session_meta","payload":{"session_id":"root","id":"root","history_base":{"path":"/home/me/scout/rollout-old.jsonl","end_ordinal_exclusive":5}}}` + "\n"
	th := ParseCodexThread([]byte(data))
	if !th.Reverted || th.ID != "root" || th.Session != "root" {
		t.Fatalf("reverted: %+v", th)
	}
}
