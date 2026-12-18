package limits

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os/exec"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/dev1antdev/remuda/internal/proc"
	"github.com/dev1antdev/remuda/internal/version"
)

// codexSignInWords spots an app-server refusal for a missing sign-in among its other errors.
var codexSignInWords = regexp.MustCompile(`(?i)log(ged)? ?in|sign(ed)? ?in|auth`)

// codexRPC is one line of the app-server's newline-delimited JSON-RPC answer.
type codexRPC struct {
	ID     *int64          `json:"id"`
	Error  *codexRPCError  `json:"error"`
	Result json.RawMessage `json:"result"`
}

type codexRPCError struct {
	Message string `json:"message"`
}

// codexRateLimits is the result of account/rateLimits/read: the plan's own windows and its name.
type codexRateLimit struct {
	Primary   *codexRateWindow `json:"primary"`
	Secondary *codexRateWindow `json:"secondary"`
	PlanType  string           `json:"planType"`
}

type codexRateWindow struct {
	UsedPercent        float64 `json:"usedPercent"`
	WindowDurationMins int     `json:"windowDurationMins"`
	ResetsAt           int64   `json:"resetsAt"`
}

// readCodex reads Codex's plan limits through its own app-server, which asks its own backend with its own sign-in;
// remuda reads no Codex credential and writes none.
func readCodex(ctx context.Context, h Here, now time.Time) ([]Window, *Account) {
	path, err := exec.LookPath("codex")
	if err != nil {
		return nil, nil
	}
	cctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cctx, path, "app-server")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, codexFailed("")
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, codexFailed("")
	}
	cmd.Stderr = io.Discard
	proc.Group(cmd, syscall.SIGKILL)
	cmd.WaitDelay = 500 * time.Millisecond
	if err := cmd.Start(); err != nil {
		return nil, codexFailed("")
	}
	defer func() {
		_ = stdin.Close()
		_ = cmd.Wait()
	}()
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 0, 64<<10), 4<<20)
	exchange := func(want int64, write string) (codexRPC, bool) {
		if _, err := io.WriteString(stdin, write); err != nil {
			return codexRPC{}, false
		}
		for scanner.Scan() {
			var msg codexRPC
			if json.Unmarshal(scanner.Bytes(), &msg) != nil || msg.ID == nil || *msg.ID != want {
				continue
			}
			return msg, true
		}
		return codexRPC{}, false
	}
	init, ok := exchange(1, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"remuda","version":`+jsonString(version.Build)+`}}}`+"\n")
	if !ok || init.Error != nil {
		return nil, codexFailed("")
	}
	answer, ok := exchange(2, `{"jsonrpc":"2.0","method":"initialized","params":{}}`+"\n"+`{"jsonrpc":"2.0","id":2,"method":"account/rateLimits/read"}`+"\n")
	if !ok {
		return nil, codexFailed("")
	}
	_ = stdin.Close()
	if answer.Error != nil {
		msg := strings.TrimSpace(answer.Error.Message)
		if codexSignInWords.MatchString(msg) {
			return nil, &Account{Agent: "codex", Error: "signed_out"}
		}
		if msg == "" {
			msg = "codex app-server refused the request"
		}
		return nil, failedAccount("codex", "", msg)
	}
	var result struct {
		RateLimits *codexRateLimit `json:"rateLimits"`
	}
	if json.Unmarshal(answer.Result, &result) != nil {
		return nil, codexFailed("")
	}
	if result.RateLimits == nil {
		return nil, &Account{Agent: "codex", Error: "no_subscription"}
	}
	var windows []Window
	for _, rw := range []*codexRateWindow{result.RateLimits.Primary, result.RateLimits.Secondary} {
		if rw == nil || rw.WindowDurationMins <= 0 || rw.ResetsAt <= 0 {
			continue
		}
		resets := time.Unix(rw.ResetsAt, 0).UTC()
		if !resets.After(now) {
			continue
		}
		used := rw.UsedPercent
		if used < 0 {
			used = 0
		}
		windows = append(windows, Window{Agent: "codex", Name: windowName(rw.WindowDurationMins), Used: used, ResetsAt: resets, At: now.UTC()})
	}
	return windows, &Account{Agent: "codex", Plan: result.RateLimits.PlanType, At: now.UTC()}
}

// codexFailed is an account that could not be read, the app-server's silence by default.
func codexFailed(detail string) *Account {
	if detail == "" {
		detail = "codex app-server did not answer"
	}
	return failedAccount("codex", "", detail)
}
