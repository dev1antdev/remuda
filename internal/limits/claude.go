package limits

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/dev1antdev/remuda/internal/proc"
)

// claudeKeychainItem is Claude Code's sign-in item in macOS's Keychain.
const claudeKeychainItem = "Claude Code-credentials"

// claudeOAuth is the sign-in Claude Code keeps: its access token, when it ends (unix ms) and the plan it is for.
type claudeOAuth struct {
	AccessToken  string
	ExpiresAt    int64
	Subscription string
}

func (c claudeOAuth) expired(nowMs int64) bool { return c.ExpiresAt > 0 && c.ExpiresAt <= nowMs }

// readClaude reads Claude Code's usage through its own OAuth sign-in: the token is read on this machine alone and
// goes nowhere but Anthropic's usage endpoint.
func readClaude(ctx context.Context, client *http.Client, h Here, now time.Time) ([]Window, *Account) {
	nowMs := now.UnixMilli()
	var secret []byte
	locked := false
	if h.GOOS == "darwin" {
		secret, locked = keychainSecret(ctx, h.User)
	}
	file, _ := readCapped(filepath.Join(h.Home, ".claude", ".credentials.json"), 64<<10)
	var candidates []claudeOAuth
	if o, ok := parseClaudeOAuth(secret); ok {
		candidates = append(candidates, o)
	}
	if o, ok := parseClaudeOAuth(file); ok {
		candidates = append(candidates, o)
	}
	chosen, ok := pickClaudeOAuth(candidates, nowMs)
	if !ok {
		if locked {
			return nil, &Account{Agent: "claude", Error: "locked"}
		}
		return nil, nil
	}
	plan := chosen.Subscription
	if chosen.expired(nowMs) {
		return nil, &Account{Agent: "claude", Plan: plan, Error: "expired"}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, claudeUsageURL, nil)
	if err != nil {
		return nil, failedAccount("claude", plan, "no answer from api.anthropic.com")
	}
	req.Header.Set("Authorization", "Bearer "+chosen.AccessToken)
	req.Header.Set("anthropic-beta", "oauth-2025-04-20")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", UserAgent())
	resp, err := client.Do(req)
	if err != nil {
		return nil, failedAccount("claude", plan, "no answer from api.anthropic.com")
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusOK:
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return nil, &Account{Agent: "claude", Plan: plan, Error: "refused"}
	case resp.StatusCode == http.StatusTooManyRequests:
		return nil, &Account{Agent: "claude", Plan: plan, Error: "rate_limited", RetryAfter: retryAfter(resp.Header, now)}
	default:
		return nil, failedAccount("claude", plan, "HTTP "+strconv.Itoa(resp.StatusCode))
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return nil, failedAccount("claude", plan, "an answer remuda cannot read")
	}
	windows, spend, ok := parseClaudeUsage(body, now)
	if !ok {
		return nil, failedAccount("claude", plan, "an answer remuda cannot read")
	}
	return windows, &Account{Agent: "claude", Plan: plan, Spend: spend, At: now.UTC()}
}

// keychainSecret asks macOS's Keychain once for Claude Code's sign-in item, reading the secret with -w. The exit code
// decides: 0 is the secret, 44 (errSecItemNotFound) means no item, anything else that the item exists but cannot be
// read from this session (a locked Keychain; 36 over ssh), so the file is tried and `locked` reported if it has none.
func keychainSecret(ctx context.Context, user string) (secret []byte, locked bool) {
	cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, "security", "find-generic-password", "-s", claudeKeychainItem, "-a", user, "-w")
	proc.Group(cmd, syscall.SIGKILL)
	cmd.WaitDelay = 500 * time.Millisecond
	var out cappedBuffer
	cmd.Stdout = &out
	cmd.Stderr = io.Discard
	if err := cmd.Run(); err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) && exitErr.ExitCode() == 44 {
			return nil, false
		}
		return nil, true
	}
	return out.Bytes(), false
}

// parseClaudeOAuth reads the sign-in object of a Keychain secret or ~/.claude/.credentials.json.
func parseClaudeOAuth(data []byte) (claudeOAuth, bool) {
	if len(data) == 0 {
		return claudeOAuth{}, false
	}
	var wrap struct {
		ClaudeAiOauth *struct {
			AccessToken      string `json:"accessToken"`
			ExpiresAt        int64  `json:"expiresAt"`
			SubscriptionType string `json:"subscriptionType"`
		} `json:"claudeAiOauth"`
	}
	if json.Unmarshal(data, &wrap) != nil || wrap.ClaudeAiOauth == nil || wrap.ClaudeAiOauth.AccessToken == "" {
		return claudeOAuth{}, false
	}
	return claudeOAuth{
		AccessToken:  wrap.ClaudeAiOauth.AccessToken,
		ExpiresAt:    wrap.ClaudeAiOauth.ExpiresAt,
		Subscription: wrap.ClaudeAiOauth.SubscriptionType,
	}, true
}

