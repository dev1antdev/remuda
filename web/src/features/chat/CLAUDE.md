# web/src/features/chat

- `web/src/features/chat/ChatStatus.tsx` (+ `statusWords.ts`, tested) — **what a screen
  reader hears of the turn**: the chat's one hidden `role="status"` region,
  empty at mount, saying on a change only the spinner's verb (kept across a
  read that drops it; "Working…" when the screen names none), "The agent is
  waiting for an answer." and "The agent finished." — never the time or
  tokens. `ProgressLine` and `ShellsLine` show their clocks outside every live
  region (the shells count alone is one), and the timeline's `aria-live`
  says only the stretch a press picked.

- `web/src/features/chat/TimelineBar.tsx` + `TimelineEvents.tsx` (+ `timeline.ts`,
  `timelineWords.ts`, both tested) — **the session's recorded events on one
  track**, over the chat lens and the transcript viewer: the whole loaded
  conversation, gaps over 10 min drawn as 10 (`squeezer`), no clock — the model
  is rebuilt only when the turns or `live` change (`usePref` `chat.timeline`,
  on with a mouse and off on touch; the `TimelineBar` is `memo`; no `useNow`).
  Kinds come from what the transcript recorded and never from elapsed time:
  `prompt` (also a `queued` message sent while the agent worked), `read` /
  `edit` / `command` / `tool` (`kindOf`), `failure`, `retry` and a fixed
  failure (`retriesOf` in `calls.ts`, the same rule as `recoveredCalls`),
  `question` (`isQuestion`), `compaction` (`COMPACTION_PREFIX`) and
  `completion` (a settled answer turn with `took > 0`, worded "Finished", never
  a success). A call or completion jumps to the answer turn that holds it, a
  prompt and a compaction to their own user turn, always through
  `actions.jumpTo` — the chat's jump effects (`revealAll`, `jumpMiss`, follow)
  stay as they are. `columns(line, count)` groups events into at most 160
  columns (`COLUMN_PX` 8 per column) with the strongest kind's `mark`;
  `columnAt` gives the nearest column within `HIT_PX` 16, `stepColumn` walks
  them with ← → Home End, `columnOf` keeps the pick through a rebuilt model.
  The row is the Events `.icon-btn` (a `Popover` of the worth-a-look list:
  `notable` — failures, retries, questions, compactions, newest first), the
  track (one tab stop: Enter opens the picked stretch's events or the
  worth-a-look list, Esc clears the pick) and the prompts switch; the line
  under it names the hovered or picked stretch or the session's summary. Lists
  are at most `LIST_MAX` 200 rows, each an icon, a kind word, its own words
  and a failure's first output line — colour is never the only cue. All words
  come from `timelineWords.ts` (`t`/`tc`/`tn`; `ru/timeline.ts`).

- `web/src/features/chat/ToolCard.tsx` (+ `toolRuns.ts`, `calls.ts`, tested) — **a run of a turn's tool calls** as one
  `.tool-card`: a 30 px line a call, or — once `foldRun` counts two or more settled calls in the run — one summary
  line (`.tool-fold`: chevron, count, the distinct `toolLabel` names then "+N more", `.tool-recovered` for how many
  failures a retry fixed, the summed time), the calls still `running` (a call whose background shell still runs
  counts) or `unanswered` and failures no later identical call fixed (`recoveredCalls`, by `callKey`: tool + byte-equal
  input) staying under it as pinned rows. Open, the run is exactly as before (`ToolFold` renders its body only while
  open); the person's own toggle wins over the automatic fold and survives polls, and `finding` opens every fold so
  the find bar, which walks the DOM, finds rows while it is open; on a narrow screen whose words do not fit one
  line the summary wraps (`flex-wrap`, the names keeping `4ch`), the recovered failures and time under them, never
  squeezing the names to nothing. `callStateOf(part, live, shell)` is the one state a
  call has (the shell decides when it started one). `callStats`/`callWords` are the head's red words: unresolved
  failures and true repeats only (a retry of a failed call is not a repeat); `recoveredWords` is the fold's neutral
  line. A recovered failure outside every fold (a card with one settled call, `retryTagged`) wears `.tool-fixed` on
  its own line, the fold's summary saying it once when there is a fold. `dir` makes `toolLabel` show a call's file
  relative to the pane's folder (`shownPath`), the full path staying the title and the link's target. `Chat` passes
  `finding` and `dir`; `TurnView` computes the recovered set per turn and passes it down.
