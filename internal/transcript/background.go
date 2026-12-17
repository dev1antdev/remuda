package transcript

import (
	"encoding/json"
	"regexp"
	"strings"
)

// The background work a conversation started: Claude Code's tool calls with run_in_background (a Bash shell, an
// Agent, …), which report back through a <task-notification> user record naming the call, or are stopped by a
// TaskStop / KillShell / KillBash call. Read off the transcript so the idle sleep knows nothing is still running
// without a page open.

const (
	continuedWords  = "This session is being continued from a previous conversation"
	taskNotePrefix  = "<task-notification>"
	taskStartedText = "Command running in background with ID: "
)

var (
	taskIDRe  = regexp.MustCompile(`Command running in background with ID: ([\w-]+)`)
	agentIDRe = regexp.MustCompile(`agentId: ([0-9a-f]+)`)
	bgFlagRe  = regexp.MustCompile(`"run_in_background"\s*:\s*(true|"true")`)
	stopTools = map[string]bool{"TaskStop": true, "KillShell": true, "KillBash": true}
)

type backgroundCallState struct {
	toolID string
	ids    []string
	output string
	ended  bool
}

func (c *backgroundCallState) named(id string) bool {
	if id == "" {
		return false
	}
	for _, known := range c.ids {
		if known == id {
			return true
		}
	}
	return false
}

// BackgroundTasks is the background calls the turns show still running (their tool ids, in order), and whether the
// transcript was whole enough to know: false for a conversation that continues an earlier one (the summary a
// compaction opens with). A start the call's result has not shown is not counted (the agent would be at work then).
func BackgroundTasks(turns []Turn) (running []string, known bool) {
	known = true
	for _, turn := range turns {
		if turn.Role != "user" {
			continue
		}
		for _, part := range turn.Parts {
			if part.Type == "text" {
				if strings.HasPrefix(strings.TrimLeft(part.Text, " \t\r\n"), continuedWords) {
					return nil, false
				}
				break
			}
		}
		break
	}
	var calls []*backgroundCallState
	for _, turn := range turns {
		for _, part := range turn.Parts {
			switch {
			case part.Type == "tool" && part.ToolID != "" && !part.IsError && part.Output != "" && backgroundCall(part.Input):
				c := &backgroundCallState{toolID: part.ToolID, ids: []string{part.ToolID}, output: part.Output}
				// a Bash shell's result names its task id; an async Agent's names its agent id, which the task
				// notification's <task-id> then carries (when it carries no <tool-use-id>)
				if m := taskIDRe.FindStringSubmatch(part.Output); m != nil {
					c.ids = append(c.ids, m[1])
				}
				if m := agentIDRe.FindStringSubmatch(part.Output); m != nil {
					c.ids = append(c.ids, m[1])
				}
				calls = append(calls, c)
			case part.Type == "tool" && stopTools[part.ToolName] && part.Output != "" && !part.IsError:
				id := InputField(part.Input, "task_id", "shell_id", "bash_id")
				if id == "" {
					continue
				}
				for _, c := range calls {
					if !c.ended && (c.named(id) || strings.Contains(c.output, id)) {
						c.ended = true
						break
					}
				}
			case turn.Role == "user" && part.Type == "text" && strings.HasPrefix(strings.TrimLeft(part.Text, " \t\r\n"), taskNotePrefix):
				id := taggedValue(part.Text, "tool-use-id")
				if id == "" {
					id = taggedValue(part.Text, "task-id")
				}
				for _, c := range calls {
					if !c.ended && c.named(id) {
						c.ended = true
						break
					}
				}
			}
		}
	}
	for _, c := range calls {
		if !c.ended {
			running = append(running, c.toolID)
		}
	}
	return running, known
}

// backgroundCall says whether a tool call's input asked for it to run in the background.
func backgroundCall(input json.RawMessage) bool {
	if len(input) == 0 {
		return false
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(input, &obj) == nil {
		raw, ok := obj["run_in_background"]
		s := strings.TrimSpace(string(raw))
		return ok && (s == "true" || s == `"true"`)
	}
	var cut string
	if json.Unmarshal(input, &cut) == nil {
		return bgFlagRe.MatchString(cut)
	}
	return false
}

// taggedValue is what a note holds between one of its tags, "" without it (the page's tagged).
func taggedValue(text, tag string) string {
	open, closeTag := "<"+tag+">", "</"+tag+">"
	from := strings.Index(text, open)
	if from < 0 {
		return ""
	}
	from += len(open)
	to := strings.Index(text[from:], closeTag)
	if to < 0 {
		return ""
	}
	return strings.TrimSpace(text[from : from+to])
}
