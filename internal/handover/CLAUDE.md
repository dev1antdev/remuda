# internal/handover

- `internal/handover/` — **a conversation continued by another agent**:
  Claude got stuck, the budget says a cheaper model, the person wants
  Codex's take; a resume works only for the same agent, this works
  across them. `Text(from, recap, turns, lastN)` (pure, tested) is the
  new agent's first prompt: a heading naming who hands over, "What was
  done so far" (`recap.Lines`), "The last N exchanges in full" — an
  exchange (`Exchanges`, tested) is a prompt of the person's and the
  agent's text as it came with every tool call as one line (`recap.Hint`,
  "(failed)"), a message sent while it worked as a "> Me, while you worked: …" line in its place, outputs left out — and "Carry on from here"; kept under
  `MaxText` 60 KB by dropping the oldest exchanges first, then the
  recap's lists, then a cut at a rune with a note; `MaxLastN` 10. `POST
  /api/handover {machine, pane, session?, agent, model?, args?, turns?}`
  (`internal/server/handover.go`; the model and arguments checked as the
  create routes check them) reads the conversation through
  `chat.Service.Open` + `Turns()`, makes a tab of the pane's workspace
  named "<Agent> handover", starts the agent (`sessions.StartAgentWith`),
  hands the text over in the background (`firstPrompt`, a push when it
  is not delivered), notes it in the activity (kind `handover`, the new
  pane to open) and answers `{id, pane, size, from}` with `agent_error`
  as the tab route does; the pane handing over is untouched. The page:
  `features/chat/HandoverDialog.tsx` (dialog kind `handover`: the agent,
  its model as the start dialogs offer it, how much goes in full — the
  recap only or the last 1–10 exchanges — extra arguments folded;
  `handover.ts` the pure part, tested: `clampTurns`, `turnOptions`,
  `handoverWords`, `nextAgent`, `handedOverWords`), opened by "Continue
  with another agent…" in the chat's View menu (a pane's conversation
  only, never the viewer's nor a viewer link's, which have no model
  switch either) and the palette; on success the new pane is
  selected on its chat lens and a toast says what went over.
  **A fork** is the other second path: the same agent on a copy of the
  conversation. `POST /api/fork {machine, pane, session?}`
  (`internal/server/fork.go`) starts the pane's agent with
  `sessions.ForkArgs` — `claude --resume <id> --fork-session`, `codex fork
  <id>`; Gemini CLI and Kimi Code document no fork — on the session shown
  in the lens or the pane's live one, in a new tab "<Agent> fork" of its
  workspace, the original going on as it is; `forkSession` (tested)
  refuses a shell, an agent that cannot, a pane with no session id yet.
  The page: `features/chat/fork.ts` (tested: `FORKABLE`, `canFork`,
  `forkLabel`, `forkedWords`) and `forkPane.ts`; "Fork <Agent> into a new
  tab" is a row of the chat's View menu (a pane's conversation, never the
  viewer's or a viewer link's), the workspace's ⋯ menu and the palette,
  absent for an agent that cannot fork; the new pane is selected and a
  toast says so.
