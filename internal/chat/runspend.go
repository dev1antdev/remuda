package chat

import (
	"errors"
	"time"

	"github.com/dev1antdev/remuda/internal/restart"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
)

// The reasons a run has no figure.
var (
	ErrPromptNotFound = errors.New("its prompt is not in the conversation")
	ErrPromptNotSent  = errors.New("its prompt is not the first thing written in the conversation after it was sent")
	ErrMessageMidRun  = errors.New("a message was sent to it while it worked")
	ErrNoUsage        = errors.New("no usage was recorded for it")
)

// finishSlack is how far after its spawn call's result a foreground subagent's last record may lie and still count
// as finished: both times are the agent machine's own transcript times.
const finishSlack = 2 * time.Second

// RunSpent is what one scheduled run spent in the pane's own conversation (never another session of its folder); a
// pane whose session the machine has not named yet is asked about once more first. A timed prompt's span is placed
// on the agent machine's clock; the zero Sent keeps the anchor on the last matching text.
func (c *Service) RunSpent(machineID, paneID, prompt string, sent transcript.Sent) (usage.Totals, error) {
	mc, err := c.Machines.Get(machineID)
	if err != nil {
		return usage.Totals{}, err
	}
	conv, err := c.OpenOwn(mc, paneID, "", "", true)
	if err != nil {
		return usage.Totals{}, err
	}
	if conv.Path == "" {
		client, _, err := mc.Ready()
		if err != nil {
			return usage.Totals{}, err
		}
		if err := restart.Reread(client); err != nil {
			return usage.Totals{}, err
		}
		if _, err := c.Watch.Refresh(mc); err != nil {
			return usage.Totals{}, err
		}
		if conv, err = c.OpenOwn(mc, paneID, "", "", true); err != nil {
			return usage.Totals{}, err
		}
	}
	if conv.Path == "" {
		return usage.Totals{}, errors.New("its conversation was not found")
	}
	var span transcript.Span
	if sent.Timed() {
		lo, hi, err := conv.reader.ClockOffset()
		if err != nil {
			return usage.Totals{}, err
		}
		span = sent.OnMachine(lo, hi)
	}
	return conv.RunSpent(prompt, span)
}

