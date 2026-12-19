# internal/recap

- `internal/recap/` — what one conversation came to. `Of(turns, since)`
  (pure, tested) counts the turns
  from `since` on: prompts (a message sent while the agent worked counts as one), answers (turns that ended in text), the
  seconds and tokens and cost of the answers, tool calls by name, the
  failed ones (`IsError`), the longest (`Took`, with its file or
  command), the shell commands (the first `MaxCommands`), the files
  edited and the ones only read (`inputField`: an object input, or the
  string a big one was cut to), subagents started (Agent / Task),
  questions asked and whether one is still open, the first and last
  times, the first line of the last answer (`said.FirstLine`).
  `Service{Chat}` reads through
  `chat.Service.Open` + `Turns()` (priced turns; a remote pane's through
  the Reader as the chat does, nothing new runs on a remote): `GET
  /api/recap?machine&pane[&session]` or `?machine&dir&session`
  [`&since`] is one conversation's, with the report as `markdown`
  (`recap.Conversation`: a heading, the period, the lines `recap.Lines`
  gives, a note when a question is open). **When the agent worked**
  (`spans.go`, tested): `Spans(turns, since, now)` lays a
  conversation out in time as `Span{From, To, State, Turn}` — `working`
  from a prompt for as long as its answer took (a turn after a
  compaction, with no prompt before it, spans its own tool calls),
  `waiting` from an `AskUserQuestion` for as long as its result took
  (an open one until the next prompt, else now), cut out of the work it
  interrupted, `idle` for every gap of `IdleGap` (2 min) or more,
  everything clipped to [since, now], `Turn` the first record of the
  prompt (else the answer) for the page's jump — set on `Recap.Spans`
  by the `Service` (not by `Of`); the Markdown ignores them.
  `features/recap/`: `RecapDialog.tsx` (dialog kind `recap`: the Recap
  row in `chat/ChatTools.tsx` for the session shown, the palette for the
  pane and for a transcript open from the search; Copy as Markdown
  copies the response's own `markdown` — the report the MCP's
  `agent_recap` reads too, not one built on the page), `RecapBody.tsx`
  the lines it draws (`recap.ts`, tested: `numbers`, `calls`, `fileList`), under **the
  day strip** (`DayStrip.tsx` over `strip.ts`, pure
  and tested: `window` — the period from `since` to now, the last 8
  hours on a phone under 600 px, the last day for a recap without a
  since — `layout` places the spans on a bar of `WIDTH` units, trimmed
  at the edges, `hourMarks` one per whole hour of the clock, labelled
  every 3 hours (6 on a phone), `spanWords` the tooltip "Working
  14:02–14:48, 46 min"): one inline SVG, `viewBox` 1000 × 8 stretched
  to the row, a `rect` per span — green working, red waiting, the dim
  surface idle — with a `<title>`, the marks as non-scaling lines, the
  hours as positioned labels under it, a click on a stretch of work or
  waiting opening the chat jumped to its turn (`actions.jumpTo`: the
  pane's or the viewer's); drawn only when the recap carries spans.
  `Lines(r)` is one recap as the lines of a report — the figures, the
  tools, Ran / Edited / Read, subagents and questions, the last answer —
  which `Conversation` and the handover share; `Hint(part)` is what a call was about.
