package limits

import (
	"context"
	"strings"
	"testing"
	"time"
)

const codexRateLimitsOK = `{"jsonrpc":"2.0","id":2,"result":{"rateLimits":{"primary":{"usedPercent":3,"windowDurationMins":300,"resetsAt":1897604381},"secondary":{"usedPercent":14,"windowDurationMins":10080,"resetsAt":1898143114},"planType":"plus"}}}`

// readCodexAt reads Codex with the stand-ins on PATH.
func readCodexAt(t *testing.T) ([]Window, *Account) {
	t.Helper()
	return readCodex(context.Background(), Here{Home: t.TempDir(), GOOS: "linux", User: "me"}, testNow)
}

// TestAC004: Codex through its app-server gives its 5-hour and weekly windows and its plan; a sign-in refusal is
// `signed_out`, a null rateLimits `no_subscription`, and no codex on PATH no account.
func TestAC004Codex(t *testing.T) {
	t.Run("its windows and plan", func(t *testing.T) {
		useCodexStandin(t, codexRateLimitsOK)
		windows, acct := readCodexAt(t)
		if len(windows) != 2 {
			t.Fatalf("windows: %+v", windows)
		}
		if w := windows[0]; w.Agent != "codex" || w.Name != "5h" || w.Used != 3 || !w.ResetsAt.Equal(time.Unix(1897604381, 0).UTC()) || !w.At.Equal(testNow) {
			t.Fatalf("5h: %+v", w)
		}
		if w := windows[1]; w.Agent != "codex" || w.Name != "week" || w.Used != 14 || !w.ResetsAt.Equal(time.Unix(1898143114, 0).UTC()) {
			t.Fatalf("week: %+v", w)
		}
		if acct == nil || acct.Agent != "codex" || acct.Plan != "plus" || acct.Error != "" || !acct.At.Equal(testNow) {
			t.Fatalf("account: %+v", acct)
		}
	})

	t.Run("not signed in", func(t *testing.T) {
		useCodexStandin(t, `{"jsonrpc":"2.0","id":2,"error":{"code":-32600,"message":"Not logged in. Run codex login."}}`)
		_, acct := readCodexAt(t)
		if acct == nil || acct.Error != "signed_out" {
			t.Fatalf("account: %+v", acct)
		}
	})

	t.Run("no plan", func(t *testing.T) {
		useCodexStandin(t, `{"jsonrpc":"2.0","id":2,"result":{"rateLimits":null}}`)
		_, acct := readCodexAt(t)
		if acct == nil || acct.Error != "no_subscription" {
			t.Fatalf("account: %+v", acct)
		}
	})

	t.Run("another refusal", func(t *testing.T) {
		useCodexStandin(t, `{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"boom"}}`)
		_, acct := readCodexAt(t)
		if acct == nil || acct.Error != "failed" || acct.Detail != "boom" {
			t.Fatalf("account: %+v", acct)
		}
	})

	t.Run("a refusal's words are capped", func(t *testing.T) {
		long := strings.Repeat("x", 200)
		useCodexStandin(t, `{"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"`+long+`"}}`)
		_, acct := readCodexAt(t)
		if acct == nil || acct.Error != "failed" || len([]rune(acct.Detail)) != 160 {
			t.Fatalf("account: %+v (detail %d runes)", acct, len([]rune(acct.Detail)))
		}
	})

	t.Run("no codex on PATH", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		windows, acct := readCodexAt(t)
		if len(windows) != 0 || acct != nil {
			t.Fatalf("windows %+v, account %+v", windows, acct)
		}
	})
}
