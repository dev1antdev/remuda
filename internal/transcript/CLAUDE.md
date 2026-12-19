# internal/transcript

- `internal/transcript/` — read-only parser for Claude Code JSONL session
  files. Never write to `~/.claude`. What reached Claude Code's prompt box
  as a paste is logged inside `<pasted_content id=…>` tags — a message from
  a composer over 800 characters or with more than two line breaks, by
  Claude Code's own rule — and `userText` reads the person's words without
  the wrapper (`pasted_test.go`). Session resolution: the core's
  `agent_session` (exact UUID) first, cwd-encoded dir scan as fallback.
  **A session folder the agent named for itself** (`format.go`, `Reader.Roots` / `RootValues`):
  a home's `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/tmp`, and any folder a running agent named in
  its environment — `CLAUDE_CONFIG_DIR`'s `projects`, the `sessions` folder above the rollout
  `CODEX_HOME` gave. The folders live on that machine's `transcript.Reader`, never in a package-level registry:
  a process lookup accepted for a pid hands its session file back with the id (`parseSessionsByPID`), and only then
  is the folder it sits under learned (`learnRoot`), cleaned and absolute, trusted for `learnedRootTTL` 10 min after
  the last accepted read, and **kept** in `transcript-roots.json` in remuda's state dir by machine (`roots.go`:
  `RootStore`, `Reader.Keeping`), so it outlives the agent that named it and a restart of remuda. Two views of the
  set: `Roots()` is the home's own folders plus every folder ever learned — what `Reader.Sessions`, the search, the
  usage counter, the plan limits and the second opinion's find read, and what a session path is confined to; the
  fresh snapshot (`rootsSnapshot`) is the home's own plus the folders still trusted, and only `ResolveSession`'s tree
  scan is given it, so a lapsed folder cannot answer a new resume by itself. `RootsFor(host)` hands `Roots()` to a
  scanner; a remote scan is given the folders beyond its home's own (`NamedRoots`) as `-root format=folder`. A kept
  folder checked gone (`keptCheck`, 10 min; never one the machine could not be asked about) leaves the set and the
  file (`TestAFolderThatIsGoneIsForgotten`). `ResolveSession`'s hit and miss are cached by the roots' generation, so a folder learned
  (or expired) later is looked in again (`TestSessionsOfLearnsOnlyAcceptedRoots`,
  `TestResolvedSessionFollowsTheRoots`, `TestASessionUnderItsOwnCODEXHOMEIsOpenedToo`). The live file an accepted
  process read named is remembered for the same ten minutes and asked first, before a copy of its id under another
  root; that file is kept by session id in the same store too, so Resume after a restart finds a conversation whose
  agent has stopped (`TestALearnedFolderAndItsSessionOutliveARestart`,
  `TestARememberedConversationResumesAfterARestart`). A session file is read through `OpenInRoot` under its root (an `os.Root` refuses a linked parent that leaves
  it) and `OpenSession` (a link, a FIFO or any other special file is refused), locally and remotely
  (`TestOpenSessionRefusesLinksAndPipes`).
  **Codex and Gemini sessions read into the same `Turn`** (`format.go`:
  a `Format` by the file's place — `~/.claude/projects`, `~/.codex/sessions`,
  `~/.gemini/tmp`, or a Codex rollout's name, which carries across a `CODEX_HOME` of its own — and `FormatOfAgent` by the core's `agent` field;
  `Parse` / `ParseBytesOf` dispatch on it). `codex.go` (tested on an
  anonymized rollout): Codex's `rollout-<time>-<thread id>.jsonl` is one
  record a line, `{"timestamp","type","payload"}` — `session_meta` the
  cwd, `turn_context` the model, `response_item` the API items (a user or
  assistant `message`, `reasoning` with its summary as a thinking part,
  `function_call` + `function_call_output`, `custom_tool_call` +
  `custom_tool_call_output` — the `exec` tool's JSON chunks unwrapped,
  a non-zero `exit_code` or "Process exited with code N" marking the
  call failed — `local_shell_call`, `web_search_call`),
  `token_usage_record` one API response's tokens (`UsageRecord` with the
  model and the `model_context_window` the lines before it named, so the
  meter shows the window of a model the catalog does not price), and
  `compacted` with the history replaced in place (the file goes on: no
  continuation chain, no subagents), and **a revert of the thread's history**:
  the new file `rollout-<time>-<id>_<rollout id>.jsonl` keeps
  the thread id (`CodexSessionID` cuts at the `_`) and its `session_meta` names
  a `history_base` to `end_ordinal_exclusive`. `codexReplay` follows that chain (at most
  `maxCodexHistoryDepth` 16, a loop cut short), putting each base's records below its ordinal
  before the new file's own, so the chat shows what stayed and then what came after, never the
  reverted turns; a base read by `Reader.readSession` must sit under the machine's session
  roots and is read locally or over ssh, and one that is gone leaves the new file's records
  rather than a failed chat. The result is cut to `tailWindow` like any other read. The resolver
  takes the newest file of the thread, re-reading a Codex id after `codexResolveFresh` 2 s so a
  live revert is seen; `CodexFiles` stays the physical list (search and the usage counter need
  both files) and `codexSessions` names the thread once
  (`TestACodexRevertReadsTheThreadWhole`, `TestARevertChainKeepsEverySavedPart`,
  `TestAMissingHistoryBaseStillShowsTheNewFile`, `TestARevertOnSSHFollowsItsHistory`); the harness
  envelopes in the user's
  slot (`<environment_context>`, `<user_instructions>`, …) are skipped;
  the thread id is what `codex resume` takes and what the core's codex hook
  reports; `update_plan` feeds `Plan`, `request_user_input` is a question
  (`IsQuestion`, with Claude Code's `AskUserQuestion`; the recap, the
  spans and the page's timeline ask it), `ShellCommand` reads Bash's
  `command` or `exec_command`'s `cmd`; `Sessions(Codex, cwd)` lists the
  newest rollouts whose head names the folder, titled from
  `~/.codex/session_index.jsonl`. `gemini.go` (written from the CLI's
  `chatRecordingTypes.ts`, tested on a sample from it, not seen live):
  `~/.gemini/tmp/<sha256 of the project root>/chats/session-<time>-<id's
  first 8>.jsonl`, a metadata line then one message a line (`user` /
  `gemini` with `thoughts`, `toolCalls`, `tokens`, `model`) and the
  amendments `$patch` (a tool's result landing later, messages removed or
  reordered), `$rewindTo`, `$set`; the legacy one-object `.json` too.
  `Reader.ResolveSession(agent, cwd, kind, value)` finds the file by the
  pane's agent (`""` tries every format, for a transcript opened by id),
  locally and by `findScript` over ssh. **opencode keeps no JSONL** (`opencode.go`): its sessions are rows in
  `$XDG_DATA_HOME/opencode/opencode.db` (else `~/.local/share/opencode/opencode.db`), read here through the SQLite
  driver and on a remote through `sqlite3`; a session is the pseudo-path `opencode<US><dir><US><id>`, listed from
  `session_v2.directory` and read from `session_message`/`session_part` (each assistant answer's `tokens`/`cost` is a
  `UsageRecord`; its lowercase tools map to the page's names, and `path`/`oldString`/`newString` gain
  `file_path`/`old_string`/`new_string`), versioned by `time_updated`; a turn always carries `parts` — `[]` for an
  answer whose request failed (`content: []`, its `error` the provider's) or a prompt without words, never `null`,
  which the page iterates; `Reader.OpencodeUsage` and `OpencodeSince` give
  the pane's meter and the usage report the session's own sums, and `resumeFlags` continues one with `--session`.
  Its `subagent` calls are rows too: the child sessions under `session_v2.parent_id` become `Subagent`s
  (`opencodeSpawns` reads each call's description and the `sessionID: ses_…` its output names), with the child's tools,
  failed calls, open call, report and status, and `OpencodeSubagent` opens a child's own conversation in the viewer.
  Its window takes no model flag (only `opencode run` does; the TUI chooses with `/models` or its config), so the start
  dialog offers it arguments alone and says where its model is chosen (`dialogs.tsx`).
  **A session found by the agent's
  process** (`bypid.go`, tested on real processes in a temp HOME and on
  `shell.Fake`), for a machine whose runtime names no session (remuda-core,
  Core 12): `Reader.SessionsOf([]Running{pid, agent, cwd, seen, started, sinceBoot})` is one script
  on the machine, here or over ssh, answering pid → session id — Claude
  Code's from `<config dir>/sessions/<pid>.json` (`CLAUDE_CONFIG_DIR` read
  off the process's environment, `/proc/<pid>/environ` or `ps -E`, whose
  run-together text gives candidate folders, a relative one taken from the
  agent's folder, then the default one; a process gone, or one whose start
  neither `ps` nor, on Git Bash, PowerShell tells, has no session, nothing
  telling it from another given its pid, nor does one whose start is not the
  creation the runtime told: on Linux first its start since boot
  (`Running.SinceBoot`, remuda-core 0.2.3's `started_since_boot`: the boot id,
  the core's time namespace and `/proc/<pid>/stat`'s starttime ticks), which
  the script reads too (`since`: the machine's boot id and its own
  `/proc/self/ns/time`, then each process's ticks) and `SinceBoot.same`
  compares whole — the same boot, namespace and ticks is that very process
  whatever the clocks say, another boot or other ticks another process, no
  clock read; only a lookup in another time namespace (whose boot-time offset
  shifts the ticks) or in one either side could not name, a core older than
  0.2.3 or one off Linux falls back on
  `Running.Started`: on Linux its birth to the millisecond, read as
  remuda-core reads it (`/proc/<pid>/stat`'s ticks after the boot the script
  tells first: `/proc/stat`'s whole second with the real clock less
  `/proc/uptime`, the real clock read before and after it, the tightest of
  three tries with the clock not stepped back between, its ps second the
  core's or the one before (`sameCreation`: ps counts the boot in whole
  seconds), `linuxBoot.mayBe`, within `coreBootSlack` 10 ms of the core's own
  reading), so a later process given the pid in the same second is another —
  unless the machine's clock stepped between the core's look and the lookup:
  `started_ms` moves with a step, as ps's start does, so a process born as
  much later as the clock went back carries the very value the one before had
  (what `started_since_boot` closes); a reading wider than `maxBootSpan`
  100 ms, or none (a `date` telling no milliseconds), leaves the processes the
  second cannot settle out of the answer, as a clock not read does (below); a
  FILETIME's millisecond on Windows; on macOS, where ps tells no millisecond,
  `ps -o lstart`'s second alone — a later process given the pid within that
  very second passes there, until the core's next look (half a second) tells
  the foreground's new creation; on macOS and Windows the creation is the one
  the OS stored, which no later step moves, but a step back between two births
  gives both one `started_ms`, and nothing there tells them apart (a known
  limit, said in remuda-core's `schema/README.md`), and a Claude Code file then
  counts only with a `startedAt` no earlier than that creation and a
  `procStart` that is ps's start (a second alone does not tell two processes
  given the pid within it apart; the file holds wall-clock times alone, so
  the start since boot tells the process but not that the file is its own —
  after a step of a Linux machine's clock, the file keeps the times before it
  while ps's start and `started_ms` moved, so a live Claude Code's file no
  longer matches and its session goes unnamed until it starts again, and after
  a step back of about the gap between two births, a file a crashed Claude
  Code left under the pid matches the later one's every time, so the later
  process is named the earlier one's session — its own file, which Claude
  Code writes as it starts, corrects the disk, while remuda goes on naming
  what it read until a read succeeds again (`sessionsFresh`, 30 s, longer
  while the reads fail): the one process remuda itself saw with that pid is
  remembered (`Reader.pidSessions`: its since-boot and the session it was in),
  and the same file is refused for another since-boot; a process it never saw
  stays a known limit, task #360),
  nor, from a core that tells none (0.2.1 and before), one that
  began after the agent was seen running (`Running.Seen`: a later process
  took the pid before it was read), the sighting placed on the machine's
  clock by the monotonic time since it, the clock read in a call of its own
  (`date +%s`, `Reader.machineClock`) whose span bounds the doubt, a reading
  that took over `maxClockSpan` 2 s refused as no reading, and then only those
  agents are left out of the answer (`needsClock`), keeping the session read
  before, the read failing with why — so a restart's fresh read refuses — and
  the ones whose creation the runtime told still answered; the answer names
  every process it told, "" for one with none, so the cache tells a confirmed
  none from one not read (the clock asked at all only for a Claude Code or
  Codex lacking a creation; 2 s is an assumption, unmeasured for Git Bash over
  a Windows PC's sshd) — safe across a step of the machine's clock on Linux,
  whose ps moves lstart with it, not on macOS or Windows, where a forward
  step between the sighting and the read can let a later process through;
  every
  candidate's file is sent and Go weighs them; only
  regular files are read, a FIFO never holds the script; a process that
  stands in another folder than the pane was seen in now (`/proc/<pid>/cwd`,
  else `lsof -d cwd` in a UTF-8 locale, since in C's lsof writes a byte past
  ASCII as `\xNN`, its `\\` and `\t` read back by `printf %b`, as the
  rollouts' paths are, each one whole, a path may hold a line break, at its
  end too; not read
  for a native Windows process) has no session,
  whatever else matches, since the pid went to another process, and neither
  does one whose start, read again once its files were, is another (the pid
  changed hands while it was read); a file
  counts only when its `procStart` is the process's `LC_ALL=C TZ=UTC ps -o
  lstart`; for a native Windows process, which Git Bash's own tools do not
  see, only when its folder is the pane's and its `procStartFt` is the process's creation as
  PowerShell's `Get-Process` tells it, a FILETIME, within a millisecond
  (asked on Git Bash alone: a Linux under WSL reaches Windows' own by other
  numbers; a value from 3e17 up, which Claude Code itself reads as another
  unit, falls to the next rule); else when its folder is the pane's and,
  while the process's start is known, its `startedAt` is no older than that
  start (CI's Windows job
  proves it; a native process's `CLAUDE_CONFIG_DIR` is out of reach there, so
  `~\.claude` alone is read); a file nothing ties to the process, never), Codex's thread id from the
  `rollout-*.jsonl` of the person's thread (its first line a `session_meta`
  naming no subagent: a file still empty is none; its folder is where the
  thread began, which a resume keeping the current folder leaves) the
  process, else a child of it, holds open (`/proc/<pid>/fd`,
  else `lsof -nP`; none on Windows), none when two are, the id the one its
  `session_meta` names (a revert's replacement file,
  `rollout-<time>-<id>_<rollout id>.jsonl`, keeps the thread's); a session the lookup accepted
  teaches that machine's reader the folder its file sits under, so the transcript behind the id is opened there too
  (`learnedRootTTL`);
  stateless, since `/clear` and `/resume` change the session under the same
  pid (a core machine's cache of it is `internal/machines`' `processSessions`,
  see `internal/core/CLAUDE.md`); nothing under `~/.claude` or `~/.codex` is written. `NewUsageScanner(path)` is the
  per-line usage reader of each format (the tracker keeps one per file
  across its delta reads); `InputField` is the input-key reader the recap
  and `ShellCommand` share. `CacheEventOf` (`cache.go`) reads a Claude Code
  line for what it says of the prompt cache: an `api-request` record — written
  before each main-conversation request from 2.1.310 on — for its start time
  alone (its `cacheControl` is intent, not evidence), and a compaction
  (`compact_boundary`, `isCompactSummary`). It decides by top-level fields
  only, so a record quoted in a tool result is not read as one, and it writes
  nothing.
  **Compaction moves the conversation to a new file** (the old one ends
  with a `continued-in` record naming the new session, `continuedIn` reads
  the old file's last 64 KB for it; a Claude Code that writes none is
  followed by the new file's first `parentUuid`, a record `uuid` in the old
  one — read in its first 64 KB, which a big snapshot record can fill —
  unless the new file holds the old one's first record: a fork copies the
  conversation it began from whole, a compaction a tail at most, so a fork
  continues nothing and has no predecessor (`forkOf`); and a fork of a
  compaction copies a sibling that starts with the same parent, so the
  older of the two is the real one and the copy is skipped, in both
  directions (`forkCopy`: by first parent, the copy's first record and
  mtime)) while the core keeps
  naming the old id, so the chat follows `Reader.Live(path)` —
  `transcript.Continuation` locally, `ContinuationScript` over ssh (its
  listing, like Gemini's find, read a line at a time with `while read`,
  never split by `$(ls …)`, so a home with a space stays whole) —
  re-checked a minute at a time per file. `transcript.Reader` (reader.go)
  is the session files of one machine: `Version`, `DirVersions`,
  `ReadFrom`, `Turns`, `ResolveSession`, `Live` / `Chain` / `Lineage`
  (every file a conversation lived in, each once, to the chain's end) and `Predecessor`, plus the strict pair for the
  kept chat draft: `RecordedPredecessor` / `RecordedPredecessorScript` (the `continued-in` record alone, false or
  `?` when the folder or a sibling's tail could not be read) and `Reader.Origin` (the file a conversation began in,
  walking back through those records alone, never a guess; a found hop cached for good, a complete none for a minute,
  an incomplete scan never), in process here
  and by script over a `shell.Host` on a remote. **A session's subagents**
  (`subagents.go`, tested): the agents it spawned through its Agent tool
  live at `<session>/subagents/agent-<id>.jsonl`, a `.meta.json` beside
  each (`toolUseId`, `agentType`, `description`, `finished`);
  `Reader.Subagents(path, now)` lists the folder in one stat round trip
  (kept 5 s on a remote) and re-reads only a file that moved — the
  summaries of up to `SubagentsKept` 4096 kept, the one asked for longest
  ago going first, since an evicted one costs its whole transcript again
  over ssh — summing
  each up as a `Subagent` — its tool calls, the one still running
  (`Doing`), the start of its last answer (`Report`), its span, and
  `working` / `quiet` (nothing written for `QuietAfter`) / `done` (the
  meta's finish, or an answer that stood for `ReportedAfter`: the finish
  is not written for every kind of agent) — with a stamp of the folder's versions for the chat's
  ETag; `Reader.RecentSubagents(path, now)` the same for the ones written
  within `QuietAfter` alone, the others never read (the sidebar's count, see
  `internal/subagents/CLAUDE.md`); **`Reader.SubagentsFor(path, spawnedBy, now)` is
  what a chat asks** (tested here and through a fake remote): the
  subagents the tool ids given spawned and the ones written within
  `QuietAfter` — the folder listed in one round trip, its meta files,
  which name the call that spawned each, read in one more for the whole
  folder (`metasOf`: `metasScript` prints every `*.meta.json` after its
  name, four megabytes at most, `parseMetas`; kept by path and version,
  `metasKept` 16384), and only the transcripts of the ones answered
  fetched; `HasSubagent` goes by the listing; `Reader.SubagentTurns(path, id)` is one agent's own conversation
  (`SubagentID` guards the id). Their records are sidechain ones, which
  `Parse` drops from the parent file (`parseRecords(r, keepSidechain)`). **A message
  sent while the agent worked** (`queued.go`, tested on `testdata/queued.jsonl`, an
  anonymized 2.1.323 turn): Claude Code writes what the person types mid-turn as an
  `attachment` record — `{"type":"queued_command","origin":{"kind":"human"},
  "commandMode":"prompt","prompt":"…"}`, a string or content blocks — and no user
  record; `queuedOf` reads the human ones and another agent's (`origin.kind` `peer`,
  the prompt an `<agent-message from=…>`, by `origin.name`, its `body` unwrapped),
  never a task notification or a coordinator's note, and `sentMidTurn` files it into
  the turn it was typed into — the last one — as a part of type `queued` (`Text`,
  `At`, `From` for a peer's, its record's uuid among the turn's `IDs` so a search jump
  lands there; before any turn, a user turn of its own), so the turn's time, tokens
  and answer stand as the CLI counts them. `MatchLine` matches it as the person's
  words, `chat.Service.Texts` (the issue keys), `recap.Of` (a prompt),
  `handover.Exchanges` (a "> Me, while you worked: …" line in its place) and the
  page's export read it as theirs. `Turn.Answer`,
  `Turn.ToolCalls` and `Turn.LastID` say what a turn ended with; a tool
  result that is a picture alone reads `[image]` (`resultText`), so the
  call counts as answered and the chat draws the picture under it, and
  one of `tool_reference` blocks alone (a ToolSearch's) reads as the
  tools' names, else the call would read as running for good; a
  tool part carries `tool_id` (the tool_use id), `at` (when it was
  called) and `took`, the seconds to its result (`secondsBetween`), 0
  while it runs; an answer's text and thinking parts carry `at` too,
  their record's time (Claude Code's, Codex's and Gemini CLI's), so the
  activity ribbon tells a thought written from a pause with nothing
  written (`parttimes_test.go`). `Plan(turns)` (plan.go, tested) is **the agent's plan**,
  the task list its own calls keep — TodoWrite replaces the list,
  TaskCreate adds an item numbered by the tool's answer ("Task #3
  created"), TaskUpdate moves, edits or deletes one — as `PlanItem{ID,
  Text, Active, Status}`, pending / in_progress / completed; read from
  the transcript alone, so a remote conversation has its plan too. **The
  calls refused without asking** (`denied.go`, tested on
  `testdata/denied.jsonl`, an anonymized 2.1.322 session under
  `permissions.denyInsteadOfPrompting`): `IsDenied` is a tool call whose
  error result opens with Claude Code's words for a prompt nobody could
  answer ("Permission for this tool use was denied. It requires
  approval, and this session has no approval surface…", or "…it requires
  interactive approval", or its don't-ask mode's) — never the auto mode
  classifier's refusal, a deny rule's, the person's own or a failed
  command; `DeniedAfter(turns, record)` lists them (`Denial{Tool, What,
  At, ToolID}`, `What` the path or the command cut to a line) in the
  turns after a record, and says whether the latest turn ends on one
  (`EndsTurn`: a run of refusals stops the turn with no answer);
  `DeniedWords` / `DeniedCount` the line a push or a schedule's result
  carries. **An answer says what it spent** (`spent.go`, tested): `Took`, the seconds
  from the person's prompt to the turn's last record, and `Tokens`, the
  input, output and cache tokens of its API responses — one per
  `message.id`, the last record of each, as `usage.Accumulator` counts —
  and `Output`, the output tokens alone (what the CLI counts as ↓),
  with the responses kept on the turn (`Responses`, not serialized) for
  `usage.PriceTurns`, which `chat.Conversation.Turns` runs over every
  parse (so the tail cache holds priced turns) to set `Cost` at API
  prices and `Model`; `TurnView` draws them as a quiet foot line, "4 min
  12 s · ↓ 9.1k · 38k tokens · $0.42" (`spent` in `lib/time.ts`, `tok` /
  `tokFine` — a tenth under ten thousand, as the CLI words it — / `usd`),
  the model and what the numbers mean in its title. The chat lens (`features/chat/Chat.tsx`: the transcript through `useChat.ts`, the one fetch hook — every 2 s while the agent works or asks, 10 s otherwise, and with the event socket up the pane is watched there (`watchPane`), a `chat` event reloads at once and the poll slows to 10 s / 30 s as the safety net, a 304 = unchanged, a change of pane, folder or session keeps the turns on screen while the next read comes (`keep`), the last four conversations read are remembered with their ETags (`memory.ts`: `chatKey`, `conversations`), so a lens that comes back draws them at once and asks with `If-None-Match` — always the validator of the body it displays, never a newer one another consumer read (`validatorFor`, tested) — while a pane left on its terminal warms its chat once after a second (`useChatWarmup.ts`, `look=0`, never a poll, once per pane), a live session's answer that parsed to nothing keeps the turns too and is read again (`keepsTurns`, `partial.ts`, tested), a live pane still without a turn says the agent is working rather than that there is no transcript, `last=N` for Code's follow; the question card follows the same rule (2 s, or 10 s and the pane's `chat` events); `Composer.tsx` (one box on the conversation's column, `.composer-box`, its focus ring the box's: the attachments' chips, the field across its whole width, then a row of its tools — the mode chip, attach, quick prompts, the queue, the mic, quiet until pointed at — with Stop and Send at its end, the same at every width, the mode's words the first to give way on a narrow phone; ↑ on an empty line brings back what was sent from this device to that folder, newest first, ↓ walks forward and back to the line being written — pref `prompt.history:<machine>|<dir>`, the 50 newest, a repeat moved up; `history.ts` the pure part, tested, `useHistory.ts` the hook; a send takes from the box only what it sent — what is typed or attached while it is out stays (`leftAfterSend`); **the kept draft** — the box's text and uploaded attachments stay on this device per pane (pref `chat.draft:<machine>|<dir>|<pane>`, not synced; `draft.ts` the pure part, tested: `savedDraftOf`, `restorable`, `recordToWrite`, `joinRestored`; `useSavedDraft.ts` the hook) and come back once per mount at the first known conversation identity from `GET /api/chat/conversation` (`""` = unknown never matches, asked every 15 s and on a change of the lens's `session_id`): contents are owned by the conversation they appeared in and never re-tagged, nothing is written before the decision, a non-blank box takes the saved text before what was typed with all saved chips, a send drops the part being sent from the record before it goes and an unmounted hook never writes, and a restored file that is gone is flagged on its chip ("The file is no longer there") without blocking Send; unknown panes (not a named Claude Code or Codex session) keep no draft; right after a `/clear` or `/resume` the machine may name the old conversation for up to ~30 s; **the queue** — Alt+Enter or the inbox `icon-btn` keeps the draft as a note in the pane's queue instead of sending it, `QueueList.tsx` above the box lists the notes (pref `queue:<machine>|<dir>|<pane>`, per device, at most `MAX_NOTES` 50, oldest first, the list scrolling past a third of the screen): each has its own Send, "Send all as one message" sends them numbered, a click on one puts it back in the box, × drops it; nothing is queued while a file is still uploading; a send goes through `submitPrompt` and takes the notes away only once it went, nothing in the queue is ever sent by itself; `queue.ts` the pure part, tested: `addNote`, `removeNote`, `numbered`, `sentAway`; the box takes a **quote** of an answer — `useQuote.ts` watches the log's selection and, while it lies inside one agent turn (`.turn-assistant`) of the lens with a composer, puts a floating `btn` "Quote" beside it, and Q does the same (`quoteKeyAsked`, by key code, never over a field); the text goes after what is typed as a Markdown quote, the caret under it (`quote.ts`, tested: `quoteText` cut at `QUOTE_MAX` 4000 at a line, a single longer line at a word, `withQuote`), the selection let go), `export.ts` (**Export as Markdown**: the conversation shown — the pane's live session or the older one picked in the lens, store field `chatSession` set by Chat — fetched whole and saved as `<workspace>-<day>-<session>.md` through `saveText` in `lib/host.ts`; text as it is, thinking and tool calls folded in `<details>`, outputs fenced past any backticks; `conversationMarkdown` / `exportFileName` tested; Export as Markdown is a row of the View menu (`useChatViewItems` in `ChatTools.tsx`) while the chat lens is on screen, and the palette has it for the pane and for a transcript open from the search; the row beside it is **Recap**, dialog kind `recap` — `features/recap/RecapDialog.tsx` over `GET /api/recap`, Copy as Markdown — in the palette too, for the pane and for the viewer); `FindBar.tsx` (**Find in this conversation**: ⌘F / Ctrl+F by key code while the chat lens or the transcript viewer is on screen and no overlay is open — from the composer too, since no field there has a find of its own — the 🔍 toggle in the tab strip's tools slot (`ChatTools.tsx`; the viewer bar's action for a transcript on its own), whose bar — the field, "3 of 12", ↑ ↓, × — opens to its left so nothing else in the strip moves, and a palette command; Enter / Shift+Enter step, Esc closes; store field `find` — the query, the current match, the count, the ⌘F presses so each puts the focus back in the field — written by the bar and by `useFind.ts` in Chat, which walks the log's text nodes (a folded turn renders none, so only what is on screen counts) and marks every match through the CSS Custom Highlight API, `::highlight(remuda-find)` and `remuda-find-current` — no node changes, so a selection and the memoised turns stay — brings the current one into the middle when it is chosen, not on every poll, and outlines its turn with `.turn-hit` where the API is missing; `find.ts` the pure part, tested: `findRanges` case-folded on the text's own offsets, `step` / `clamp` / `countWords`, at most `MAX_MATCHES` 2000; **the terminal lens shares the bar** — `FindTool` takes `what` / `shortcut` and `PaneArea` places it for either lens — over the terminal's own rows: the attach paints up to 2000 rows of history into xterm (`attachHistory` in `internal/core/viewers.go`), so `features/terminal/useTerminalFind.ts` lets xterm's search addon look through xterm's own buffer (`SearchApi.find` in `engine/search.ts`: a new query from the top, a step of the bar `findNext` / `findPrevious` by `Find.by` on a fresh addon (`again`: forward from the match selected — that match, or the next once it is gone — then back from there always — from the buffer's end when that finds nothing, the addon's step back from its last row never wrapping round — forward again only when it found that very match, since a fresh addon's own first step back looks forward along the whole wrapped line; the addon's cache of the rows knows nothing of a row a program rewrote in place and put the cursor back after), the addon counting, scrolling xterm and marking — soft-wrapped rows joined, though the core's replay breaks them, Core 35; at most its 1000 marks — and `hear` told every count — once output or a resize rests `RECOUNT_MS` 100 ms the query is counted again on a fresh addon where the screen stands, the viewport kept, waiting while the person holds a selection of their own (the tracker's `active`) until they let it go — the addon itself, given the terminal deaf to writes and resizes (`unheard`), never recounts on its own — until the next find or the bar closes); when xterm reports no match, `/api/scrollback` (the adapter's `PaneRecent`, `terminal.read` with lines, the core's screen and up to its 1000 rows of history — a read of the whole history is Core 36) is read once a pane and query, every step of the query awaiting that one read (`olderRead` / `tellsOlder` in `scrollback.ts`, tested), and whichever run is current when it answers, the terminal's own count still zero, says in a toast how many matches are only there; when the read is truncated (rows before it exist), the bar says `last {n} rows` (`scopeWords` in `find.ts`, tested), so "0 of 0" is not taken for the whole history; a lens that goes ends its run; the find toggle's tooltip says a full-screen program keeps its own history, so only its screen is found (`FindTool`'s `note`, a line of its own through `tipLines` in `ui/Tip.tsx`)); `TimelineBar.tsx` (**the session's timeline**: a thin bar over the log of the chat lens and of the transcript viewer — one block per prompt and its answer laid out in time, a gap over 10 minutes drawn as 10 so a break does not flatten the day — with the moments worth a look marked, the first failed call, the longest call from `LONGEST_FROM` 5 s on, a loop of three or more identical calls in a row, every question the agent asked, a compaction, a `linkish` chip for each kind under the bar, and every block, mark and chip a jump to its turn through the search's own `jumpTo`; pref `chat.timeline`, on with a mouse, a checked row of the View menu in the pane and in the viewer, a palette command; `timeline.ts` the pure part, tested: `timeline`, `squeezer`, `chips`, `summary`); `ActivityRibbon.tsx` (**the activity ribbon**, after Orchi's Herd panel: the agent's last 30 minutes as one SVG, now at the right — a stretch per call in the colour of its kind, reading (Read, Grep, Glob, WebFetch, WebSearch and Codex's and Gemini CLI's own) sky, writing (Edit, Write, MultiEdit, NotebookEdit, apply_patch) yellow, the shell mauve, waiting (AskUserQuestion, a call refused for want of an approval or by the person, an Agent call open `HANDOFF_MS` 10 s on, the open call while the agent asks) grey, any other tool pink — over the gaps inside a turn as thought, blue, quiet (maroon) from `QUIET_MS` 3 min with no call running and no record written (the texts' and thoughts' `at`), outside the turns the surface, a failed call's end marked red; the time before the turns read is "not read" when the read is cut — a file a compaction began — rather than idle; a hover or a tap names a stretch in the line under it, the kind's icon in its colour beside the call, "Bash · go test ./... · 48 s · failed · 20 min ago", ← → walk the stretches, and when nothing is pointed at the line is the latest turn, "1 min 7 s, 18 tools, 1 failed" (so far while it goes), or "Nothing in the last 30 minutes" once that turn ended before the window; in the lens under the timeline (the pane's live session only), a held stretch offering Go to its turn; pref `ribbon` (on, synced), a checked row of the View menu and a palette row a viewer keeps; `ribbon.ts` the pure part, tested: `ribbon`, `toneOf`, `stretchAt`, `stepFrom`, `stretchWords`, `turnWords`; at the bar's end the `icon-btn` switch of the prompts list); `PromptsList.tsx` (**the prompts list**, after Over9k's Timeline: the conversation prompt by prompt, newest first — a column of 340 px beside the log at a desk (`.chat-main`), a sheet from the bottom over it under 920 px, a scrim behind; pref `chat.prompts`, per device, off; the timeline bar's switch, a checked row of the View menu, the palette's "Show the prompts list", a viewer's too; its head "Prompts", "N prompts" and "↓ 38k · context 418k" (every prompt's output tokens, the live one's by the spinner, and the meter's context); a card per prompt on a rail, a dot each — filled green for the turn under way, an accent ring for the picked one — "#6 16:21", the prompt on one line with its Markdown stripped, "+ 2 more messages: …" for the ones sent mid-turn, the facts "done 16:02 · 4 min · ↓ 9.1k tokens · 3 files · 6 commands run" with every zero left out (the live card "working" in the working colour, its time ticking on from the spinner's), the reply's gist; a click or Enter opens the card in place — the prompt whole, the messages sent mid-turn with their times, the reply as Markdown, the files it changed, each opening the file viewer on its changes — and `actions.jumpTo` takes the log to its turn; ↑ ↓ walk the cards (an open one moves with the pick), Esc shuts it; `prompts.ts` the pure part, tested: `promptCards` (an interruption's note, a compaction's summary and a background task's `<task-notification>` are no prompts — the texts of a user turn are weighed one by one, since Claude Code writes the person's next prompt as a record of its own that shares the turn with the note or summary before it — and the work that follows them alone stays with the card before; the end of an answer its user turn's time plus `took`), `plainText`, `gist` (the first sentence, two when the first is under 25 characters, cut at `GIST_MAX` 140), `alsoWords`, `facts`, `totalOutput`, `walk`), `ProgressLine.tsx` (**the turn under way** over the composer while the agent works: what Claude Code's spinner says, "Refactoring… 2 min 14 s · ↓ 6.8k", off `GET /api/question`'s `progress` — `chat.ParseProgress` — its clock running on a second at a time from the read; "Working…" and the time since the prompt where the screen names nothing, another agent's pane; `progress.ts` the pure part, tested: `spinnerSeconds`, `spinnerWords`, `promptedAt`, `freshRead`; the screen is read once for the progress and the mode chip, `useScreenRead.ts`: every 5 s while the agent works, else 10 s / 15 s with the socket up, only while the lens is on, and at once when work starts, a read from before that keeping no spinner); an older session picked in the lens's session picker gets **Resume in a new tab** beside it — `POST /api/tabs` with `resume`, the agent of the pane started on that conversation in the same workspace, the new pane selected, `PlanBar.tsx` (**the agent's plan** over the log — "Plan 3/7 · Building the page", the agent's own active form, unfolding to its list with a mark per item, nothing when it keeps none; from the answer's `plan`, so the viewer has it too; `plan.ts` the pure part, tested: `counts`, `current`, `progressWords`, `planLine`, `planCallWords`), `TurnView.tsx` (**every run of a turn's tool calls is one bordered card**, after Orchi's chat — `ToolCard.tsx` over `toolRuns.ts`, tested: `pieces`, consecutive calls with nothing but thinking between them, the thinking a line of its own inside; `callState` — a 30 px line a call: ✓ green, ✗ red, a spinner while the turn is under way (`live`, the log's last turn while the pane works), else a hollow dot for a call never answered; the tool, what it was about dim (a file a link), how long it took — ticking while it runs — and a chevron opening its input and result; a plan call one line with its mark; the Edit's change, the picture and the subagent rows under their line, inside the card; the `sameTurn` memo compares `live` too; **what the harness wrote into the person's slot** — a background task reporting back (`<task-notification>`, in its own summary's words, red when it failed), an interruption, the summary a compaction goes on from — is a quiet line in the middle of the column with the record folded under it, never the person's bubble, and a turn of such notes alone has no bubble and no buttons (`notes.ts`, tested: `noteKind`, `isNote`, `noteOf`; `NoteLine` in `TurnView.tsx`; the prompts list tells a prompt from a note by the same `isNote`); **the shells the agent started in the background** — Claude Code's Bash calls with `run_in_background`, which its terminal counts in the footer — show in the chat too (`shells.ts`, pure and tested: `shellsOf(turns)` reads a shell's start off the call's result, "Command running in background with ID: <id>. Output is being written to: <file>", its end off the task notification that names the call (`<tool-use-id>`, else the task's id) with its status completed / failed / killed and Claude Code's summary, and a stop off a `TaskStop` / `KillShell` call that went through, which a kill told a moment later leaves stopped; `runningShells`, `shellOfCall`, `shellLabel` — the call's description, else its command's first line, cut at `LABEL_MAX` 60 — `shellSeconds`, `runningWords`, `sameShells`; only what the turns shown tell of: a shell started before them is not known): the call that started one wears the shell's state, not its own — the spinner and "running in the background" with the time ticking while it runs, then "ran in the background" or a red "failed in the background" / "killed" with how long it ran, the summary and a link to the file its output goes to once unfolded (`CallLine` in `ToolCard.tsx`, `TurnView`'s `shells`, its memo by `sameShellsOf`) — and over the composer of the pane's live conversation `ShellsLine.tsx` lists the ones still running, "2 shells running in the background" and each by its label and its time, a click opening its output in the file viewer (plain words for a viewer); **a message sent while the agent worked** (`queued`) is a dashed bubble on the person's side in its place, "Sent while it worked · 16:21" — another agent's "From <name>, while it worked", violet — Markdown under it; a call's summary ends with how long it took — `took` in `lib/time.ts`, a tenth under ten seconds — a failed one in red, and the answer's foot counts its failed and repeated calls, `calls.ts` tested; an Edit or MultiEdit call shows its change under the summary in the lens (`diffs` prop) — `EditChange.tsx`: the old and new lines from the call's own `old_string` / `new_string`, a removed run paired with the added run after it and the words that differ marked through the review's `changedSpan`, a trailing newline only one side has noted as git does, `replace_all` said as "every occurrence", the rows past 24 folded behind "N more lines", the code coloured in the file's language through `lib/highlight.ts` with the marks laid over the tokens (`rowTokens`, each side one text so a string spanning lines keeps its kind); `editDiff.ts` the pure part, tested: `editsOf` (none for an input the server cut to a string), `editRows` (its own LCS over lines, a whole replacement past 400k cells), `foldRows`; a picture a finished Read or Write was about — `imagePath` in `footprint.ts`, tested — is drawn under the call as a thumbnail from the machine's own file through `/api/fs/file`, a click opens the file viewer; a file gone since draws nothing; under an Agent call, a `SubagentRow.tsx` per agent it spawned — a state dot, the description, the call it is on or the first line of its report, its tool calls, Open → the transcript viewer on that agent's own conversation (store `viewer.subagent`, `GET /api/chat?…&subagent=<id>`); `subagents.ts` the pure part, tested: `subagentsOf`, `sameSubagents` so a poll redraws no row that stands, `subagentLine`, `subagentWords`; a TodoWrite / TaskCreate / TaskUpdate call is one line, the item it added or moved (`planCallWords`), never its JSON; **Copy link to this turn** — an `icon-btn` beside forward on every turn of a pane's conversation, never in the viewer: the page's address with `machine`, `pane`, `lens=chat`, `session` (the one shown) and `turn` (the turn's first record uuid), through `copyText`, a "Link copied" toast; `turnLink.ts` the pure part, tested: `turnLink`, `readTurnLink`; `app/url.ts` reads `turn` and `session` once at load into the store's `jump` with the lens set to chat, so the link opens the conversation scrolled to that turn, and the first `writeURL` drops them so a reload lands at the bottom as usual; **Pins** — the `icon-btn` beside the link pins the turn (`.on` and an accent mark in the log's gutter while pinned), a bookmark kept on the page in the pref `pins:<machine>|<dir>` — per workspace folder, so it outlives a compaction's new session file and lists every session of the folder — the turn's first record uuid, its first line (`pinLine`, the text it ended with, else any text, else its tools), the session, when, prompt or answer, newest first, at most `MAX_PINS` 200; the pref prefix `pins:` is on the sync allow-list, so pins follow the person between devices; `pins.ts` the pure part, tested: `pinKey`, `isPinned`, `togglePin`, `pinOf`, `pinLine`, `pinWords`; "Pins…" is a row of the View menu with the count as its hint and a palette row, dialog kind `pins` → `PinsDialog.tsx`: the list, a click `actions.jumpTo` into the pin's session — the one shown, or an older one of the folder through the lens's own session switch — × unpins, Remove all behind a confirm; a session's short id is shown for a pin outside the session on screen, which Chat notes in the store as `chatLive` (`setChatLive`); a jump into a session the lens cannot open any more is one error toast and the conversation shown stays), `QuestionCard.tsx` (**the question itself** while the agent waits: `GET /api/question?machine&pane` — `internal/server/question.go` → `chat.ParseQuestion`, tested — reads the dialog off the pane's visible screen every 2 s: Claude Code's permission prompts, its trust prompt and an AskUserQuestion, the cursor ❯ on one line of a list, numbered, or aligned inside a box or under a dialog's top rule (Claude Code 2.1.316 draws its permission and trust dialogs with a top border alone, `frameTop`: a solid rule above with the dialog's words between, padded off the edge where the conversation's rows start, and none under the choices, which the input box, ruled on both sides, never is), the dialog's words above it — the box's rows, the rows under the frame's rule with a diff's dashed rules as breaks, else the paragraph above the list, past the blank rows that set the choices off (an AskUserQuestion's question sits a blank row above them) — a wrapped choice or the line describing one glued to it; the card shows the first line, the last line and, in the lens, the detail between clamped to three lines, the whole in the title, and a `btn` per choice — a click reads the screen again and, while it shows the same dialog (`sameDialog`; else nothing is sent and the card redraws), walks the cursor there from where it sits now with ↑ ↓ and presses Enter, one key a request, stopping at the first one refused (`pressInTurn`: no Enter after a lost ↓), Esc beside them; opencode's permission dialog is a row instead (`opencodePermission`): its `△ Permission required` block with Allow once / Always allow / Reject becomes a question with `axis: "horizontal"`, walked with ←/→, the cursor taken at Allow once where the dialog starts (the plain screen carries no colour); `question.ts` the pure part, tested; a screen with no dialog on it leaves `PromptKeys.tsx`, the blind ↑ ↓ Enter Esc, and a multi-select (`multi`, `choosable` in `question.ts`) shows its words over those keys with a line saying Enter ticks a choice and Submit sits below), `DeniedNotice.tsx` (**what Claude Code denied without asking**: over the composer, a quiet notice listing the calls the conversation was refused for want of anyone to approve them — the answer's `denied`, the lens's only — each as its tool and what it named, at most `MAX_SHOWN` 5 and the rest counted, an Open in the terminal `linkish` under them, and × dismissing it until another call is denied (pref `denied.seen:<machine>|<session>`, the last call's tool id); `denied.ts` the pure part, tested: `shownDenials`, `deniedKey`, `lastDenial`, `showsDenied`, `deniedHead`), `AgentFiles.tsx` (the **files rail**'s Agent tab beside the lenses, `app/FilesRail.tsx` holding it and the Project tab, `internal/filetree`: every file the agent edited or read in this conversation since its last compaction, from its own tool calls — `footprint.ts` is the pure part, tested: `toolPath` reads `file_path` / `notebook_path` from an object input or from one the server cut to a string at 8 KB, so `TurnView` links a big Write too (a link only for a tool that read or wrote the file: Grep's or Glob's path is a folder, named only); edited files first by their last touch, the ones only read folded; its own `useChat` poll at a slow pace, only while on screen; a row opens the file viewer on its changes, the code button `actions.openInCode`; a change made through a shell command is the Changes lens's to show, not the rail's), `QuickPrompts.tsx`, `dictation.ts`) follows the bottom (`useFollowBottom.ts`)
  only when the reader is there and not selecting or dragging; an upward
  wheel or finger lets go at once, and `TurnView` (`sameTurn`) re-renders only when a
  turn's content changed, so a selection survives the polls. **The
  conversation is one centred column**: `.chat` sets `--chat-inset` (a
  percentage, at most an 880 px measure) and the log, the timeline, the
  ribbon, the plan bar, the notices and the progress line all keep it,
  the log giving its right inset to the prompts list beside it; the
  person's message is a `.turn-bubble` at the column's right edge, a soft
  fill without an outline, its buttons under it inside the turn's own box
  (a turn is paint-contained). **A long
  conversation renders lightly**: the log mounts from its end — the last
  `FIRST_TURNS` (200) at once, the earlier ones prepended `MOUNT_STEP` (120)
  at a time in idle moments (`mount.ts`, tested: `hiddenCount`, `nextReveal`;
  the find bar and a jump to an earlier turn mount them all; once mounted to
  the start the log stays so, `ALL_REVEALED`, so a new turn at the end never
  pushes the first one out until the next idle slice), the view held
  still by the browser's scroll anchoring or, where there is none, by the
  log's own correction (`anchorsItself`) — and a turn off screen is skipped
  (`content-visibility: auto`, `contain-intrinsic-size: auto 300px` on
  `.chat-log > .turn`): no layout, no paint, its last height remembered. The
  log's height is therefore approximate until the turns near the viewport
  are laid out, so the follow pins the end a frame at a time until it holds
  (`SETTLE_FRAMES`), and again whenever a turn grows with no new turn — a
  diagram drawn, a picture loaded, a font come in: a `ResizeObserver` over
  the log's turns, so an answer with a diagram opens at its end — and a
  jump or a find match is revealed twice
  (`reveal.ts`, tested: `centerDelta`, `inView`, `unmeasured`).
- `BackgroundTasks(turns)` (`background.go`, tested in `background_test.go` on `testdata/background.jsonl` derived
  from a real Claude Code 2.1.325 session): the `run_in_background` calls of a conversation whose result arrived and
  that no `<task-notification>` (`<tool-use-id>`/`<task-id>`), `TaskStop`/`KillShell`/`KillBash` or start output
  naming them ended; `known` false for a conversation that continues an earlier one. `Reader.Whole(v)` says whether
  `Turns` reads the file whole (a remote file over `remoteTailCap` is only a tail); `Reader.PredecessorOf(path)`
  returns a remote look's error instead of "none".
  **What a scheduled run spent** (`run.go`, tested in `run_test.go`): `Part.Record` (not serialized) is the uuid of
  the record a part came from; `Part.Written` (not serialized) is the record's timestamp on a part of the person's
  turn (set from the user record; not served); `Turn.Notifications` (not serialized) are the harness's mid-turn
  task notifications that `queuedOf` leaves out (`taskNotificationOf`); `RunTurns(files, prompt)` takes the turns
  of each file oldest first, drops copied parts (their `Record` an earlier file held) and copied responses (their
  `MessageID` held earlier in the walk) **before** slicing, anchors at the last text equal to the prompt and ends
  before the person's next text read part by part (a `<task-notification>` or a compaction summary goes on with the
  run); it returns the run and the anchor's file index. `RunTurnsWritten(files, prompt, span)` shares that walk
  and anchors on the delivery window instead: the first text of the person's written at or after `span.After` must
  be the prompt, written no later than `span.Before`, and the only text in the span matching it; a part without a
  readable `Written` fails the anchor. `Sent{From, By}` is when a prompt went out on remuda's clock (`Timed`),
  `Span{After, Before}` a stretch of the agent machine's clock, and `Sent.OnMachine(lo, hi)` the window with the
  machine standing `lo`..`hi` ahead (`From+lo−1s` .. `By+hi+30s`). `Reader.ClockOffset()` bounds that offset:
  zero for this machine with no script, a remote's from one `date +%s` refused past `maxClockSpan` (the reading
  `machineClock` shares). `BackgroundLaunch` reads a Bash result `Command running in
  background with ID: …` or an input `run_in_background: true` (object or cut string); `BackgroundPending` lists
  calls whose ending notification (`<tool-use-id>` / `<task-id>`, as a user text part or in `Turn.Notifications`)
  or successful `TaskStop`/`KillShell`/`KillBash` is not in the run (`ErrBackgroundRunning`); `Subagent.Finished`
  is the meta's word; `Reader.Whole(v)`, `Reader.FreshLineage(path)` (no minute cache, errors on a failed ask
  either way), `ErrSubagentNotDone`.
  **A Codex run's own rollout** (`codexrun.go`, tested in `codexrun_test.go` on real Codex 0.177.4 capture rollouts
  under `testdata/codex-delegation/`): `ParseCodexThread` reads the first `session_meta` (`id`, `session_id`,
  `history_base`, `subagent_history_start_ordinal`) and only the records at or past that ordinal — a spawned thread's
  file opens with a copy of its parent's history below it, never the parent's token records. Its own turns come from
  `task_started` / `task_complete` / `turn_aborted` and `token_usage_record` (`thread_id` must be the file's own; a
  record with no `root_turn_id` marks its turn `Unread`); the person's texts leave harness envelopes out; `spawn_agent`
  calls and `SubAgentActivity` `started` / `completed` / `interrupted` items fill `Spawns` and `Reported` — a spawn
  call with no `started` item, a v1 `CollabAgentToolCall` spawn, a legacy `sub_agent_activity` event or a guardian
  `raw_response_completed` marks the turn `Unread`. `CodexThread.Run(prompt)` takes the last own turn holding the
  prompt through the following turns without a person's text; `Reader.SessionBytes` reads a session file whole under
  the machine's roots.
