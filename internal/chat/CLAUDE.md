# internal/chat

- `internal/chat/` — the conversation behind a pane: `Service.Open` (which
  file the chat lens shows: the pane's live one followed through
  compactions, a session of its folder by id, or a transcript on its own
  by folder and id — a `NotFoundError` for an unknown one), `SessionFile` (`namedFile` + `Live`), `LiveConversation`
  (the id of the file the pane's own conversation began in: the pane's named session as named, walked back through
  `Reader.Origin` alone; `""` when it names none or a step could not be read; `GET /api/chat/conversation` serves it
  to the person only, never a viewer's or an agent key's route),
  `LastWrite` / `LastWriteOfPane`, `SessionVersion`, `LastTurn`,
  `LastToolCalls`, `LastAnswer`: the radar's recovery, the watchdog and the
  said tracker read through it (the pane itself comes from
  `watch.Watcher.Pane`, the snapshot cache's one way to it); `Denied(machine,
  pane, after)` (`transcript.DeniedAfter` over the pane's conversation:
  the calls Claude Code refused without asking, for the schedules and
  the task watch), and the lens's whole answer (never a `last=N` tail)
  carries them as `denied` for its notice; `ParseQuestion`
  (question.go, pure, tested) reads an agent's dialog and its choices off
  a pane's visible screen for the chat's question card. Every answer carries `subagents`, the conversation's agents the answered turns have a use for, as they stand (`Conversation.SubagentsOf(turns)`: the ones the turns' Agent calls spawned and the ones that may still be at work — `Reader.SubagentsFor`; never the session's every subagent, which `Open` once listed whole: a long session's two hundred weigh a gigabyte of transcripts, read over ssh at every opening of the chat they never arrived, and no row showed under any call; the ETag still moves with every subagent's file, `SubagentsStamp`), and `subagent=<id>` answers one of them on its own (`Conversation.Subagent`: read-only, no sessions, nothing marked seen, an ETag of its file). `GET /api/chat?last=N` (1..200) answers the last N turns only
  — `Conversation.LastTurns`, the `Tail` (the slice, and the agent's
  plan over the whole file, `transcript.Plan`, which every answer carries
  as `plan` while it has items, so a tail sees a plan set thirty turns
  ago) kept per file version in
  `tailCache`, so the tails and the lens on the same pane parse a
  file once per change (the cached slice is a copy, so the cache never pins
  a whole parsed file); the ETag is the same either way, a tail lists no
  sessions, and every GET with a pane but a tail marks it seen. A 200
  answer is gzipped (`writeChatJSON`, `gzip.BestSpeed`, `Vary:
  Accept-Encoding`) for a client whose `Accept-Encoding` takes it, since a
  long conversation's answer is megabytes; the ETag and a 304 are as they
  were, and no other route is compressed. In the UI a tab is renamed in
  place by double-click, or from the workspace's ⋯ menu (touch). The roster carries an ETag (304 when unchanged) and
  the agent list. Local files stream through `http.ServeContent` (Range for
  video); the WS uses per-message compression and coalesces queued chunks.
  **The permission mode** (`mode.go`, pure, tested): `ParseMode` reads
  Claude Code's mode off the footer under the input box — "⏵⏵ accept
  edits on (shift+tab to cycle)", "⏸ plan mode on", "⏵⏵ auto mode on",
  "⏸ manual mode on" (the default), "⏵⏵ bypass permissions on", the
  words read off a 2.1.312 pane — in the screen's last `modeRows` rows and
  only on a row that starts with the mode glyph, so a quote in the
  conversation never counts and a dialog over the footer reads nothing;
  `GET /api/question` carries it as `mode` on the same screen read, and
  `features/chat/ModeChip.tsx` (over `mode.ts`, tested) draws it beside
  the composer's tools for a Claude Code pane in the lens — a quiet `btn`
  with the mode's words, amber for bypass, off the chat's one read of the
  screen (`useScreenRead.ts`: 10 s while the lens is on, 15 s with the
  socket up, 5 s while the agent works); on 600 px and below the chip
  takes a row of its own (`.composer-mode`, reserved for every Claude
  Code pane, the words whole and wrapping, the tools, Stop and Send
  below) and under a finger the composer's controls are `--ctl-tap`
  square — and a tap sends `shift+tab`
  through `/api/keys`, the key a phone cannot send; nothing is drawn for
  another agent or while no footer is on screen. **The spinner's
  progress** (`progress.go`, tested): `ParseProgress` reads Claude Code's
  spinner — "✻ Refactoring… (2m 14s · ↓ 6.8k tokens · thinking)", its
  shapes read off 2.1.323's own spinner: a glyph of `·✢✳✶✻✽*`, the verb
  before an ellipsis, in brackets the elapsed time as its formatDuration
  writes it ("45s", "2m 14s", "1h 0m 5s"), the tokens in compact notation
  ("840", "6.8k", "1.2m", ↑ while a request goes out), a narrow pane
  dropping the brackets' parts, an older one ending them with "esc to
  interrupt" — only in the `progressRows` 20 rows over the input box
  (`inputBoxTop`: the rule or rounded edge over the box, the box's bottom
  edge found first from the screen's foot), so a line of the conversation
  never counts and a dialog over the box reads nothing; `GET
  /api/question` carries it as `progress {verb, seconds, tokens}` on the
  same screen read — no other read of the screen was added.
- `Background(machine, pane, now)` says in a few words what the agent runs off its own loop — `run_in_background`
  calls not reported back (`transcript.BackgroundTasks`) and subagents `working`/`quiet` — `""` for none; an error
  when it cannot be sure (no session file, a remote read cut at `remoteTailCap` — `Reader.Whole` — a continuation
  through `Reader.PredecessorOf` or the summary, a read that failed). `ParseDraft(screen)` (`draft.go`, tested on
  real Claude Code screens in `testdata/draft-*.txt`) says whether Claude Code's input box (SGR-aware, faint
  placeholder ignored, no-break spaces blank) holds typed text and whether it could be read at all (`ok` false: no
  box or no `❯`/`>` row, e.g. a dialog instead).

- `Conversation.Own` — the conversation is the pane's own: the session asked for by id or the pane's own
  `AgentSession`; never the folder's newest-session fallback (`open` sets it only on those two paths, and `true`
  for a transcript opened by folder and id alone). `GET /api/chat` carries it as `own` on pane reads so a composer
  send knows its transcript baseline is the pane's own conversation.

  **What a scheduled run spent** (`runspend.go`, tested): `Service.RunSpent(machine, pane, prompt, sent)` opens the
  pane's own conversation (`OpenOwn`, never `Open`; a pane whose session is not named yet gets one `restart.Reread`
  + `Watcher.Refresh` and `OpenOwn` again). A timed `sent` places the delivery window on the agent machine's
  clock (`Reader.ClockOffset`, 0 for this machine) and `Conversation.RunSpent` reads the conversation through
  `Reader.FreshLineage` (fresh forward hops, errors on either hop), `Reader.Version`/`Turns` per file (a file whose
  `mtime + 1 s` is before the window is skipped, not parsed) and `transcript.RunTurnsWritten(files, prompt, span)`
  (the zero span keeps `transcript.RunTurns(files, prompt)`; the anchor's file may be a tail; every read file after
  it must be `Reader.Whole`); a windowed run holding a `queued` part → `ErrMessageMidRun`, an anchor the window
  rules refuse → `ErrPromptNotSent`, the zero span's missing prompt → `ErrPromptNotFound`;
  `transcript.BackgroundPending(run)` not empty → `transcript.ErrBackgroundRunning`; subagents spawned in the run
  are discovered beside every lineage file with `Reader.SubagentsFor` (errors returned), each must be `finished` (the
  meta's finish, foreground evidence: result, no open call, an answer or failed call, last record not after the
  call's result + 2 s; or a background launch ended in the run) and `Reader.Whole`; an unmatched required spawn is
  an error, an unfinished subagent is `transcript.ErrSubagentNotDone`; responses are deduped by `MessageID`
  (parents once in `RunTurns`, fork copies here), none → `ErrNoUsage`; priced by `usage.Accumulator`; no prompt →
  `ErrPromptNotFound`. A Codex conversation (`runspend_codex.go`, tested in `runspend_codex_test.go` on the real
  rollouts under `transcript/testdata/codex-delegation`) goes through `codexRunSpent`: the root rollout is refused
  when reverted or a child (`session_id` not its own id); the run is `transcript.CodexThread.Run`; its records are the
  own token records of the root and of every child thread at any depth found through a run turn's `SubAgentActivity
  started` (resolved by `Reader.ResolveSession("codex", "", "id", id)`, at most `maxCodexThreads` 64, a child of
  another session or id refused) whose `root_turn_id` is a run turn; every run turn must be ended and every child's
  spawner must have recorded `completed`/`interrupted`, else `transcript.ErrBackgroundRunning`; any `Unread` run turn,
  a reported child not found, a short read or a reverted thread is an error; each response id once, none →
  `ErrNoUsage`. Gemini and opencode → "its agent's usage is not counted".
