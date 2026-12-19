// Package limits reads how much of each coding agent's subscription is spent — Claude Code's 5-hour and weekly
// windows from what it hands its status line, Codex's from its own rollouts — machine by machine, warns at 80 % and at
// the limit, notes an agent that hit one, and keeps the person's bookings to continue such an agent after the reset.
package limits

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
)

// Window is one of an agent's subscription windows as the agent last reported it.
type Window struct {
	Agent    string    `json:"agent"`              // claude | codex | opencode-go
	Name     string    `json:"name"`               // 5h | week | month, or the window's length in minutes for one of another size
	Scope    string    `json:"scope,omitempty"`    // the model the window is limited to ("Fable"); "" for the plan's own
	Used     float64   `json:"used"`               // percent of the window spent, 0..100, above when exceeded
	ResetsAt time.Time `json:"resets_at"`          // when the window starts afresh
	At       time.Time `json:"at"`                 // when the agent reported it
	Forecast *Outlook  `json:"forecast,omitempty"` // when it runs out at the pace of its recent readings (forecast.go), set by Service.Of
}

// Reading is what one machine says of the limits: the windows and each agent's account, and — for the legacy reading
// of an older remuda — whether Claude Code's status line is wrapped to report them.
type Reading struct {
	Windows  []Window  `json:"windows,omitempty"`
	Accounts []Account `json:"accounts,omitempty"` // each agent read on the machine
	Wrapped  bool      `json:"wrapped,omitempty"`  // legacy reading only: `remuda statusline` sits in front of Claude Code's status line there
}

// Account is one agent's subscription on the machine besides its windows.
type Account struct {
	Agent      string    `json:"agent"`
	Plan       string    `json:"plan,omitempty"`        // team, enterprise, plus, go …
	Spend      *Spend    `json:"spend,omitempty"`       // a monthly spend limit (Claude's extra usage)
	Error      string    `json:"error,omitempty"`       // a code: expired | locked | signed_out | refused | no_subscription | rate_limited | failed
	Detail     string    `json:"detail,omitempty"`      // our own few words for Error=failed
	At         time.Time `json:"at,omitzero"`           // the last read that succeeded
	RetryAfter int       `json:"retry_after,omitempty"` // seconds; set by remuda limits on 429, dropped by Service
}

// Spend is a monthly spend limit: what is used of it, in the currency's own units.
type Spend struct {
	Used     float64 `json:"used"`
	Limit    float64 `json:"limit"`
	Percent  float64 `json:"percent"`
	Currency string  `json:"currency"`
}

// SnapshotFile is where `remuda statusline` keeps the last rate limits Claude Code handed it, in the machine's state dir.
const SnapshotFile = "claude-limits.json"

// Snapshot is that file: when it was written and Claude Code's own rate_limits object, kept as it came.
type Snapshot struct {
	At         time.Time       `json:"at"`
	RateLimits json.RawMessage `json:"rate_limits"`
}

// Script reads a machine's limits in one shell: the newest rate_limits line of Codex's recent rollouts, in its home's
// folder and the ones a Codex named for itself, the snapshot the status line wrapper keeps in remuda's state dir
// there, and whether the wrapper is in Claude Code's settings.
func Script(named []string) string {
	roots := `set --
[ -d "$HOME/.codex/sessions" ] && set -- "$HOME/.codex/sessions"`
	for _, dir := range named {
		quoted := script.Quote(dir)
		roots += "\n[ -d " + quoted + ` ] && set -- "$@" ` + quoted
	}
	return roots + `
if [ $# -gt 0 ]; then
  find "$@" -name 'rollout-*.jsonl' -type f -mtime -8 -exec ls -t {} + 2>/dev/null | head -n 5 | while IFS= read -r f; do
    line=$(tail -c 1048576 "$f" 2>/dev/null | grep '"rate_limits"' | tail -n 1)
    if [ -n "$line" ]; then printf '%s\n' "$line"; break; fi
  done
fi
printf '\036\n'
` + script.StateDir("s") + `
cat "$s/` + SnapshotFile + `" 2>/dev/null
printf '\n\036\n'
grep -q 'remuda[^"]*statusline' "$HOME/.claude/settings.json" 2>/dev/null && echo wrapped
exit 0`
}

