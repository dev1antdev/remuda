package transcript

import (
	"bytes"
	"encoding/json"
	"time"
)

// CacheEvent is what a Claude Code record tells of the prompt cache: a request sent, and when it began, or a
// compaction, after which the next request sends a new prefix.
type CacheEvent struct {
	At        time.Time // a request's start; zero for a compaction
	Compacted bool
}

// CacheEventOf reads one raw line of a Claude Code session file for what it says of the prompt cache — an
// api-request's start, or a compaction — and false for any other record. It decides by top-level fields alone, so a
// record quoted inside a tool result is not read as one.
func CacheEventOf(line []byte) (CacheEvent, bool) {
	if !bytes.Contains(line, []byte(`"type":"api-request"`)) &&
		!bytes.Contains(line, []byte("compact_boundary")) &&
		!bytes.Contains(line, []byte(`"isCompactSummary":true`)) {
		return CacheEvent{}, false
	}
	var r struct {
		Type             string `json:"type"`
		Subtype          string `json:"subtype"`
		Timestamp        string `json:"timestamp"`
		IsCompactSummary bool   `json:"isCompactSummary"`
	}
	if json.Unmarshal(line, &r) != nil {
		return CacheEvent{}, false
	}
	switch {
	case r.Type == "api-request":
		at, err := time.Parse(time.RFC3339Nano, r.Timestamp)
		if err != nil {
			return CacheEvent{}, false
		}
		return CacheEvent{At: at}, true
	case r.Type == "system" && r.Subtype == "compact_boundary", r.IsCompactSummary:
		return CacheEvent{Compacted: true}, true
	}
	return CacheEvent{}, false
}
