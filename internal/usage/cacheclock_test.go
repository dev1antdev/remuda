package usage

import (
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/transcript"
)

// apiRequest is the api-request record Claude Code writes before a main-conversation request; it asks for a 1-hour
// lifetime, which the clock ignores (only what the response wrote says how long an entry lives).
func apiRequest(ts string) string {
	return `{"type":"api-request","sessionId":"7a1d0e2a-0000-4000-8000-000000000002","id":"f29c895a-d87b-4d5b-ae79-0d6e26cbb901","timestamp":"` + ts + `","version":"2.1.347","querySource":"repl_main_thread","params":{"model":"claude-opus-5-5"},"cacheControl":[{"path":["messages",0],"value":{"type":"ephemeral","ttl":"1h"}}]}` + "\n"
}

// cacheRec is a Claude Code response that read the prompt cache and wrote to it, the write split between its two tiers.
func cacheRec(id, ts string, read, write5m, write1h int64, sidechain bool) string {
	sc := ""
	if sidechain {
		sc = `"isSidechain":true,`
	}
	return `{"type":"assistant",` + sc + `"timestamp":"` + ts + `","cwd":"/p/a","message":{"id":"` + id + `","model":"claude-opus-5-5","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":` + itoa(read) + `,"cache_creation_input_tokens":` + itoa(write5m+write1h) + `,"cache_creation":{"ephemeral_5m_input_tokens":` + itoa(write5m) + `,"ephemeral_1h_input_tokens":` + itoa(write1h) + `}}}}` + "\n"
}

// compactBoundary is the record current Claude Code writes when it compacts a session in place.
func compactBoundary(ts string) string {
	return `{"type":"system","subtype":"compact_boundary","timestamp":"` + ts + `","compactMetadata":{"trigger":"auto"}}` + "\n"
}

// compactSummary is the summary record a compacted conversation opens with.
func compactSummary(ts string) string {
	return `{"parentUuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","isCompactSummary":true,"type":"user","uuid":"u2","timestamp":"` + ts + `","message":{"role":"user","content":"This session is being continued from a previous conversation."}}` + "\n"
}

func clockTime(ts string) time.Time {
	t, err := time.Parse(time.RFC3339Nano, ts)
	if err != nil {
		panic(err)
	}
	return t
}

// feedAll feeds lines in order through a cacheClock the way Tracker.read does for a Claude Code file.
func feedAll(c *cacheClock, lines ...string) {
	scanner := transcript.NewUsageScanner(liveFile)
	for _, line := range lines {
		r, ok := scanner.Scan([]byte(line))
		c.feed([]byte(line), r, ok, false)
	}
}

func TestTheCacheClockTakesTheRequestsStartAndTheEntrysTier(t *testing.T) {
	var c cacheClock
	feedAll(&c, apiRequest("2026-10-06T10:00:00.000Z"), cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false))
	if !c.at.Equal(clockTime("2026-10-06T10:00:00.000Z")) || c.ttl != time.Hour {
		t.Fatalf("clock %+v", c)
	}
}

func TestTheCacheClockTakesFiveMinutesWhenAnyWriteIsInThatTier(t *testing.T) {
	for _, write := range []struct{ five, hour int64 }{{100, 0}, {100, 500}} {
		var c cacheClock
		feedAll(&c, apiRequest("2026-10-06T10:00:00Z"), cacheRec("m1", "2026-10-06T10:00:40Z", 500, write.five, write.hour, false))
		if c.ttl != 5*time.Minute {
			t.Fatalf("write %+v: ttl %v", write, c.ttl)
		}
	}
}

// Regression: a request asking for 1 h that only reads a cache entry restarts that entry's own lifetime, which the
// transcript does not tell, so it gives no estimate.
func TestAReadOnlyHitGivesNoEstimateWhateverTheRequestAsked(t *testing.T) {
	var c cacheClock
	feedAll(&c, apiRequest("2026-10-06T10:00:00Z"), cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 0, false))
	if c.ttl != 0 {
		t.Fatalf("clock %+v, want no lifetime for a read-only hit", c)
	}
}

