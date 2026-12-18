package limits

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite" // the driver, pure Go: the one opencode's sessions are read with

	"github.com/dev1antdev/remuda/internal/transcript"
)

// opencodeGoKey is the active OpenCode Go key in opencode's own database, "" when there is none or it cannot be read.
func opencodeGoKey(home string) string {
	db := transcript.OpencodeDBHere(home)
	info, err := os.Stat(db)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(db)}
	u.RawQuery = "mode=ro&_pragma=busy_timeout(2000)&_pragma=query_only(1)"
	handle, err := sql.Open("sqlite", u.String())
	if err != nil {
		return ""
	}
	defer handle.Close()
	var value string
	if err := handle.QueryRow(`SELECT value FROM credential WHERE integration_id = 'opencode-go' AND active = 1 ORDER BY time_updated DESC LIMIT 1`).Scan(&value); err != nil {
		return ""
	}
	var cred struct {
		Type string `json:"type"`
		Key  string `json:"key"`
	}
	if json.Unmarshal([]byte(value), &cred) != nil || cred.Type != "key" {
		return ""
	}
	return strings.TrimSpace(cred.Key)
}

// opencodeGoWindow is one of OpenCode Go's windows: the used percent and when it resets.
type opencodeGoWindow struct {
	Percent  *float64 `json:"percent"`
	ResetsAt string   `json:"resetsAt"`
}

// readOpencodeGo reads OpenCode Go's usage through its key, which is read on this machine alone and goes nowhere but
// opencode.ai's usage endpoint.
func readOpencodeGo(ctx context.Context, client *http.Client, h Here, now time.Time) ([]Window, *Account) {
	key := opencodeGoKey(h.Home)
	if key == "" {
		return nil, nil
	}
	const agent, plan = "opencode-go", "go"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, opencodeGoUsageURL, nil)
	if err != nil {
		return nil, failedAccount(agent, plan, "no answer from opencode.ai")
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", UserAgent())
	resp, err := client.Do(req)
	if err != nil {
		return nil, failedAccount(agent, plan, "no answer from opencode.ai")
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	html := strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/html") || strings.HasPrefix(strings.TrimSpace(string(body)), "<")
	if resp.StatusCode != http.StatusOK {
		switch {
		case resp.StatusCode == http.StatusUnauthorized || html:
			return nil, &Account{Agent: agent, Plan: plan, Error: "refused"}
		case resp.StatusCode == http.StatusForbidden || hasEntitlementError(body):
			return nil, &Account{Agent: agent, Plan: plan, Error: "no_subscription"}
		case resp.StatusCode == http.StatusTooManyRequests:
			return nil, &Account{Agent: agent, Plan: plan, Error: "rate_limited", RetryAfter: retryAfter(resp.Header, now)}
		default:
			return nil, failedAccount(agent, plan, "HTTP "+strconv.Itoa(resp.StatusCode))
		}
	}
	if html {
		return nil, &Account{Agent: agent, Plan: plan, Error: "refused"}
	}
	if hasEntitlementError(body) {
		return nil, &Account{Agent: agent, Plan: plan, Error: "no_subscription"}
	}
	windows, ok := parseOpencodeGoUsage(body, now)
	if !ok {
		return nil, failedAccount(agent, plan, "an answer remuda cannot read")
	}
	return windows, &Account{Agent: agent, Plan: plan, At: now.UTC()}
}

// hasEntitlementError says whether an OpenCode answer names the account as without a subscription.
func hasEntitlementError(body []byte) bool {
	var e struct {
		Error *struct {
			Type string `json:"type"`
		} `json:"error"`
	}
	return json.Unmarshal(body, &e) == nil && e.Error != nil && e.Error.Type == "EntitlementError"
}

// parseOpencodeGoUsage reads OpenCode Go's usage answer: its rolling 5-hour window, weekly and monthly ones.
func parseOpencodeGoUsage(body []byte, now time.Time) ([]Window, bool) {
	var answer struct {
		Usage *struct {
			Rolling *opencodeGoWindow `json:"rolling"`
			Weekly  *opencodeGoWindow `json:"weekly"`
			Monthly *opencodeGoWindow `json:"monthly"`
		} `json:"usage"`
	}
	if json.Unmarshal(body, &answer) != nil || answer.Usage == nil {
		return nil, false
	}
	var windows []Window
	for _, p := range []struct {
		name string
		w    *opencodeGoWindow
	}{{"5h", answer.Usage.Rolling}, {"week", answer.Usage.Weekly}, {"month", answer.Usage.Monthly}} {
		if p.w == nil || p.w.Percent == nil {
			continue
		}
		if w, ok := makeWindow("opencode-go", p.name, "", *p.w.Percent, p.w.ResetsAt, now); ok {
			windows = append(windows, w)
		}
	}
	return windows, true
}
