package limits

import (
	"context"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

const claudeUsageOK = `{
  "five_hour":{"utilization":5.0,"utilization_precise":4.6,"resets_at":"2026-12-18T14:10:00+00:00"},
  "seven_day":{"utilization":28.0,"utilization_precise":28.0,"resets_at":"2026-12-22T04:00:00+00:00"},
  "extra_usage":{"is_enabled":false,"monthly_limit":null,"used_credits":null,"utilization":null,"currency":null,"decimal_places":null},
  "limits":[
    {"kind":"session","percent":5,"resets_at":"2026-12-18T14:10:00+00:00"},
    {"kind":"weekly_all","percent":28,"resets_at":"2026-12-22T04:00:00+00:00"},
    {"kind":"weekly_scoped","percent":5,"percent_precise":4.9,"resets_at":"2026-12-22T04:00:00+00:00",
     "scope":{"model":{"id":null,"display_name":"Fable"}},"scope_key":"fable"}
  ]
}`

const claudeUsageEnterprise = `{
  "five_hour":null,"seven_day":null,"limits":[],
  "extra_usage":{"is_enabled":true,"monthly_limit":150000,"used_credits":9123.0,"utilization":6.082,"currency":"USD","decimal_places":2}
}`

// readClaudeAt runs readClaude against p's server (its URL pointed at Claude's endpoint) with a Linux-shaped host.
func readClaudeAt(t *testing.T, home string, p *fakeProvider) ([]Window, *Account) {
	t.Helper()
	useClaudeProvider(t, p)
	return readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "linux", User: "me"}, testNow)
}

// TestAC001: a valid Claude Code credential gives the 5-hour and weekly windows (the precise use preferred), their
// resets, each scoped weekly window, and the account with the plan.
func TestAC001ClaudeWindowsAndPlan(t *testing.T) {
	home := t.TempDir()
	writeCreds(t, home, "tok-ok", testNow.Add(time.Hour).UnixMilli(), "team")
	p := newProvider(t, 200, "application/json", claudeUsageOK)
	windows, acct := readClaudeAt(t, home, p)

	if len(windows) != 3 {
		t.Fatalf("windows: %+v", windows)
	}
	want := []struct {
		name, scope string
		used        float64
		reset       time.Time
	}{
		{"5h", "", 4.6, time.Date(2026, 12, 18, 14, 10, 0, 0, time.UTC)},
		{"week", "", 28, time.Date(2026, 12, 22, 4, 0, 0, 0, time.UTC)},
		{"week", "Fable", 4.9, time.Date(2026, 12, 22, 4, 0, 0, 0, time.UTC)},
	}
	for i, w := range want {
		got := windows[i]
		if got.Agent != "claude" || got.Name != w.name || got.Scope != w.scope || got.Used != w.used || !got.ResetsAt.Equal(w.reset) || !got.At.Equal(testNow) {
			t.Fatalf("window %d: %+v, want %+v", i, got, w)
		}
	}
	if acct == nil || acct.Agent != "claude" || acct.Plan != "team" || acct.Error != "" || acct.Spend != nil || !acct.At.Equal(testNow) {
		t.Fatalf("account: %+v", acct)
	}
}

// TestAC002: an Enterprise answer has no windows and an account whose monthly spend limit is $91.23 of $1,500.
func TestAC002ClaudeEnterpriseSpend(t *testing.T) {
	home := t.TempDir()
	writeCreds(t, home, "tok-ok", testNow.Add(time.Hour).UnixMilli(), "enterprise")
	p := newProvider(t, 200, "application/json", claudeUsageEnterprise)
	windows, acct := readClaudeAt(t, home, p)
	if len(windows) != 0 {
		t.Fatalf("windows: %+v", windows)
	}
	if acct == nil || acct.Error != "" || acct.Plan != "enterprise" || acct.Spend == nil {
		t.Fatalf("account: %+v", acct)
	}
	s := acct.Spend
	if math.Abs(s.Used-91.23) > 1e-9 || s.Limit != 1500 || math.Abs(s.Percent-6.082) > 1e-9 || s.Currency != "USD" {
		t.Fatalf("spend: %+v", s)
	}
}