- `web/src/features/chat/TurnView.tsx` (+ `turnHead.ts`, tested) — **one turn**: an answer's `.turn-head` (agent mark
  and name by `speakerName`, what the answer spent by `turnFigures` — none on a live turn, the progress line having
  them — `.turn-wrong` for `callWords`, the pinned mark and the always-visible `⋯` `.icon-btn.turn-more` with a `Tip`
  and `aria-label`), whose `Menu` rows `turnMenuItems` builds in words (forward an answer's text, copy the link, pin
  as a checkbox row, undo an answer's kept turn); a person's message puts the same `⋯` beside its bubble
  (`.turn-user-row`) and keeps its pin mark in the corner. The memo's compare includes `agent` and `dir`.
  `useFind.ts`'s TreeWalker rejects text inside `.turn-head`, so a search for "Claude" never finds every speaker.
- `web/src/features/chat/DeniedNotice.tsx` (`denied.ts`, tested) — one `warn` `Notice` line over the composer for
  the calls Claude Code was denied without asking (REM-68): the count is the disclosure (`.chat-denied-toggle`
  holding `.chat-denied-head`, `aria-expanded`/`aria-controls`) and dismiss is kept until another call is denied;
  collapsed it is one line at any width, opened the reason (`deniedHead`), the calls (up to 5, "+N more",
  `denialLine`) and Open in the terminal (`onTerminal`) lie below across the notice's width, capped at `20dvh` with
  their own scroll. Its own CSS (`styles.css` `.chat-denied*`, `.notice-text` as `display: contents`) wraps normal
  words only at spaces, the call list breaking paths anywhere.
- `web/src/features/chat/ComposerMore.tsx` + `ModeChip.tsx` (`ModeSizer`) — on a phone (`PHONE_QUERY`, 600 px and
  below) the composer's tools row keeps Attach, ⋯, Stop, Send and the mode chip: quick prompts, the queue and
  dictation are rows of one `Menu` (`.composer-more`; `useQuickPromptRows` shared with the desk's ⚡, called at the
  top of each component, never inside a menu's `items` factory); the menu opens with `keepFieldFocus`, leaving the
  field's focus where it is, so the keyboard stays and the layout does not shift under the finger; the chip shares the
  row while its whole words fit beside the actions (its padding the `--sp-4` step there and the row's spacer giving way
  to nothing when it must), else wraps to a row of its own above them, the hidden `ModeSizer` reserving the longest
  mode's words and a vacant Stop (`.is-vacant`, unseen) keeping Stop's room while the agent does not work, so the row
  breaks the same way whatever the mode, the screen read or the turn. Above 600 px the tools are inline as before.
- `web/src/features/chat/useFollowBottom.ts` — the chat log's follow: a reader at the end stays there; one who
  scrolled away keeps their place. Observes the turns and the log itself (a notice opening, the composer growing, a
  keyboard), so a shrunk log pins the newest turn again only while the reader follows; `.chat-log`'s vertical
  spacing stands on the first and last turns, not its padding, so the log can shrink to nothing without overlapping
  the notices below it. On a short coarse screen (`pointer: coarse` and `max-height: 500px`) the chat's margins and
  paddings tighten so the progress line, the denied count and the composer fit above the log's turn.
- `web/src/features/chat/attachments.ts` — `useAttachments` (upload at
  once, chips with thumbnails; `restore` brings back a kept draft's
  uploaded files via `fileUrl`, flags a missing one through `fsStat`);
  `draft.ts` / `useSavedDraft.ts` keep the composer's draft and its
  uploaded attachments per pane on this device (`chat.draft:<machine>|<dir>|<pane>`,
  not synced), restored only in the same conversation from
  `GET /api/chat/conversation`; `lib/transfer.ts` has `filesFrom`
  (drop/paste → files; a pasted screenshot gets a name), `lib/text.ts`
  `shellQuote`. The chat composer (`chat/Composer.tsx`) inserts `@<rel>`
  at the caret and strips it when the chip is removed; the terminal lens
  (`terminal/engine/paste.ts`) types the absolute paths shell-quoted.
  Nothing is sent until the user sends.

- `web/src/features/chat/Completion.tsx` — **what the composer offers at
  the caret**: a `/` as the message's first character lists the slash
  commands the pane's agent knows, an `@` after a space lists the
  folder's files, both ranked by what is typed (`complete.ts` the pure
  part, tested: `tokenAt`, `applyPick`, `commandItems` / `pathItems` over
  the palette's `rank`, `MAX_SHOWN` 12, `modelCommand`); ↑ ↓ walk the
  rows, ↵ or Tab picks, Esc closes the list for that token until the
  caret leaves it (`stillDismissed`: a later slash or @ at the same place
  gets its list again), a click picks — a pick replaces the whole word
  under the caret, the part past it too (`applyPick`); no list opens
  while ↑ ↓ walk the history (`listFor`), so a recalled `/compact` leaves
  the arrows and Enter to the walk; the lists come from `GET /api/complete?machine&dir&kind=commands
  |paths&agent` (`internal/server/complete.go` → `internal/complete`,
  tested on `shell.Fake`): the agent's built-ins (`builtins.go` — Claude
  Code's, Codex's and Gemini CLI's own commands as their binaries and
  reference name them; Kimi none, a shell none) and, for Claude Code,
  the commands and skills under `~/.claude` and the folder's (and its
  repository's) `.claude` — the name from the file or the skill's folder,
  the description from the frontmatter or the first line — and the
  folder's files as `git ls-files` lists them (tracked and untracked, the
  ignored left out; `find` outside git), at most `MaxPaths` 5000, each
  answer kept a minute on the server and on the page; a Codex or Gemini
  pane gets its own list, never Claude Code's. **Switch the model**
  (`ModelDialog.tsx`, dialog kind `model`: a row of the chat's View menu
  and a palette command, for a Claude Code pane) sends `/model <id>` —
  Opus, Sonnet, Haiku or a typed id — through `/api/submit`, so the
  terminal shows the switch and the next answer's head names the model
  in its figures' tooltip; the pane's current model from the meter in its hint. Claude
  Code 2.1.312 also saves the pick as the default for new sessions
  (`model` in `~/.claude/settings.json`, its own doing), which the hint
  says; a probe of it must put the person's default back the same way.

