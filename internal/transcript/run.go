package transcript

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
)

// The harness's notes that are not the person's: a background task's report and a compaction's summary go on with the
// run; the page reads the same prefixes (web/src/features/chat/notes.ts, timeline.ts).
const (
	taskNotificationPrefix = "<task-notification>"
	compactionPrefix       = "This session is being continued from a previous conversation"
)

// ErrBackgroundRunning: work the run launched in the background has not reported back within it.
var ErrBackgroundRunning = errors.New("background work was still running when it answered")

// RunTurns is the part of a conversation one prompt set off, given the turns of each of its files oldest first: from
// the last text of the person's that is the prompt, through every turn after it, until the person's next text — a
// background task's report and a compaction's summary go on with it. What a later file copied is taken only where it
// first stood: a part whose record, and a response whose message id, came earlier in the lineage are dropped, so a
// copy never moves earlier work into the run. file is the index of the file holding the anchor; false when no text
// is the prompt.
func RunTurns(files [][]Turn, prompt string) (run []Turn, file int, ok bool) {
	want := normalizedText(prompt)
	if want == "" {
		return nil, 0, false
	}
	var kept []Turn
	var fileOf []int
	seenRecord := map[string]bool{}
	seenMessage := map[string]bool{}
	for fi, turns := range files {
		recordHere := map[string]bool{}
		for _, t := range turns {
			for _, p := range t.Parts {
				if p.Record != "" {
					recordHere[p.Record] = true
				}
			}
			cp := t
			cp.Parts = nil
			for _, p := range t.Parts {
				if p.Record != "" && seenRecord[p.Record] {
					continue
				}
				cp.Parts = append(cp.Parts, p)
			}
			cp.Responses = nil
			for _, r := range t.Responses {
				if r.MessageID != "" && seenMessage[r.MessageID] {
					continue
				}
				cp.Responses = append(cp.Responses, r)
				if r.MessageID != "" {
					seenMessage[r.MessageID] = true
				}
			}
			if len(cp.Parts) == 0 && len(cp.Responses) == 0 {
				continue
			}
			kept = append(kept, cp)
			fileOf = append(fileOf, fi)
		}
		for record := range recordHere {
			seenRecord[record] = true
		}
	}
	ai, api := -1, -1
	for ti := range kept {
		if kept[ti].Role != "user" {
			continue
		}
		for pi := range kept[ti].Parts {
			p := kept[ti].Parts[pi]
			if p.Type == "text" && normalizedText(p.Text) == want {
				ai, api = ti, pi
			}
		}
	}
	if ai < 0 {
		return nil, 0, false
	}
	end := len(kept)
	stopped := false
	for pi := api + 1; pi < len(kept[ai].Parts) && !stopped; pi++ {
		if personText(kept[ai].Parts[pi]) {
			end, stopped = ai+1, true
		}
	}
	for ti := ai + 1; ti < len(kept) && !stopped; ti++ {
		if kept[ti].Role != "user" {
			continue
		}
		for _, p := range kept[ti].Parts {
			if personText(p) {
				end, stopped = ti, true
				break
			}
		}
	}
	return kept[ai:end], fileOf[ai], true
}

// normalizedText is a text as the schedule's prompt is compared: runs of whitespace collapsed to one space.
func normalizedText(s string) string { return strings.Join(strings.Fields(s), " ") }

// personText says whether a part is a text of the person's own, rather than the harness's notes that go on with a run.
func personText(p Part) bool {
	if p.Type != "text" {
		return false
	}
	said := strings.TrimSpace(p.Text)
	return said != "" && !strings.HasPrefix(said, taskNotificationPrefix) && !strings.HasPrefix(said, compactionPrefix)
}

var (
	bgStartedRe  = regexp.MustCompile(`^Command running in background with ID: ([\w-]+)`)
	bgFlagRe     = regexp.MustCompile(`"run_in_background"\s*:\s*true\b`)
	bgStopTools  = map[string]bool{"TaskStop": true, "KillShell": true, "KillBash": true}
	bgStopKeys   = []string{"task_id", "shell_id", "bash_id"}
	bgEndTags    = []string{"tool-use-id", "task-id"}
	bgInputWordR = `"(?:[^"\\]|\\.)*"`
)

