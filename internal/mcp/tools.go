// Package mcp is `remuda mcp`: what the person's agents are doing, as a Model Context Protocol server over stdio —
// JSON-RPC 2.0, one request or notification a line. It reads the cockpit's door (internal/doorapi); its one write is
// the calling agent's own progress line on its workspace's card.
package mcp

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/doorapi"
)

// The tools: each takes its JSON arguments and answers Markdown the agent reads.

var errNoTool = errors.New("no such tool")

// Tools is the agents as the tools see them: the roster and a conversation's recap.
type Tools struct {
	Client *doorapi.Client
	Source string           // the pane this program runs in, from RC_TERMINAL_ID else HERDR_PANE_ID: agents_list marks it (you)
	Now    func() time.Time // the clock, for the spans agents_list says; nil is time.Now
}

// Spec is one tool as tools/list describes it.
type Spec struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

func prop(kind, description string) map[string]any {
	return map[string]any{"type": kind, "description": description}
}

func schema(required []string, props map[string]any) map[string]any {
	out := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		out["required"] = required
	}
	return out
}

// Specs lists the tools in the order an agent should think of them.
func Specs() []Spec {
	return []Spec{
		{Name: "agents_list", Description: "Every coding agent on every machine the person runs: its workspace, state (working, waiting for the person, finished, idle, and for how long), the first line of its last answer, the pull request it named, what its conversation has cost. Look here before you take work, to see who is already on what; your own pane is marked (you).",
			InputSchema: schema(nil, map[string]any{})},
		{Name: "agent_recap", Description: "What one agent's conversation came to — prompts and answers, time, tokens and cost, the tools it called, the commands it ran, the files it edited and read, its last answer — as the person's Recap shows it.",
			InputSchema: schema([]string{"pane"}, map[string]any{
				"machine": prop("string", "the machine by name or id as agents_list shows it; omit for the cockpit's own"),
				"pane":    prop("string", "the pane as agents_list lists it, like w3:p1"),
				"since":   prop("string", "the period: midnight, 24h, 7d, a date YYYY-MM-DD or an RFC 3339 moment; omit for the whole conversation"),
			})},
		{Name: "progress_update", Description: "Publish one short line of progress for your own workspace, shown on its card beside the person's note (never in it) with your agent and the time: one line of at most 200 characters, for example \"Reproduced the bug; running regression tests.\" An empty text clears yours. It is marked outdated when your session ends. Use it at meaningful milestones, not every step.",
			InputSchema: schema([]string{"text"}, map[string]any{
				"text": prop("string", "one line, at most 200 characters; empty clears your progress update"),
			})},
	}
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

// cell is a table cell: one line, the pipes escaped.
func cell(s string) string {
	s = strings.ReplaceAll(strings.ReplaceAll(s, "\n", " "), "|", "\\|")
	return strings.TrimSpace(s)
}

func specNames() map[string]bool {
	out := map[string]bool{}
	for _, s := range Specs() {
		out[s.Name] = true
	}
	return out
}

// Call runs the tool named with the arguments given.
func (t *Tools) Call(name string, args json.RawMessage) (string, error) {
	if len(args) == 0 {
		args = json.RawMessage("{}")
	}
	if !specNames()[name] {
		return "", fmt.Errorf("%w: %s", errNoTool, name)
	}
	switch name {
	case "agents_list":
		return t.Agents()
	case "agent_recap":
		var a RecapArgs
		if err := json.Unmarshal(args, &a); err != nil {
			return "", fmt.Errorf("bad arguments: %w", err)
		}
		return t.AgentRecap(a)
	case "progress_update":
		var a ProgressArgs
		if err := json.Unmarshal(args, &a); err != nil {
			return "", fmt.Errorf("bad arguments: %w", err)
		}
		return t.Progress(a.Text)
	}
	return "", fmt.Errorf("%w: %s", errNoTool, name)
}