- **The queue of notes for the agent** — one queue per pane, shared by
  every device (`internal/notequeue`, `internal/server/notequeue.go`,
  `/api/queue*`): `useQueue.ts` reads it with `useQuery` (slower poll
  10 s, `watchPane`) and reloads at once on the stream's `queue` event;
  changes go one request at a time, nothing is retried, a 409 shows the
  current queue and its words as a `Notice`; `QueueList.tsx` edits a note
  in its own row (Save / Cancel, Esc, Ctrl/⌘+Enter; a 409 on an edit
  changed elsewhere keeps the person's text and shows the newer one),
  offers Edit / Move up / Move down / Put back in the box / Drop in a ⋯
  `Menu`, shows a note being sent as "Sending…" and one whose send may
  have gone ("uncertain") as "May have gone" with no Send. A send removes
  the notes on the server only when the agent surely got the text;
  `queue.ts` is the pure part (tested): `fitsNote`, `legacyNotes`,
  `withoutNotes`, `lostEdit`, `queuedId`/`unresolved`. A device's old
  local queue (`remuda.queue:<machine>|<dir>|<pane>`) is moved once, one
  note per request with `moved: true`, each acknowledged id removed by a
  shrinking write of the legacy key only; notes over 64 KB stay there until
  *Put them in the box*. *Put back in the box* puts the text in the box
  before its drop and holds the box's Send and Add until the drop settles.
- `web/src/features/chat/delivery.ts` (+ `delivery.test.ts`), `useDelivery.ts`, `DeliveryNotices.tsx` — **whether a
  send reached the agent after a disconnect**: a composer send carries a random `id` (32 hex) to
  `POST /api/submit`, and its attempt is written into the pref `delivery:<machine>|<dir>|<pane>`
  (`{ tracked, recent }`, per device, never synced) **before** the request leaves: a `sending` record with `at`,
  the server's `boot` (the roster's `X-Remuda-Boot` the page last saw) and, only while the chat's body is fresh for
  its inputs and `own` (the pane's own session, never the folder's newest fallback) and this device sent no
  identical normalised text in 30 min, the session and its `before` count of the text in its last 200 turns
  (`timesSaid`). State lives in `readPref`/`writePref` through a synchronous read-modify-write by id (`add`,
  `update`, `updateIf`, `remove`, `trim`), so two tabs never overwrite each other; `inFlight` (module-level) hides
  this tab's own sends while their fetch is out, and a `sending` record outside it becomes `asking` after
  `RECOVER_AFTER` 30 s (a reload or another tab takes it over: it only reads, never submits). The follow-up loop is
  one timer (`due`): `asking` calls `checkSend(id)` on the backoff `ASK_EVERY` 2/4/8/15 s; `reading` calls the
  transcript by folder and id (`fetchChat(machineId, "", session, etag, dir, 200, undefined, false)`) every
  `READ_EVERY` 5 s, then `READ_SLOW` 30 s once unconfirmed, counting matches in `session_id === session` only.
  `afterAnswer` reads the send's own answer (only a record still `sending` acts on it but a delivery);
  `afterReceipt` settles `delivered`, `refused` (with the server's words and **Send again**), `pasted` (only
  `ErrNotSubmitted`: no Send again), `unconfirmed` (reads the transcript), and proves `unknown` unsent only when
  `receipt.boot === record.boot` and `now − at + MARGIN < kept` — then the id was claimed and no late request can
  type — else reads the transcript; `afterRead` counts a rise over `before` as delivered and keeps any 304, failure
  or other session as no evidence. `tick` moves `checking` to `unconfirmed` 120 s after reading began and stops
  everything 30 min after the send (`GIVE_UP`), independently of answers. Nothing is ever submitted but by
  `send` or `retry` (Send again on a `refused` record), both at a press. `useChat` returns `fresh` (`data.key ===
  key`). Composer keeps a per-instance draft revision and chip ids by attempt id: a delivery confirmed later clears
  the draft and chips only in that instance while the revision is unchanged; the immediate success path is
  unchanged. `DeliveryNotices` draws one `Notice` per record and the
  fading "The agent got «…»" confirmation.