func TestAResponseUsingNoCacheGivesNoLifetime(t *testing.T) {
	var c cacheClock
	feedAll(&c, apiRequest("2026-10-06T10:00:00Z"), cacheRec("m1", "2026-10-06T10:00:40Z", 0, 0, 0, false))
	if c.ttl != 0 {
		t.Fatalf("clock %+v", c)
	}
}

func TestAResponseWithoutARequestHasNoAnchor(t *testing.T) {
	var c cacheClock
	feedAll(&c, cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false))
	if !c.at.IsZero() {
		t.Fatalf("clock %+v, want no anchor", c)
	}
}

func TestALaterRequestWithNoResponseKeepsTheAnsweredAnchor(t *testing.T) {
	var c cacheClock
	feedAll(&c,
		apiRequest("2026-10-06T10:00:00Z"),
		cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false),
		apiRequest("2026-10-06T10:05:00Z"),
	)
	if !c.at.Equal(clockTime("2026-10-06T10:00:00Z")) || c.ttl != time.Hour {
		t.Fatalf("clock %+v", c)
	}
}

func TestASidechainResponseAfterTheMainOneIsIgnored(t *testing.T) {
	var c cacheClock
	feedAll(&c,
		apiRequest("2026-10-06T10:00:00Z"),
		cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false),
		apiRequest("2026-10-06T10:01:00Z"),
		cacheRec("s1", "2026-10-06T10:01:30Z", 500, 200, 0, true),
	)
	if !c.at.Equal(clockTime("2026-10-06T10:00:00Z")) || c.ttl != time.Hour {
		t.Fatalf("clock %+v", c)
	}
}

func TestACompactionLeavesTheCacheColdUntilANewRequestAndResponse(t *testing.T) {
	for name, marker := range map[string]string{
		"compact_boundary": compactBoundary("2026-10-06T10:02:00Z"),
		"summary":          compactSummary("2026-10-06T10:02:00Z"),
	} {
		t.Run(name, func(t *testing.T) {
			var c cacheClock
			feedAll(&c,
				apiRequest("2026-10-06T10:00:00Z"),
				cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false),
				marker,
			)
			if !c.at.IsZero() || c.ttl != 0 || !c.pending.IsZero() {
				t.Fatalf("after compaction: %+v", c)
			}
			feedAll(&c, apiRequest("2026-10-06T10:03:00Z"), cacheRec("m2", "2026-10-06T10:03:40Z", 9000, 0, 600, false))
			if !c.at.Equal(clockTime("2026-10-06T10:03:00Z")) || c.ttl != time.Hour {
				t.Fatalf("new request: %+v", c)
			}
		})
	}
}

func TestACopiedResponseClearsThePendingRequest(t *testing.T) {
	var c cacheClock
	scanner := transcript.NewUsageScanner(liveFile)
	feedAll(&c, apiRequest("2026-10-06T10:00:00Z"))
	line := cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false)
	r, ok := scanner.Scan([]byte(line))
	c.feed([]byte(line), r, ok, true)
	if !c.pending.IsZero() || !c.at.IsZero() || c.response != "" {
		t.Fatalf("after a copied response: %+v", c)
	}
}

func TestALaterRecordOfTheSameResponseDoesNotMoveTheAnchor(t *testing.T) {
	var c cacheClock
	feedAll(&c,
		apiRequest("2026-10-06T10:00:00Z"),
		cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false),
		cacheRec("m1", "2026-10-06T10:00:59Z", 9000, 0, 500, false),
	)
	if !c.at.Equal(clockTime("2026-10-06T10:00:00Z")) || c.ttl != time.Hour {
		t.Fatalf("clock %+v", c)
	}
}
