package usage

import (
	"time"

	"github.com/dev1antdev/remuda/internal/transcript"
)

// cacheLifetime is how long the cache entry a response wrote lives: five minutes when any of its write is in that
// tier (the last breakpoint is then the five-minute one), an hour when all of it is; 0 for a response that wrote none.
func cacheLifetime(r transcript.UsageRecord) time.Duration {
	if r.CacheWrite5m > 0 {
		return 5 * time.Minute
	}
	if r.CacheWrite1h > 0 {
		return time.Hour
	}
	return 0
}

// cacheClock follows a Claude Code file's prompt cache a line at a time: when the request behind the latest response
// of the main conversation began and how long the entry it wrote lives, which a compaction leaves cold.
type cacheClock struct {
	pending  time.Time     // the latest request sent and not yet answered; zero when none
	response string        // the latest main-conversation response's message id
	at       time.Time     // when the request behind it began; zero when unknown or cold
	ttl      time.Duration // the lifetime of the entry it wrote; 0 when it wrote none
}

// feed takes one line in file order: the usage record the file's scanner read from it, if any, and whether that
// response is a copy another file of the lineage counts.
func (c *cacheClock) feed(line []byte, rec transcript.UsageRecord, isUsage, copied bool) {
	if isUsage {
		if copied {
			c.pending = time.Time{}
			return
		}
		if rec.Sidechain {
			return
		}
		if rec.MessageID != "" && rec.MessageID == c.response {
			if ttl := cacheLifetime(rec); ttl > 0 {
				c.ttl = ttl
			}
			return
		}
		c.response = rec.MessageID
		c.at = c.pending
		c.ttl = cacheLifetime(rec)
		c.pending = time.Time{}
		return
	}
	if ev, ok := transcript.CacheEventOf(line); ok {
		if ev.Compacted {
			*c = cacheClock{}
		} else {
			c.pending = ev.At
		}
	}
}