// Parse reads Script's answer; windows already reset by now are left out, since what they say no longer holds.
func Parse(out string, now time.Time) Reading {
	sections := script.Sections(out)
	var r Reading
	if len(sections) > 0 {
		r.Windows = append(r.Windows, CodexWindows([]byte(strings.TrimSpace(sections[0])))...)
	}
	if len(sections) > 1 {
		r.Windows = append(r.Windows, ClaudeWindows([]byte(strings.TrimSpace(sections[1])))...)
	}
	if len(sections) > 2 {
		r.Wrapped = strings.TrimSpace(sections[2]) == "wrapped"
	}
	kept := r.Windows[:0]
	for _, w := range r.Windows {
		if w.ResetsAt.After(now) {
			kept = append(kept, w)
		}
	}
	r.Windows = kept
	sortWindows(r.Windows)
	return r
}

// agentOrder and nameOrder are the orders windows keep: Claude's before Codex's before OpenCode Go's; 5 h, week, month.
var (
	agentOrder = []string{"claude", "codex", "opencode-go"}
	nameOrder  = []string{"5h", "week", "month"}
)

// order is how early v stands in list, the list's length for one it lacks
func order(list []string, v string) int {
	for i, have := range list {
		if have == v {
			return i
		}
	}
	return len(list)
}

// less orders two windows: by agent, name, then the plan's own before a scoped one and scope by name.
func less(a, b Window) bool {
	if a.Agent != b.Agent {
		if ia, ib := order(agentOrder, a.Agent), order(agentOrder, b.Agent); ia != ib {
			return ia < ib
		}
		return a.Agent < b.Agent
	}
	if a.Name != b.Name {
		if ia, ib := order(nameOrder, a.Name), order(nameOrder, b.Name); ia != ib {
			return ia < ib
		}
		return a.Name < b.Name
	}
	if (a.Scope == "") != (b.Scope == "") {
		return a.Scope == ""
	}
	return a.Scope < b.Scope
}

// sortWindows puts windows in less order.
func sortWindows(windows []Window) {
	sort.SliceStable(windows, func(i, j int) bool { return less(windows[i], windows[j]) })
}

// CodexWindows are the windows of a Codex rollout record carrying rate_limits: its primary and its secondary.
func CodexWindows(line []byte) []Window {
	if len(line) == 0 {
		return nil
	}
	var rec struct {
		Timestamp string `json:"timestamp"`
		Payload   struct {
			RateLimits *struct {
				Primary   *codexWindow `json:"primary"`
				Secondary *codexWindow `json:"secondary"`
			} `json:"rate_limits"`
		} `json:"payload"`
	}
	if json.Unmarshal(line, &rec) != nil || rec.Payload.RateLimits == nil {
		return nil
	}
	at, _ := time.Parse(time.RFC3339Nano, rec.Timestamp)
	var out []Window
	for _, w := range []*codexWindow{rec.Payload.RateLimits.Primary, rec.Payload.RateLimits.Secondary} {
		if w == nil || w.ResetsAt <= 0 {
			continue
		}
		out = append(out, Window{Agent: "codex", Name: windowName(w.WindowMinutes), Used: w.UsedPercent, ResetsAt: time.Unix(w.ResetsAt, 0).UTC(), At: at})
	}
	return out
}

type codexWindow struct {
	UsedPercent   float64 `json:"used_percent"`
	WindowMinutes int     `json:"window_minutes"`
	ResetsAt      int64   `json:"resets_at"`
}

func windowName(minutes int) string {
	switch minutes {
	case 300:
		return "5h"
	case 10080:
		return "week"
	}
	return fmt.Sprintf("%dm", minutes)
}

// ClaudeWindows are the 5-hour and weekly windows of the status line wrapper's snapshot.
func ClaudeWindows(data []byte) []Window {
	if len(data) == 0 {
		return nil
	}
	var snap Snapshot
	if json.Unmarshal(data, &snap) != nil || len(snap.RateLimits) == 0 {
		return nil
	}
	var limits map[string]*struct {
		UsedPercentage *float64 `json:"used_percentage"`
		ResetsAt       int64    `json:"resets_at"`
	}
	if json.Unmarshal(snap.RateLimits, &limits) != nil {
		return nil
	}
	var out []Window
	for _, name := range []struct{ key, name string }{{"five_hour", "5h"}, {"seven_day", "week"}} {
		w := limits[name.key]
		if w == nil || w.UsedPercentage == nil || w.ResetsAt <= 0 {
			continue
		}
		out = append(out, Window{Agent: "claude", Name: name.name, Used: *w.UsedPercentage, ResetsAt: time.Unix(w.ResetsAt, 0).UTC(), At: snap.At})
	}
	return out
}
