package transcript

import (
	"testing"
	"time"
)

// apiRequestLine is an api-request record as Claude Code 2.1.347 writes one: the shape read is its own type and
// timestamp (its cacheControl asks for a lifetime, which is intent and not read).
func apiRequestLine(ts string) string {
	return `{"type":"api-request","sessionId":"7a1d0e2a-0000-4000-8000-000000000002","id":"f29c895a-d87b-4d5b-ae79-0d6e26cbb901","timestamp":"` + ts + `","version":"2.1.347","querySource":"repl_main_thread","params":{"model":"claude-opus-5-5"},"cacheControl":[{"path":["messages",0],"value":{"type":"ephemeral","ttl":"1h"}}]}`
}

func TestACacheEventReadsAnAPIRecordsStart(t *testing.T) {
	ev, ok := CacheEventOf([]byte(apiRequestLine("2026-12-16T00:41:49.648Z")))
	if !ok || ev.Compacted || !ev.At.Equal(time.Date(2026, 12, 16, 0, 41, 49, 648_000_000, time.UTC)) {
		t.Fatalf("event %+v %v", ev, ok)
	}
}

func TestAnAPIRecordWithoutATimestampIsNone(t *testing.T) {
	line := `{"type":"api-request","sessionId":"s","version":"2.1.347","cacheControl":[]}`
	if ev, ok := CacheEventOf([]byte(line)); ok {
		t.Fatalf("event %+v", ev)
	}
}

func TestTheAPIRecordsCompanionsAreNotRequests(t *testing.T) {
	for _, line := range []string{
		`{"type":"api-request-blob","sessionId":"s","hash":"h","message":{"role":"user","content":[{"type":"text","text":"hi"}]}}`,
		`{"type":"api-request-route","provider":"anthropic","credential":"login","sessionId":"s"}`,
		`{"type":"api-request-shape","sessionId":"s","shapeHash":"h","timestamp":"2026-12-16T00:29:28.682Z","version":"2.1.347","shape":{}}`,
	} {
		if ev, ok := CacheEventOf([]byte(line)); ok {
			t.Fatalf("%s → %+v", line[:30], ev)
		}
	}
}

func TestARecordQuotedInAToolResultIsNotACacheEvent(t *testing.T) {
	line := `{"type":"user","uuid":"u1","timestamp":"2026-11-13T10:00:07.000Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"{\"type\":\"api-request\",\"timestamp\":\"2026-12-16T00:41:49.648Z\"} and a system compact_boundary record"}]}}`
	if ev, ok := CacheEventOf([]byte(line)); ok {
		t.Fatalf("event %+v", ev)
	}
}

func TestACompactionIsAnEvent(t *testing.T) {
	boundary := `{"type":"system","subtype":"compact_boundary","timestamp":"2026-11-18T14:54:55.177Z","compactMetadata":{"trigger":"auto"}}`
	if ev, ok := CacheEventOf([]byte(boundary)); !ok || !ev.Compacted {
		t.Fatalf("compact_boundary → %+v %v", ev, ok)
	}
	summary := `{"parentUuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","isCompactSummary":true,"type":"user","uuid":"u2","timestamp":"2026-10-06T21:17:49Z","message":{"role":"user","content":"This session is being continued from a previous conversation."}}`
	if ev, ok := CacheEventOf([]byte(summary)); !ok || !ev.Compacted {
		t.Fatalf("isCompactSummary → %+v %v", ev, ok)
	}
}

func TestAnAssistantRecordIsNoCacheEvent(t *testing.T) {
	line := `{"type":"assistant","timestamp":"2026-12-16T00:41:50.000Z","message":{"id":"msg_1","model":"claude-opus-5-5","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":1000,"cache_creation_input_tokens":0}}}`
	if ev, ok := CacheEventOf([]byte(line)); ok {
		t.Fatalf("event %+v", ev)
	}
}
