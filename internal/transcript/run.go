package transcript

import (
	"errors"
	"strings"
	"time"
)

// ErrBackgroundRunning: work the run launched in the background has not reported back within it.
var ErrBackgroundRunning = errors.New("background work was still running when it answered")

// Sent is when a prompt went to an agent, on remuda's clock: From just before its delivery was asked, By just after
// it returned; the zero Sent for a prompt whose delivery was not timed.
type Sent struct{ From, By time.Time }

// Timed says whether the prompt's delivery was timed.
func (s Sent) Timed() bool { return !s.From.IsZero() && !s.By.IsZero() }

// Span is a stretch of the agent machine's clock; the zero Span is none.
type Span struct{ After, Before time.Time }

const (
	writtenEarly = time.Second
	writtenLate  = 30 * time.Second
)

// OnMachine is the span in which the prompt's record must have been written, the machine's clock standing lo to hi
// ahead of remuda's: From+lo−writtenEarly to By+hi+writtenLate.
func (s Sent) OnMachine(lo, hi time.Duration) Span {
	return Span{After: s.From.Add(lo - writtenEarly), Before: s.By.Add(hi + writtenLate)}
}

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
	kept, fileOf := dedupTurns(files)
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
	return kept[ai:runEnd(kept, ai, api)], fileOf[ai], true
}

// RunTurnsWritten is RunTurns anchored on when the prompt was sent rather than on the last matching text: the first
// text of the person's written at or after span.After must be the prompt, written no later than span.Before, and no
// other text of the person's in the span may match it; false otherwise or on a part without a readable time.
func RunTurnsWritten(files [][]Turn, prompt string, span Span) (run []Turn, file int, ok bool) {
	want := normalizedText(prompt)
	if want == "" {
		return nil, 0, false
	}
	kept, fileOf := dedupTurns(files)
	ai, api := -1, -1
	for ti := range kept {
		if kept[ti].Role != "user" {
			continue
		}
		for pi := range kept[ti].Parts {
			p := kept[ti].Parts[pi]
			if !personText(p) {
				continue
			}
			at, err := time.Parse(time.RFC3339Nano, p.Written)
			if err != nil {
				return nil, 0, false
			}
			if at.Before(span.After) {
				continue
			}
			if ai >= 0 {
				if !at.After(span.Before) && normalizedText(p.Text) == want {
					return nil, 0, false
				}
				continue
			}
			if at.After(span.Before) || normalizedText(p.Text) != want {
				return nil, 0, false
			}
			ai, api = ti, pi
		}
	}
	if ai < 0 {
		return nil, 0, false
	}
	return kept[ai:runEnd(kept, ai, api)], fileOf[ai], true
}

// dedupTurns drops the parts and responses a later file copied from an earlier one, keeping the turns that still hold
// something, and says which file each kept turn came from.
func dedupTurns(files [][]Turn) (kept []Turn, fileOf []int) {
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
	return kept, fileOf
}

// runEnd is the index of the turn after the run that starts at kept[ai].Parts[api]: the person's next text, in the
// anchor's turn or a later one, ends it.
func runEnd(kept []Turn, ai, api int) int {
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
	return end
}

// normalizedText is a text as the schedule's prompt is compared: runs of whitespace collapsed to one space.
func normalizedText(s string) string { return strings.Join(strings.Fields(s), " ") }

// personText says whether a part is a text of the person's own, rather than the harness's notes that go on with a run.
func personText(p Part) bool {
	if p.Type != "text" {
		return false
	}
	said := strings.TrimSpace(p.Text)
	return said != "" && !strings.HasPrefix(said, taskNotePrefix) && !strings.HasPrefix(said, continuedWords)
}

// BackgroundLaunch says whether a tool call launched work in the background: a Bash result that names the task it
// started ("Command running in background with ID: <id>"), or an input whose run_in_background is true — read from
// an object input, or from the string a big input was cut to, as the page's inputWord does.
func BackgroundLaunch(p Part) (taskID string, ok bool) {
	if p.Type != "tool" || p.ToolID == "" || p.IsError {
		return "", false
	}
	if p.ToolName == "Bash" {
		if m := taskIDRe.FindStringSubmatch(p.Output); m != nil {
			return m[1], true
		}
	}
	if backgroundCall(p.Input) {
		if m := taskIDRe.FindStringSubmatch(p.Output); m != nil {
			return m[1], true
		}
		return "", true
	}
	return "", false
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
			if p.Type == "tool" && stopTools[p.ToolName] && !p.IsError && p.Output != "" {
				if id := InputField(p.Input, "task_id", "shell_id", "bash_id"); id != "" {
					ended[id] = true
				}
				continue
			}
			if taskID, ok := BackgroundLaunch(p); ok {
				launches = append(launches, launch{p.ToolID, taskID})
			}
		}
		if t.Role == "user" {
			for _, p := range t.Parts {
				if p.Type == "text" && strings.HasPrefix(strings.TrimSpace(p.Text), taskNotePrefix) {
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
	for _, tag := range []string{"tool-use-id", "task-id"} {
		if v := taggedValue(text, tag); v != "" {
			ended[v] = true
		}
	}
}
