package transcript

import (
	"bytes"
	"encoding/json"
)

// CodexThread is what one Codex rollout records of its own thread — never the parent history a spawned
// thread's file opens with — for counting what a run spent.
type CodexThread struct {
	ID       string            // the first session_meta's id
	Session  string            // the first session_meta's session_id: the root thread's id, the whole tree's
	Reverted bool              // the first session_meta names a history_base
	Turns    []CodexTurn       // its own turns, in the order they started
	Spawns   []CodexSpawn      // its own SubAgentActivity started items, in order
	Reported map[string]bool   // threads whose SubAgentActivity completed or interrupted it recorded
	Unread   map[string]string // turn id → why what that turn spent or delegated cannot be read
}

// CodexTurn is one of a thread's own turns.
type CodexTurn struct {
	ID      string
	Root    string        // root_turn_id: the root thread's turn that set it off ("" when not recorded)
	Ended   bool          // a task_complete or turn_aborted names it
	Prompts []string      // the person's texts recorded in it, harness envelopes left out
	Usage   []UsageRecord // its token_usage_records written by this thread
}

// CodexSpawn is a thread one of a thread's turns started.
type CodexSpawn struct{ Turn, Thread string }

type codexRunPayload struct {
	Type          string          `json:"type"`
	ID            string          `json:"id"`
	Role          string          `json:"role"`
	Content       json.RawMessage `json:"content"`
	Name          string          `json:"name"`
	CallID        string          `json:"call_id"`
	SessionID     string          `json:"session_id"`
	ThreadID      string          `json:"thread_id"`
	TurnID        string          `json:"turn_id"`
	RootTurnID    string          `json:"root_turn_id"`
	SubagentStart int             `json:"subagent_history_start_ordinal"`
	HistoryBase   *struct {
		Path string `json:"path"`
	} `json:"history_base"`
	Guardian *struct {
		ParentTurnID string `json:"parent_turn_id"`
	} `json:"guardian"`
	Item *struct {
		Type          string `json:"type"`
		ID            string `json:"id"`
		Kind          string `json:"kind"`
		AgentThreadID string `json:"agent_thread_id"`
		Tool          string `json:"tool"`
	} `json:"item"`
}

// ParseCodexThread reads a rollout's own records: those at or past subagent_history_start_ordinal when the file
// names one (below it a spawned thread's file holds a copy of its parent's history). It returns what the thread
// spent in its turns, the threads it started, their reports and the turns whose content cannot be read.
func ParseCodexThread(data []byte) CodexThread {
	th := CodexThread{Reported: map[string]bool{}, Unread: map[string]string{}}
	start := 0
	gotMeta := false
	scanner := &codexUsageScanner{}
	current := ""
	index := map[string]int{}
	spawnCalls := map[string]string{} // call_id → turn id
	traced := map[string]bool{}

	ensure := func(id, root string) int {
		if i, ok := index[id]; ok {
			if root != "" && th.Turns[i].Root == "" {
				th.Turns[i].Root = root
			}
			return i
		}
		th.Turns = append(th.Turns, CodexTurn{ID: id, Root: root})
		index[id] = len(th.Turns) - 1
		return index[id]
	}
	note := func(turn, why string) {
		if _, set := th.Unread[turn]; !set {
			th.Unread[turn] = why
		}
	}

	_ = Lines(bytes.NewReader(data), 16*1024*1024, func(raw []byte) {
		if len(raw) == 0 {
			return
		}
		recUsage, hasUsage := scanner.Scan(raw)
		var rec codexRecord
		if json.Unmarshal(raw, &rec) != nil {
			return
		}
		var p codexRunPayload
		if json.Unmarshal(rec.Payload, &p) != nil {
			return
		}
		if rec.Type == "session_meta" {
			if !gotMeta {
				gotMeta = true
				th.ID = p.ID
				th.Session = p.SessionID
				th.Reverted = p.HistoryBase != nil && p.HistoryBase.Path != ""
				start = p.SubagentStart
			}
			return
		}
		if start > 0 && rec.Ordinal < start {
			return
		}
		switch rec.Type {
		case "event_msg":
			switch p.Type {
			case "task_started":
				ensure(p.TurnID, p.RootTurnID)
				current = p.TurnID
			case "task_complete", "turn_aborted":
				i := ensure(p.TurnID, p.RootTurnID)
				th.Turns[i].Ended = true
			case "item_completed":
				if p.Item == nil {
					return
				}
				switch p.Item.Type {
				case "SubAgentActivity":
					ensure(p.TurnID, "")
					switch p.Item.Kind {
					case "started":
						if p.Item.ID != "" {
							traced[p.Item.ID] = true
						}
						th.Spawns = append(th.Spawns, CodexSpawn{Turn: p.TurnID, Thread: p.Item.AgentThreadID})
					case "completed", "interrupted":
						th.Reported[p.Item.AgentThreadID] = true
					}
				case "CollabAgentToolCall":
					if p.Item.Tool == "spawn_agent" {
						ensure(p.TurnID, "")
						note(p.TurnID, "a thread it started is recorded in a form remuda does not read")
					}
				}
			case "sub_agent_activity":
				note(current, "a thread it started is recorded in a form remuda does not read")
			case "raw_response_completed":
				if p.Guardian != nil {
					turn := p.Guardian.ParentTurnID
					if turn == "" {
						turn = current
					}
					ensure(turn, "")
					note(turn, "an approval review's usage is not recorded as tokens")
				}
			}
		case "response_item":
			switch p.Type {
			case "message":
				if p.Role == "user" && current != "" {
					i := ensure(current, "")
					for _, text := range codexTexts(p.Content) {
						if !codexHarnessText(text) {
							th.Turns[i].Prompts = append(th.Turns[i].Prompts, text)
						}
					}
				}
			case "function_call":
				if p.Name == "spawn_agent" {
					if p.CallID == "" {
						note(current, "a thread it started could not be traced")
					} else {
						spawnCalls[p.CallID] = current
					}
				}
			}
		case "token_usage_record":
			if p.ThreadID != th.ID {
				return
			}
			if p.RootTurnID == "" {
				note(p.TurnID, "a response is recorded without its root turn")
				return
			}
			if !hasUsage {
				return
			}
			i := ensure(p.TurnID, p.RootTurnID)
			th.Turns[i].Usage = append(th.Turns[i].Usage, recUsage)
		}
	})

	for call, turn := range spawnCalls {
		if !traced[call] {
			note(turn, "a thread it started could not be traced")
		}
	}
	return th
}

// Run is the turns this thread's own run of the prompt covers: from the last own turn holding the prompt, through
// every following turn without a person's text, up to (excluding) the first that has one. false when no own turn
// holds the prompt.
func (t CodexThread) Run(prompt string) ([]CodexTurn, bool) {
	want := normalizedText(prompt)
	if want == "" {
		return nil, false
	}
	anchor := -1
	for i, turn := range t.Turns {
		for _, p := range turn.Prompts {
			if normalizedText(p) == want {
				anchor = i
			}
		}
	}
	if anchor < 0 {
		return nil, false
	}
	end := anchor + 1
	for end < len(t.Turns) && len(t.Turns[end].Prompts) == 0 {
		end++
	}
	return t.Turns[anchor:end], true
}
