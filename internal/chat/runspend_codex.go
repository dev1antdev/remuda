package chat

import (
	"errors"

	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/usage"
)

// maxCodexThreads bounds the threads one run's tree is read for.
const maxCodexThreads = 64

// codexRunSpent is what a Codex run and the child threads it delegated to spent: each thread's own token records
// whose root_turn_id is a turn of the run, each response once; a child still going is transcript.ErrBackgroundRunning,
// and any doubt is an error rather than a partial figure.
func (conv Conversation) codexRunSpent(prompt string) (usage.Totals, error) {
	root, err := conv.codexThread(conv.Path)
	if err != nil {
		return usage.Totals{}, err
	}
	if root.Reverted {
		return usage.Totals{}, errors.New("a reverted Codex conversation is not counted")
	}
	if root.Session != "" && root.Session != root.ID {
		return usage.Totals{}, errors.New("its conversation is not a root Codex thread")
	}
	run, ok := root.Run(prompt)
	if !ok {
		return usage.Totals{}, ErrPromptNotFound
	}
	roots := map[string]bool{}
	for _, turn := range run {
		if turn.Root == "" {
			return usage.Totals{}, errors.New("a turn of its run is recorded without its root turn")
		}
		roots[turn.Root] = true
	}

	seen := map[string]bool{root.ID: true}
	queue := []transcript.CodexThread{root}
	var records []transcript.UsageRecord
	pending := false
	for len(queue) > 0 {
		th := queue[0]
		queue = queue[1:]
		for _, turn := range th.Turns {
			if !roots[turn.Root] {
				continue
			}
			if why := th.Unread[turn.ID]; why != "" {
				return usage.Totals{}, errors.New(why)
			}
			if !turn.Ended {
				pending = true
			}
			records = append(records, turn.Usage...)
		}
		for _, spawn := range th.Spawns {
			inRun := false
			for _, turn := range th.Turns {
				if turn.ID == spawn.Turn && roots[turn.Root] {
					inRun = true
					break
				}
			}
			if !inRun || seen[spawn.Thread] {
				continue
			}
			seen[spawn.Thread] = true
			if len(seen) > maxCodexThreads {
				return usage.Totals{}, errors.New("its run started more threads than remuda reads")
			}
			reported := th.Reported[spawn.Thread]
			if !reported {
				pending = true
			}
			path, err := conv.reader.ResolveSession("codex", "", "id", spawn.Thread)
			if err != nil {
				if !reported {
					continue
				}
				return usage.Totals{}, errors.New("a thread it started could not be found")
			}
			child, err := conv.codexThread(path)
			if err != nil {
				return usage.Totals{}, err
			}
			if child.ID != spawn.Thread || child.Session != root.ID || child.Reverted {
				return usage.Totals{}, errors.New("a thread it started is not of its conversation")
			}
			queue = append(queue, child)
		}
	}
	if pending {
		return usage.Totals{}, transcript.ErrBackgroundRunning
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

// codexThread reads one Codex rollout whole: a read shorter than the file's stat is refused, never taken for the file.
func (conv Conversation) codexThread(path string) (transcript.CodexThread, error) {
	v, err := conv.reader.Version(path)
	if err != nil {
		return transcript.CodexThread{}, err
	}
	data, err := conv.reader.SessionBytes(path)
	if err != nil {
		return transcript.CodexThread{}, err
	}
	if int64(len(data)) < v.Size {
		return transcript.CodexThread{}, errors.New("a Codex rollout is too long to read whole")
	}
	return transcript.ParseCodexThread(data), nil
}