// TestAC006 handles the Keychain and the credentials file: an expired token makes no request; a valid token always
// wins over an expired one; a Keychain that cannot be read reports `locked` unless a file token is there.
func TestAC006ClaudeCredentials(t *testing.T) {
	t.Run("an expired token makes no request", func(t *testing.T) {
		home := t.TempDir()
		writeCreds(t, home, "tok-old", testNow.Add(-time.Hour).UnixMilli(), "team")
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		windows, acct := readClaudeAt(t, home, p)
		if len(windows) != 0 || acct == nil || acct.Error != "expired" || acct.Plan != "team" {
			t.Fatalf("windows %+v, account %+v", windows, acct)
		}
		if n := len(p.callsMade()); n != 0 {
			t.Fatalf("%d requests made with an expired token", n)
		}
	})

	t.Run("a locked Keychain with no file reports locked", func(t *testing.T) {
		home := t.TempDir()
		useSecurityStandin(t, 36, "")
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		useClaudeProvider(t, p)
		windows, acct := readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "darwin", User: "me"}, testNow)
		if len(windows) != 0 || acct == nil || acct.Error != "locked" {
			t.Fatalf("windows %+v, account %+v", windows, acct)
		}
		if n := len(p.callsMade()); n != 0 {
			t.Fatalf("%d requests made with a locked Keychain", n)
		}
	})

	t.Run("no Keychain item and no file is no account", func(t *testing.T) {
		home := t.TempDir()
		useSecurityStandin(t, 44, "")
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		useClaudeProvider(t, p)
		windows, acct := readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "darwin", User: "me"}, testNow)
		if len(windows) != 0 || acct != nil {
			t.Fatalf("windows %+v, account %+v", windows, acct)
		}
	})

	t.Run("a locked Keychain with a valid file reads with the file", func(t *testing.T) {
		home := t.TempDir()
		writeCreds(t, home, "tok-file", testNow.Add(time.Hour).UnixMilli(), "team")
		useSecurityStandin(t, 36, "")
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		useClaudeProvider(t, p)
		_, acct := readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "darwin", User: "me"}, testNow)
		if acct == nil || acct.Error != "" || acct.Plan != "team" {
			t.Fatalf("account: %+v", acct)
		}
		calls := p.callsMade()
		if len(calls) != 1 || calls[0].Authorization != "Bearer tok-file" {
			t.Fatalf("requests: %+v", calls)
		}
	})

	t.Run("between two valid tokens the later expiring wins", func(t *testing.T) {
		home := t.TempDir()
		writeCreds(t, home, "tok-file", testNow.Add(time.Hour).UnixMilli(), "team")
		useSecurityStandin(t, 0, credsJSON("tok-keychain", testNow.Add(2*time.Hour).UnixMilli(), "team"))
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		useClaudeProvider(t, p)
		_, acct := readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "darwin", User: "me"}, testNow)
		if acct == nil || acct.Error != "" {
			t.Fatalf("account: %+v", acct)
		}
		calls := p.callsMade()
		if len(calls) != 1 || calls[0].Authorization != "Bearer tok-keychain" {
			t.Fatalf("requests: %+v", calls)
		}
	})

	t.Run("an expired Keychain token never hides a valid file token", func(t *testing.T) {
		home := t.TempDir()
		writeCreds(t, home, "tok-file", testNow.Add(time.Hour).UnixMilli(), "team")
		useSecurityStandin(t, 0, credsJSON("tok-keychain-old", testNow.Add(-time.Hour).UnixMilli(), "team"))
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		useClaudeProvider(t, p)
		_, acct := readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "darwin", User: "me"}, testNow)
		if acct == nil || acct.Error != "" {
			t.Fatalf("account: %+v", acct)
		}
		calls := p.callsMade()
		if len(calls) != 1 || calls[0].Authorization != "Bearer tok-file" {
			t.Fatalf("requests: %+v", calls)
		}
	})

	t.Run("every token expired reports expired and makes no request", func(t *testing.T) {
		home := t.TempDir()
		writeCreds(t, home, "tok-file-old", testNow.Add(-2*time.Hour).UnixMilli(), "team")
		useSecurityStandin(t, 0, credsJSON("tok-keychain-old", testNow.Add(-time.Hour).UnixMilli(), "team"))
		p := newProvider(t, 200, "application/json", claudeUsageOK)
		useClaudeProvider(t, p)
		_, acct := readClaude(context.Background(), &http.Client{Timeout: 5 * time.Second}, Here{Home: home, GOOS: "darwin", User: "me"}, testNow)
		if acct == nil || acct.Error != "expired" || acct.Plan != "team" {
			t.Fatalf("account: %+v", acct)
		}
		if n := len(p.callsMade()); n != 0 {
			t.Fatalf("%d requests made with expired tokens", n)
		}
	})
}

// TestAC008ClaudeErrors: 401/403 are refused, 429 waits as its header says (default 300 s, at most an hour), another
// status is a failure with its code, and an answer or a network that does not come is a failure too.
func TestAC008ClaudeErrors(t *testing.T) {
	cases := []struct {
		name       string
		status     int
		body       string
		errorCode  string
		detail     string
		retryAfter int
	}{
		{"401", 401, `{}`, "refused", "", 0},
		{"403", 403, `{}`, "refused", "", 0},
		{"429 with a wait", 429, `{}`, "rate_limited", "", 999},
		{"429 with no header", 429, `{}`, "rate_limited", "", 300},
		{"429 with a huge wait", 429, `{}`, "rate_limited", "", 3600},
		{"500", 500, `{}`, "failed", "HTTP 500", 0},
		{"unparseable", 200, `not json at all`, "failed", "an answer remuda cannot read", 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			home := t.TempDir()
			writeCreds(t, home, "tok-ok", testNow.Add(time.Hour).UnixMilli(), "team")
			p := newProvider(t, c.status, "application/json", c.body)
			if c.name == "429 with a wait" {
				p.header.Set("Retry-After", "999")
			}
			if c.name == "429 with a huge wait" {
				p.header.Set("Retry-After", "99999")
			}
			windows, acct := readClaudeAt(t, home, p)
			if len(windows) != 0 || acct == nil || acct.Error != c.errorCode || acct.Detail != c.detail || acct.RetryAfter != c.retryAfter {
				t.Fatalf("windows %+v, account %+v", windows, acct)
			}
		})
	}

	t.Run("no answer", func(t *testing.T) {
		home := t.TempDir()
		writeCreds(t, home, "tok-ok", testNow.Add(time.Hour).UnixMilli(), "team")
		dead := httptest.NewServer(http.NotFoundHandler())
		dead.Close()
		useURL(t, &claudeUsageURL, dead.URL+"/api/oauth/usage")
		_, acct := readClaude(context.Background(), &http.Client{Timeout: 2 * time.Second}, Here{Home: home, GOOS: "linux", User: "me"}, testNow)
		if acct == nil || acct.Error != "failed" || acct.Detail != "no answer from api.anthropic.com" {
			t.Fatalf("account: %+v", acct)
		}
	})
}
