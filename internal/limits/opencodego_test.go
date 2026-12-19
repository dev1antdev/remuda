package limits

import (
	"context"
	"net/http"
	"testing"
	"time"
)

const opencodeGoUsageOK = `{"usage":{"rolling":{"status":"ok","percent":0,"resetsAt":"2026-12-18T14:48:34.783Z"},"weekly":{"status":"ok","percent":17,"resetsAt":"2026-12-21T00:00:00.000Z"},"monthly":{"status":"ok","percent":58,"resetsAt":"2026-12-20T18:29:32.000Z"}}}`

// readOpencodeAt runs readOpencodeGo with the key in home's opencode database, against p's server.
func readOpencodeAt(t *testing.T, home string, p *fakeProvider) ([]Window, *Account) {
	t.Helper()
	useOpencodeProvider(t, p)
	return readOpencodeGo(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "linux", User: "me"}, testNow)
}

// TestAC005: an active opencode-go key gives the 5-hour, weekly and monthly windows and the plan; 403 or an
// EntitlementError is no_subscription; HTML or 401 is refused; no key is no account.
func TestAC005OpencodeGo(t *testing.T) {
	t.Run("its windows and plan", func(t *testing.T) {
		home := t.TempDir()
		writeOpencodeKey(t, home, "key-ok")
		p := newProvider(t, 200, "application/json", opencodeGoUsageOK)
		windows, acct := readOpencodeAt(t, home, p)
		if len(windows) != 3 {
			t.Fatalf("windows: %+v", windows)
		}
		want := []struct {
			name  string
			used  float64
			reset time.Time
		}{
			{"5h", 0, time.Date(2026, 12, 18, 14, 48, 34, 783000000, time.UTC)},
			{"week", 17, time.Date(2026, 12, 21, 0, 0, 0, 0, time.UTC)},
			{"month", 58, time.Date(2026, 12, 20, 18, 29, 32, 0, time.UTC)},
		}
		for i, w := range want {
			got := windows[i]
			if got.Agent != "opencode-go" || got.Name != w.name || got.Used != w.used || !got.ResetsAt.Equal(w.reset) || !got.At.Equal(testNow) {
				t.Fatalf("window %d: %+v, want %+v", i, got, w)
			}
		}
		if acct == nil || acct.Agent != "opencode-go" || acct.Plan != "go" || acct.Error != "" || !acct.At.Equal(testNow) {
			t.Fatalf("account: %+v", acct)
		}
	})

	cases := []struct {
		name        string
		status      int
		contentType string
		body        string
		errorCode   string
		detail      string
		retryAfter  int
	}{
		{"403", 403, "application/json", `{}`, "no_subscription", "", 0},
		{"403 with an EntitlementError", 403, "application/json", `{"error":{"type":"EntitlementError"}}`, "no_subscription", "", 0},
		{"200 with an EntitlementError", 200, "application/json", `{"error":{"type":"EntitlementError"}}`, "no_subscription", "", 0},
		{"HTML", 200, "text/html", `<html></html>`, "refused", "", 0},
		{"401", 401, "application/json", `{}`, "refused", "", 0},
		{"429", 429, "application/json", `{}`, "rate_limited", "", 600},
		{"500", 500, "application/json", `{}`, "failed", "HTTP 500", 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			home := t.TempDir()
			writeOpencodeKey(t, home, "key-ok")
			p := newProvider(t, c.status, c.contentType, c.body)
			if c.name == "429" {
				p.header.Set("Retry-After", "600")
			}
			windows, acct := readOpencodeAt(t, home, p)
			if len(windows) != 0 || acct == nil || acct.Error != c.errorCode || acct.Detail != c.detail || acct.RetryAfter != c.retryAfter {
				t.Fatalf("windows %+v, account %+v", windows, acct)
			}
		})
	}

	t.Run("no key is no account", func(t *testing.T) {
		home := t.TempDir()
		t.Setenv("XDG_DATA_HOME", "")
		p := newProvider(t, 200, "application/json", opencodeGoUsageOK)
		windows, acct := readOpencodeAt(t, home, p)
		if len(windows) != 0 || acct != nil {
			t.Fatalf("windows %+v, account %+v", windows, acct)
		}
		if n := len(p.callsMade()); n != 0 {
			t.Fatalf("%d requests made with no key", n)
		}
	})
}
