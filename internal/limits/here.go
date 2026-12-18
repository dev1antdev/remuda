package limits

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/user"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/version"
)

// Endpoints the readers ask: Claude Code's own usage through its OAuth sign-in, and OpenCode Go's through its key.
// Tests point them at their own server; nothing else replaces them.
var (
	claudeUsageURL     = "https://api.anthropic.com/api/oauth/usage"
	opencodeGoUsageURL = "https://opencode.ai/zen/go/v1/usage"
)

// maxBody caps a provider's answer; a larger one is read no further.
const maxBody = 1 << 20

// Here is what a machine's own reading needs.
type Here struct {
	Home string           // the machine's home
	GOOS string           // runtime.GOOS in the command; tests set it
	User string           // the Keychain account: $USER, else os/user's name
	Now  func() time.Time // the clock
}

// UserAgent is the User-Agent every provider request sends.
func UserAgent() string { return "remuda/" + version.Build }

// ReadHere reads Claude Code's, Codex's and OpenCode Go's subscriptions on this machine at once.
func ReadHere(ctx context.Context, h Here) Reading {
	if h.Now == nil {
		h.Now = time.Now
	}
	if h.User == "" {
		h.User = os.Getenv("USER")
		if h.User == "" {
			if u, err := user.Current(); err == nil {
				h.User = u.Username
			}
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	now := h.Now().UTC()
	client := &http.Client{Timeout: 15 * time.Second}
	var mu sync.Mutex
	var out Reading
	var wg sync.WaitGroup
	collect := func(windows []Window, account *Account) {
		mu.Lock()
		defer mu.Unlock()
		out.Windows = append(out.Windows, windows...)
		if account != nil {
			out.Accounts = append(out.Accounts, *account)
		}
	}
	wg.Add(3)
	go func() { defer wg.Done(); collect(readClaude(ctx, client, h, now)) }()
	go func() { defer wg.Done(); collect(readCodex(ctx, h, now)) }()
	go func() { defer wg.Done(); collect(readOpencodeGo(ctx, client, h, now)) }()
	wg.Wait()
	kept := out.Windows[:0]
	for _, w := range out.Windows {
		if w.ResetsAt.After(now) {
			kept = append(kept, w)
		}
	}
	sortWindows(kept)
	out.Windows = kept
	sort.SliceStable(out.Accounts, func(i, j int) bool {
		ia, ib := order(agentOrder, out.Accounts[i].Agent), order(agentOrder, out.Accounts[j].Agent)
		if ia != ib {
			return ia < ib
		}
		return out.Accounts[i].Agent < out.Accounts[j].Agent
	})
	return out
}

// makeWindow builds a window from an agent's answer: its reset is RFC 3339, dropped when missing, unreadable or past,
// and what was used is never negative.
func makeWindow(agent, name, scope string, used float64, resets string, at time.Time) (Window, bool) {
	t, err := time.Parse(time.RFC3339, strings.TrimSpace(resets))
	if err != nil || !t.After(at) {
		return Window{}, false
	}
	if used < 0 {
		used = 0
	}
	return Window{Agent: agent, Name: name, Scope: scope, Used: used, ResetsAt: t.UTC(), At: at.UTC()}, true
}

// firstNumber is the first of the pointers that is there.
func firstNumber(a, b *float64) (float64, bool) {
	if a != nil {
		return *a, true
	}
	if b != nil {
		return *b, true
	}
	return 0, false
}

// failedAccount is an agent's account that could not be read, why in a few of our own words capped at 160 runes.
func failedAccount(agent, plan, detail string) *Account {
	return &Account{Agent: agent, Plan: plan, Error: "failed", Detail: truncateRunes(detail, 160)}
}

func truncateRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// retryAfter reads a 429's wait: seconds, or an HTTP date, default 300 s, at most an hour.
func retryAfter(h http.Header, now time.Time) int {
	const fallback, most = 300, 3600
	wait := fallback
	if s := strings.TrimSpace(h.Get("Retry-After")); s != "" {
		if n, err := strconv.Atoi(s); err == nil {
			if n < 0 {
				n = 0
			}
			wait = n
		} else if at, err := http.ParseTime(s); err == nil {
			wait = int(at.Sub(now).Seconds())
			if wait < 0 {
				wait = 0
			}
		}
	}
	if wait > most {
		wait = most
	}
	return wait
}

// cappedBuffer keeps at most 64 KiB of what is written to it, discarding the rest without failing the writer.
type cappedBuffer struct {
	bytes.Buffer
}

const cappedLimit = 64 << 10

func (c *cappedBuffer) Write(p []byte) (int, error) {
	if room := cappedLimit - c.Buffer.Len(); room > 0 {
		if len(p) > room {
			c.Buffer.Write(p[:room])
		} else {
			c.Buffer.Write(p)
		}
	}
	return len(p), nil
}

// readCapped reads at most limit bytes of the regular file at path; a link is followed, anything but a regular file
// is refused before it can block.
func readCapped(path string, limit int64) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, os.ErrInvalid
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, limit))
}

// jsonString is s as a JSON string.
func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