// RunSpent is what the turns one prompt set off spent: their API responses and those of every subagent their Agent
// calls spawned, each response once, priced as the meter prices them; an error where any of it cannot be read whole
// or is not finished (transcript.ErrSubagentNotDone). A span set anchors the run on the first text of the person's
// written in it (transcript.RunTurnsWritten); the zero span on the last matching text.
func (conv Conversation) RunSpent(prompt string, span transcript.Span) (usage.Totals, error) {
	if conv.reader == nil || conv.Path == "" {
		return usage.Totals{}, errors.New("its conversation was not found")
	}
	switch transcript.FormatOf(conv.Path) {
	case transcript.Codex:
		return conv.codexRunSpent(prompt)
	case transcript.Claude:
	default:
		return usage.Totals{}, errors.New("its agent's usage is not counted")
	}
	paths, err := conv.reader.FreshLineage(conv.Path)
	if err != nil {
		return usage.Totals{}, err
	}
	windowed := !span.After.IsZero()
	versions := make([]transcript.Version, len(paths))
	files := make([][]transcript.Turn, len(paths))
	read := make([]bool, len(paths))
	for i, path := range paths {
		v, err := conv.reader.Version(path)
		if err != nil {
			return usage.Totals{}, err
		}
		versions[i] = v
		if windowed && v.Time().Add(time.Second).Before(span.After) {
			continue // untouched since before the window: nothing in it is the run's
		}
		turns, err := conv.reader.Turns(path, v)
		if err != nil {
			return usage.Totals{}, err
		}
		read[i] = true
		files[i] = turns
	}
	var run []transcript.Turn
	var file int
	var ok bool
	if windowed {
		run, file, ok = transcript.RunTurnsWritten(files, prompt, span)
		if !ok {
			return usage.Totals{}, ErrPromptNotSent
		}
	} else {
		run, file, ok = transcript.RunTurns(files, prompt)
		if !ok {
			return usage.Totals{}, ErrPromptNotFound
		}
	}
	for i := file + 1; i < len(paths); i++ {
		if !read[i] {
			continue
		}
		if !conv.reader.Whole(versions[i]) {
			return usage.Totals{}, errors.New("a part of its conversation is too long to read whole")
		}
	}
	if windowed {
		for _, t := range run {
			for _, p := range t.Parts {
				if p.Type == "queued" {
					return usage.Totals{}, ErrMessageMidRun
				}
			}
		}
	}
	if pending := transcript.BackgroundPending(run); len(pending) > 0 {
		return usage.Totals{}, transcript.ErrBackgroundRunning
	}
	var records []transcript.UsageRecord
	calls := map[string]transcript.Part{}
	spawned := map[string]bool{}
	required := map[string]bool{}
	for ti := range run {
		t := &run[ti]
		records = append(records, t.Responses...)
		for _, p := range t.Parts {
			if p.Type != "tool" || !spawnTools[p.ToolName] || p.ToolID == "" {
				continue
			}
			spawned[p.ToolID] = true
			calls[p.ToolID] = p
			if !p.IsError && p.Output != "" {
				required[p.ToolID] = true
			}
		}
	}
	if len(spawned) > 0 {
		seenTool := map[string]bool{}
		seenID := map[string]bool{}
		notFinal := false
		for _, path := range paths {
			subs, err := conv.reader.SubagentsFor(path, spawned, time.Now())
			if err != nil {
				return usage.Totals{}, err
			}
			for _, sub := range subs {
				if !spawned[sub.ToolID] || seenTool[sub.ToolID] {
					continue
				}
				seenTool[sub.ToolID] = true
				if seenID[sub.ID] {
					continue
				}
				seenID[sub.ID] = true
				call, ok := calls[sub.ToolID]
				if !ok || !subagentFinished(sub, call) {
					notFinal = true
					continue
				}
				turns, version, err := Conversation{Path: path, reader: conv.reader}.Subagent(sub.ID)
				if err != nil {
					return usage.Totals{}, err
				}
				if !conv.reader.Whole(version) {
					return usage.Totals{}, errors.New("a subagent's transcript is too long to read whole")
				}
				for ti := range turns {
					records = append(records, turns[ti].Responses...)
				}
			}
		}
		for id := range required {
			if !seenTool[id] {
				return usage.Totals{}, errors.New("a subagent it started could not be read")
			}
		}
		if notFinal {
			return usage.Totals{}, transcript.ErrSubagentNotDone
		}
	}
	seenMessage := map[string]bool{}
	var acc usage.Accumulator
	count := 0
	for _, r := range records {
		if r.MessageID != "" {
			if seenMessage[r.MessageID] {
				continue
			}
			seenMessage[r.MessageID] = true
		}
		acc.Add(r)
		count++
	}
	acc.Flush()
	if count == 0 {
		return usage.Totals{}, ErrNoUsage
	}
	return acc.Totals, nil
}

// subagentFinished says whether a subagent has proof it finished: the meta's word; or, not launched in the
// background, a result on its spawn call, no call of its own open, an answer (or a failed call), and a last record
// no later than that result plus finishSlack; or, launched in the background, an ending notification in the run
// (BackgroundPending has already refused one that had none). Silence is never proof.
func subagentFinished(sub transcript.Subagent, call transcript.Part) bool {
	if sub.Finished {
		return true
	}
	if _, background := transcript.BackgroundLaunch(call); background {
		return true
	}
	if call.Output == "" && !call.IsError {
		return false
	}
	if sub.Doing != nil {
		return false
	}
	if sub.Report == "" && !call.IsError {
		return false
	}
	ended, err := time.Parse(time.RFC3339Nano, sub.Ended)
	if err != nil {
		return false
	}
	at, err := time.Parse(time.RFC3339Nano, call.At)
	if err != nil {
		return false
	}
	done := at.Add(time.Duration(call.Took * float64(time.Second))).Add(finishSlack)
	return !ended.After(done)
}