// pickClaudeOAuth chooses the token to use: a valid one wins, the latest to expire of them; with none valid, the
// latest expired one, whose error is then reported. An expired token never hides a valid one from the other source.
func pickClaudeOAuth(candidates []claudeOAuth, nowMs int64) (claudeOAuth, bool) {
	var best claudeOAuth
	found := false
	for _, c := range candidates {
		if c.expired(nowMs) {
			continue
		}
		if !found || c.ExpiresAt > best.ExpiresAt {
			best, found = c, true
		}
	}
	if found {
		return best, true
	}
	for _, c := range candidates {
		if !found || c.ExpiresAt > best.ExpiresAt {
			best, found = c, true
		}
	}
	return best, found
}

// claudeWindow is the used percentage of Claude's answer, the precise one preferred.
type claudeWindow struct {
	Utilization        *float64 `json:"utilization"`
	UtilizationPrecise *float64 `json:"utilization_precise"`
	ResetsAt           string   `json:"resets_at"`
}

// parseClaudeUsage reads Claude's usage answer: the 5-hour and weekly windows, each model-scoped weekly window, and the
// monthly spend limit of an Enterprise seat's extra usage. The answer's own shape is the contract; unreadable is false.
func parseClaudeUsage(body []byte, now time.Time) ([]Window, *Spend, bool) {
	var answer struct {
		FiveHour *claudeWindow `json:"five_hour"`
		SevenDay *claudeWindow `json:"seven_day"`
		Limits   []struct {
			Kind           string   `json:"kind"`
			Percent        *float64 `json:"percent"`
			PercentPrecise *float64 `json:"percent_precise"`
			ResetsAt       string   `json:"resets_at"`
			ScopeKey       string   `json:"scope_key"`
			Scope          *struct {
				Model *struct {
					DisplayName string `json:"display_name"`
				} `json:"model"`
			} `json:"scope"`
		} `json:"limits"`
		ExtraUsage *struct {
			IsEnabled     bool     `json:"is_enabled"`
			MonthlyLimit  *float64 `json:"monthly_limit"`
			UsedCredits   *float64 `json:"used_credits"`
			Utilization   *float64 `json:"utilization"`
			Currency      string   `json:"currency"`
			DecimalPlaces *int     `json:"decimal_places"`
		} `json:"extra_usage"`
	}
	if json.Unmarshal(body, &answer) != nil {
		return nil, nil, false
	}
	var windows []Window
	for _, p := range []struct {
		name string
		w    *claudeWindow
	}{{"5h", answer.FiveHour}, {"week", answer.SevenDay}} {
		if p.w == nil {
			continue
		}
		used, ok := firstNumber(p.w.UtilizationPrecise, p.w.Utilization)
		if !ok {
			continue
		}
		if w, ok := makeWindow("claude", p.name, "", used, p.w.ResetsAt, now); ok {
			windows = append(windows, w)
		}
	}
	for _, l := range answer.Limits {
		if l.Kind != "weekly_scoped" {
			continue
		}
		scope := ""
		if l.Scope != nil && l.Scope.Model != nil {
			scope = strings.TrimSpace(l.Scope.Model.DisplayName)
		}
		if scope == "" {
			scope = strings.TrimSpace(l.ScopeKey)
		}
		if scope == "" {
			continue // a scoped window with no scope named would read as the plan's own
		}
		used, ok := firstNumber(l.PercentPrecise, l.Percent)
		if !ok {
			continue
		}
		if w, ok := makeWindow("claude", "week", scope, used, l.ResetsAt, now); ok {
			windows = append(windows, w)
		}
	}
	var spend *Spend
	if e := answer.ExtraUsage; e != nil && e.IsEnabled && e.MonthlyLimit != nil && *e.MonthlyLimit > 0 {
		decimals := 2
		if e.DecimalPlaces != nil && *e.DecimalPlaces >= 0 && *e.DecimalPlaces <= 6 {
			decimals = *e.DecimalPlaces
		}
		scale := math.Pow10(decimals)
		limit := *e.MonthlyLimit / scale
		used := 0.0
		if e.UsedCredits != nil {
			used = *e.UsedCredits / scale
		}
		if used < 0 {
			used = 0
		}
		percent := used / limit * 100
		if e.Utilization != nil {
			percent = *e.Utilization
		}
		if percent < 0 {
			percent = 0
		}
		currency := strings.TrimSpace(e.Currency)
		if currency == "" {
			currency = "USD"
		}
		spend = &Spend{Used: used, Limit: limit, Percent: percent, Currency: currency}
	}
	return windows, spend, true
}
