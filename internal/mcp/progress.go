package mcp

import (
	"errors"
	"strings"
)

// ProgressArgs names the line an agent publishes for its own workspace.
type ProgressArgs struct {
	Text string `json:"text"`
}

// Progress is progress_update: the calling agent's own progress line, on the pane it runs in. It is the one thing
// this server writes.
func (t *Tools) Progress(text string) (string, error) {
	if t.Source == "" {
		return "", errors.New("progress_update works only inside a terminal remuda runs (no RC_TERMINAL_ID here)")
	}
	if err := t.Client.Progress(t.Source, text); err != nil {
		return "", err
	}
	if strings.TrimSpace(text) == "" {
		return "Your progress update is cleared.", nil
	}
	return "Your workspace card now reads: " + text, nil
}