// BackgroundLaunch says whether a tool call launched work in the background: a Bash result that opens with "Command
// running in background with ID: <id>" (the id returned), or an input whose run_in_background is true — read from an
// object input, or from the string a big input was cut to, as the page's inputWord does.
func BackgroundLaunch(p Part) (taskID string, ok bool) {
	if p.Type != "tool" || p.ToolID == "" || p.IsError {
		return "", false
	}
	if p.ToolName == "Bash" {
		if m := bgStartedRe.FindStringSubmatch(p.Output); m != nil {
			return m[1], true
		}
	}
	if bgInputTrue(p.Input) {
		if m := bgStartedRe.FindStringSubmatch(p.Output); m != nil {
			return m[1], true
		}
		return "", true
	}
	return "", false
}

// bgInputTrue says whether a call's input asks for the background, in an object or in a cut string.
func bgInputTrue(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) == nil {
		v, ok := m["run_in_background"]
		return ok && strings.TrimSpace(string(v)) == "true"
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return false
	}
	return bgFlagRe.MatchString(s)
}

// toolInputWord reads a string field of a call's input: an object, or the string the server cut a big one to.
func toolInputWord(raw json.RawMessage, key string) string {
	if len(raw) == 0 {
		return ""
	}
	var m map[string]any
	if json.Unmarshal(raw, &m) == nil {
		s, _ := m[key].(string)
		return s
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return ""
	}
	re := regexp.MustCompile(`"` + regexp.QuoteMeta(key) + `"\s*:\s*(` + bgInputWordR + `)`)
	found := re.FindStringSubmatch(s)
	if found == nil {
		return ""
	}
	var out string
	if json.Unmarshal([]byte(found[1]), &out) == nil {
		return out
	}
	return found[1]
}

// BackgroundPending is the tool ids of the run's background launches that have not ended within it: no
// <task-notification> in the run naming the call (<tool-use-id>) or its task (<task-id>) — as a user text part, or
// handed over mid-turn (Turn.Notifications) — and no successful TaskStop / KillShell / KillBash in the run naming the
// task (task_id / shell_id / bash_id). Ids are unique, so where in the run the ending stands is not checked.
func BackgroundPending(run []Turn) []string {
	type launch struct{ toolID, taskID string }
	var launches []launch
	ended := map[string]bool{}
	for _, t := range run {
		for _, note := range t.Notifications {
			noteEnded(note, ended)
		}
		for _, p := range t.Parts {
			if p.Type == "tool" && bgStopTools[p.ToolName] && !p.IsError && p.Output != "" {
				for _, key := range bgStopKeys {
					if id := toolInputWord(p.Input, key); id != "" {
						ended[id] = true
					}
				}
				continue
			}
			if taskID, ok := BackgroundLaunch(p); ok {
				launches = append(launches, launch{p.ToolID, taskID})
			}
		}
		if t.Role == "user" {
			for _, p := range t.Parts {
				if p.Type == "text" && strings.HasPrefix(strings.TrimSpace(p.Text), taskNotificationPrefix) {
					noteEnded(p.Text, ended)
				}
			}
		}
	}
	var pending []string
	for _, l := range launches {
		if ended[l.toolID] || (l.taskID != "" && ended[l.taskID]) {
			continue
		}
		pending = append(pending, l.toolID)
	}
	return pending
}

// noteEnded reads the ids a task notification ends: the call that started it and the task's own.
func noteEnded(text string, ended map[string]bool) {
	for _, tag := range bgEndTags {
		if v := taggedText(text, tag); v != "" {
			ended[v] = true
		}
	}
}

// taggedText is what a text holds between one of a task note's tags, "" without it.
func taggedText(text, tag string) string {
	open := "<" + tag + ">"
	from := strings.Index(text, open)
	if from < 0 {
		return ""
	}
	from += len(open)
	to := strings.Index(text[from:], "</"+tag+">")
	if to < 0 {
		return ""
	}
	return strings.TrimSpace(text[from : from+to])
}
