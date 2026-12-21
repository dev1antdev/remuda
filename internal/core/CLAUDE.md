# internal/core

- `internal/core/` — **the client of remuda-core** (dev1antdev/remuda-core,
  our clone of herdr-core; its protocol in its `schema/README.md`, generation
  1), which is to take herdr's place on the machines; a remuda started with
  every machine is reached through it (`machines.NewManager`, "On
  remuda-core" under `internal/machines/`). `core.New(dial)` is one
  core: a `Dialer` gives a fresh `net.Conn` (the socket here, `ssh host
  remuda-core connect` over a master there), dialled when first needed and
  again after it ended. `hello {generation, framed: true}` in plain mode, then
  frames `[channel u32 LE][kind u8][len u32 LE]`: calls on channel 0 go side
  by side (`Call` and the typed `Run`, `List`, `Get`, `Kill`, `Label`, `Read`
  — `format` "vt" keeps the colours — `Send`, `Keys` with `now`, `Interrupt`,
  `Wait`, `DocGet` / `DocSet` with the version, `Status`); a refusal is
  `*core.Error` (`IsKind(err, "not_found")`), a connection lost or never made
  a `*TransportError` (`IsTransport`), which ends every call in flight, stream
  and subscription of that connection. **Nobody but two goroutines touches
  the wire** (`conn.go`, `writer.go`): one reads every frame and never writes
  (the credit it owes is only counted), one writes what the others queue —
  credits first — each frame bounded by `writeWithin` 30 s, a write that fails
  or stalls ending the connection (half a frame may be out). A call waits for
  its answer or its context and nothing else: one whose context ended before
  the writer took it is never sent (nor encoded, if it ended before the call
  began), one already sent is followed by `$/cancelRequest`, and a reply and
  a cancel settle once — whichever takes the call from `pending` — so a
  channel a late reply opened is closed. The dial and hello run once for every
  caller waiting, outside the client's lock, bounded by `helloWithin` 15 s;
  `Close` aborts them. `Attach` is a `Stream` on a channel of
  its own: `Read` the first paint then the live bytes, sending CREDIT for what
  it handed out (one nobody reads holds up nothing else: the core sends a
  stream 256 KiB ahead at most), RESIZE frames handed to `Resized` in order
  with them when the reply confirmed them (`ResizeNotifications`; else the
  size follows from `size` events), `AutomaticInput` the same for kind-6
  replies, `Write` keys, `Resize`, `Focus`, `Close`, `Ended` (the core's
  CLOSE reason: `exited` and its code, `killed`, …); `keep_size` only toward a
  core that lists it in `Hello.Features`. `Send` has no `force`: a blocked
  agent is the core's refusal, never a message typed into its dialog. `Subscribe` is a `Subscription`:
  the snapshot (`Seq`, `Terminals`), then `Next` hands out notices — `event`
  (`Event{Type, Terminal, Machine, Data}`), `heartbeat`, `missed` with a fresh
  snapshot — dropping events the snapshot already covers; its channel is open
  before its reply arrives, so frames for a channel not named yet are kept
  while a subscribe is in flight (`orphans`); a line cut across frames is
  joined, its bytes credited as they come and the whole line when it is
  taken; output watches only toward a core with `output_watches`. Tested on a
  throwaway core (`coretest.Server`: `RC_BIN` or `remuda-core` on PATH, else
  skipped; `serve` started as the test's own child with its own
  `RC_SESSION`, `RC_SOCKET`, XDG folders and HOME, `RC_LAUNCHD_DIRECT` so
  macOS does not hand it to launchd, `RC_HEARTBEAT_MS` 300, stopped through
  `server.stop`, `Core.Restart(t)` stopping it and starting it again on
  the same state, `StandInClaude(t, session)` a `claude` first on its PATH
  that keeps its session file, reports through OSC 7501, answers
  `/restart` as a build without it and leaves on `/exit`; `Core.Use(t)` sets that environment on the test process,
  the core's binary first on PATH, for the fleet's `remuda-core
  connect`) — calls side by side, a refusal's kind, documents, an
  attach's echo and exit code, a stream nobody reads beside a live one, events
  and an output watch, a severed connection — and on a fake over a pipe
  (events before the reply, a cut line, missed, a core that stops reading, a
  hello nobody answers, a cancel racing its reply, a slow encoder). CI's check job installs
  release `setup.CoreVersion` names against its `checksums.txt`. Never start a core for a
  test any other way: one without its own `RC_SOCKET` and XDG folders reaches
  the person's. **A screen with its colours** (`screen.go`, tested on a
  recorded pair in `testdata/` and on a throwaway core): `Read` with format
  "vt" gives every row of the screen as text and SGR alone, each opening with
  a reset — the text a recorded herdr screen (format ansi) gave, rows apart by `\n`
  where the core's vt read puts `\r\n` — so `ScreenText` only leaves out the blank rows
  under the last one that shows anything, as the core does (a row of coloured
  spaces shows); the page's `parseAnsi` draws both the same span for span
  (`ansi.test.ts` reads the pair), and `timelapse.Plain` reads either. The
  core adapter's `PaneScreen` (Core 12) is `ScreenText` of a vt `Read`: what
  `/api/screen` and the timelapse recorder get on a core machine.
  **The adapter** (`adapter.go`, `api.go`, `snapshot.go`, `doc.go`, tested on
  paper in `snapshot_test.go` and on a throwaway core in `adapter_test.go`):
  `core.NewAdapter(client, shell, AdapterHooks{TransportError, SessionOf})` is a
  machine's core as `coreapi.API`, so the packages that read a machine keep
  the core's model. One unfiltered subscription keeps **a mirror in memory** —
  the live terminals of this machine (not a `machine/t7` of one the core
  added, its snapshot or its events, `local`) and the `remuda` document (`DocName`), read after subscribing, again
  on its `doc` event and after `missed` — so `SessionSnapshot` answers from
  memory, never a request (before the first fill it waits `firstFillWait`
  10 s for the core's first answer, a fill or a loss; once lost it answers
  why at once), and each event changes one
  terminal and is told to every open stream in the core's words (`mirror.apply`:
  `status` → `pane.agent_status_changed` with the status, `title`, `turn` and
  `foreground` → `pane.updated` — `pane.agent_detected` when the agent
  changed — `labels` → `pane.moved`, `size` and the document →
  `layout.updated`, `created` and `restarted` → `pane.created`, `finished`
  and `removed` → `pane.closed`, `lost` → `pane.exited`; a terminal lost or
  `restarted`, or found waiting for its new shell or holding another shell
  than before when the mirror fills again, is `restored` — the pane's
  `Restored` — until an agent takes it); a stream that falls `maxQueued` 4096
  behind ends with `events_lost`, as the core's does, and every stream ends when
  the subscription is lost, which is tried again 250 ms → 5 s apart (the
  machine hears `TransportError`). Each step is bounded (`bounded`: the
  setup and a document read `callWithin` 10 s, the subscription `quietFor`
  45 s — three heartbeats): a core that holds its connection open saying
  nothing has that very connection failed (never one dialled since), so the
  next attempt dials a new one and the stale mirror goes. A core without
  `output_watches` (older than remuda-v0.2.0, whose vt read came before it)
  is refused, `needs_update`, and nothing is read of it: the subscription,
  its document reads and every pane read go on a connection checked so
  (`checked`) — the subscription's own for the documents, so a snapshot and
  its document come from one core — never one the client dialled since. **The document** (`Document`): the
  workspaces in order, each `{id, label, folder, active_tab, tabs}`, a tab
  `{id, label, layout}`, its tree the dictionary's `LayoutNode` with a terminal's
  address as each pane's id; a terminal carries `remuda.space` /
  `remuda.tab` (`LabelSpace`, `LabelTab`). `mirror.snapshot` lays it out: a
  tab's terminals from its tree, then the ones labelled for it, a terminal
  labelled for a tab or workspace the document lacks in one of its own, an
  unlabelled terminal in a workspace of its own (`core-<address>`, named
  after its folder); a tab with no live terminal and a workspace with no tab
  are left out; a pane's id is its terminal's address and its `CreatedMs` the terminal's creation (`created_ms`), its
  size the terminal's grid, its `CWD` the shell's — the terminal's folder, moved
  whenever its own shell holds it (`followShell`) — and `ForegroundCWD` the
  foreground process's; a workspace carries the document's folder as
  `WorkspaceInfo.Folder` (never from the core), which `Snapshot.WorkspaceDir`
  reads before the panes; a tab's and workspace's status is its most
  pressing pane's; its `Worktree` is the document's (below). **Left empty**
  for now: `Focused`,
  `FocusedPaneID` / `FocusedTabID`, `Tokens` / `StateLabels` (a UI remuda
  does not read), `Scroll` (Core 25), `Label` of a pane; what reads them takes
  the plain-folder, no-focus path.
  **The agent** (`agentOf`): the foreground process when
  `coreapi.AgentProgram` names it (the one matcher, `internal/coreapi/agents.go`,
  which `preview` asks too: the program or the script an interpreter runs,
  past its flags, a Windows path and `.exe` too), none while the terminal's
  own shell holds it (`atPrompt`: a shell's own process in front, never a
  agent); when the foreground's argv names the agent, `paneOf` puts the words
  after the agent word into `PaneInfo.AgentArgs` (nil otherwise: an agent
  named only by OSC 7501 has none).
  terminal that `runsCommand` — its record's `literal`, or with none the
  `remuda.command` label — a scene pane's own command, whose `sh -c '…'`
  keeps itself in front all along and is no shell at its prompt that a tidy
  closes), else the app its active record names
  (`claude-code` → claude, `codex`, `gemini-cli` → gemini, `kimi`, any other
  app by its own name);
  `statusOf` takes the program's word as remuda-core reads it — `activeStatus`,
  the core's `status::active` (REM-95): the root record, else, before the
  root reports, a blocked child record, the first by key (Codex reports its
  startup questions — `startup/trust`, `startup/hooks`, `startup/update` —
  only so), a child at work or in error counting for nothing and a root
  always winning; every read of a terminal's word goes through it (the
  readiness, the first report's stamp, the look, the send), `error` read as
  done; the session
  comes through `SessionOf` (a `SessionLookup` of an `AgentProcess`: kind,
  the foreground's pid, its folder, and the terminal with `held`, the count
  of the moment its foreground last changed hands — back to the shell too —
  or the mirror took it in (a fill, a terminal made or given a new shell), one
  counter for every mirror, so a later process always counts higher, and
  `heldAt`, when that was here, which the process holding the pid when it is
  read must have begun by, and `Started`, the process's creation as a core
  advertising `foreground_started` tells it (`Foreground.StartedMS`, unix ms),
  which that process must have — remuda-core 0.2.2 (#12) — and `SinceBoot`,
  its start since boot on Linux as one advertising `foreground_since_boot`
  tells it (`Foreground.SinceBoot`: boot id, time namespace, ticks), which no
  step of the clock moves — remuda-core 0.2.3 (remuda-core #13, task #359),
  which the pin now carries, so a machine that takes it binds by the process's
  creation; a core that tells neither leaves 0 and nil, and the binding falls
  back on the sighting bound, which a step of the machine's clock on macOS or
  Windows can fool; nil,
  none), which a machine gives as its `processSessions`
  (`internal/machines/sessions.go`, tested on paper and on a throwaway core
  with a stand-in Claude Code keeping its session file in a temp HOME):
  `transcript.Reader.SessionsOf` for every Claude Code and Codex process the
  snapshots asked about, kept by the process, not its pid (`processKey`: the
  terminal, `held`, the pid — a pid given out again, in another
  terminal, to the agent that took the terminal next or found by another
  fill, never answers the session of the process before it; a pid is read
  only for its holder, the process counted later, and an answer is
  dropped when another took the pid while it was read), one script for all of them, a process new to it read
  at once and every answer again once `sessionsFresh` 30 s old (a `/clear` or
  `/resume` changes the session under the same pid), a failed read keeping
  the last answer (logged once an hour), a process nobody asked about for
  `sessionsForget` 2 min dropped; the snapshot reads only what was last
  found, never waiting — `Adapter.RereadSessions` (`AdapterHooks.Reread`,
  `processSessions.readNow`) reads them all again and waits, a read that
  failed counting as none (`readAt` apart from `triedAt`, which paces the
  background reads), for what is
  about to stop an agent and resume it (`restart.Reread`, under the pane's
  lock: a sleep's plan and each agent's exit, an update's restart), a read
  that fails refusing the step — and so does one that leaves any agent on the
  machine unverified (a clock or a boot that could not be read), whichever
  agent the step is about. Output watches go
  in **feeds** (`feeds.go`, tested on a fake: shared, closed with the last
  stream, opened again after, a rule edited leaving the other watches'
  feeds standing, and 120 feeds' 4,800 standing rows told as they open, all
  held: a stream holds `maxQueued` 4096 events plus every row its watches
  could tell at once, the sum of their `lines`): one core subscription per
  watch (its pane, what it looks for, its lines), filtered by a label no
  terminal carries (`outputOnly`), shared by every stream asking for that
  watch — the watcher's swap joins the feeds that stand and subscribes only
  the new watches, side by side (`opensAtOnce` 8), for as long as answers
  keep coming no more than `joinWithin` (a request's 10 s) apart — a far
  core's two hundred watches take many rounds — the adapter's Close cutting
  it short; the first refusal ends the join at once (an `invalid_regex`
  told before any other, so the watcher asks again without the person's
  watches), a refusal or the silence closing what did open, so the core never tells a
  kept watch's rows still on the screen as if new, nor misses one printed
  while the streams swap; a new watch's rows that stood are where things
  stood — its rows go out as
  `pane.output_matched` (a row's `pos`, its place in the terminal, so the same text at another place is another row),
  a `missed` there ending its streams with
  `events_lost` (the watcher subscribes again) and a row's `lost` count
  logged once a feed, a row it says stood before the watch began
  `Standing`; the core's refusals read as the dictionary's (`not_found` →
  `pane_not_found`, `invalid_regex`, `needs_update` → `invalid_request`).
  Reads: `PaneRead`, `PaneScreen` (`ScreenText` of a vt read), `PaneRecent`
  (a vt read too, as plain text down to the last row with text,
  `lastTextRows` — a row of coloured spaces shows on a screen but holds no
  text — its colours stripped, `withoutSGR`: a plain read with history scrolls a
  full-screen program with the wheel under the person's hands, the vt one
  never — such a program's history is its screen alone; at most 1000 rows,
  `truncated` past them; the terminal lens's find there searches xterm's own
  buffer and asks this only for what is older than it holds), each
  read only of a terminal the mirror holds, `PaneAtPrompt`
  and `PaneShellPID` (off the mirror's `foreground` and `pid`), `AgentGet`, and `AgentNow` — the agent straight from
  its core's `terminal.get`, never the mirror, for the activity's clear: its status and whether it left (not `live`,
  or its own shell at the prompt), `pane_not_found` for a terminal gone.
  **The actions** (Core 15, tested on coretest with a stand-in `claude`
  that reports through OSC 7501, `actions_test.go`, `input_test.go`):
  `places.go` — `WorkspaceCreate`, `TabCreate` / `TabCreateIn`, the
  renames, `WorkspaceClose`, `TabClose` — a workspace is made on the folder
  as the machine names it (`AdapterHooks.Canonical`, the machine's
  `pwd -P`, so a folder opened through a symlink is the same folder as its
  checkout and panes and the roster's `dir` and `folder` meet) — and
  `panes.go` — `PaneSplit`
  (`splitBeside`, half the room) and `PaneClose` (`withoutPane`; a tab goes
  with its last pane and a workspace with its last tab, as the core's) — run
  the machine's shell in a new terminal with the place's labels,
  `rm` (gone when its shell ends, as a core pane) and `keep` (a shell lost
  to a reboot or the core's own stop comes back as a new one in its
  folder, as the core restores its panes, its agent the restart memory's to
  bring back: "Resume after restart" and a wake start agents through the
  adapter as on the core; a sleep and an agent update's restart type the
  agent's own `/exit` or `/restart`, a prompt, so on a machine they need a
  core with `send_foreground`, 0.2.1, which the pin has — an older core
  refuses them (a sleep ends "did not stop"), and so does a pane kept across
  the core's own update from a holder older than that (`needs_update`, its
  words naming the fresh pane that takes it); `lifecycle_test.go` runs both
  on a throwaway core with the gate lifted; an exit or a kill stays final; a
  pane remuda started before it kept them, one carrying a workspace's
  label, is kept as the mirror fills, `keepOlder` through `Client.Keep`,
  one by one, a refused one asked again `keepTries` 10 times 250 ms → 5 s
  apart while it stands unkept, then at the next fill), and wait for the core's
  own news of it (`runShell`: the mirror alone puts terminals in it, so the
  pane answered is in the next snapshot and a reply never brings back a
  shell that ended meanwhile — one the core said went, `mirror.gone`, fails
  the start),
  and change the document through `editDoc`: read, change, write at the
  version read, made again on a `conflict` (another remuda's write) up to
  `docTries` 5, one at a time from this remuda (`docMu`), the mirror taking
  the written document at once; a document that is not remuda's is left as
  it is, the action refused; the doc write failing ends the terminal just
  made; a workspace or tab the snapshot shows that the document lacks (made
  of labels alone) is adopted into it (`adopt`, `adoptTab`); ids are
  `ws-` / `tab-` and `state.NewID`; closing ends the place's
  terminals side by side (`kill`, `killWithin` 15 s each, one already
  gone counting as gone), and a workspace leaves the document only when the
  document read at the write keeps no other tab of it and the mirror then
  holds no other terminal in it (`holds`), so a tab another request made
  meanwhile keeps its workspace, and a pane closed keeps its tab while the
  document's tree still places another pane (`dropPane`: a split another
  request wrote meanwhile). `input.go` — `AgentStartWith` types the agent's
  command line into the pane's shell at its prompt, as `AgentStart`
  runs it, the shell staying under the agent (`terminal.send`: pasted and
  Enter; quoted for the shell at the prompt, `commandLine`: POSIX, pwsh's
  `''`, Windows PowerShell 5.1's `''` with inner double quotes as `\"` —
  5.1 drops them on the way to a program — cmd's `""`, a plain word left
  bare; the command is `coreapi.AgentCommand`, the one agent table beside
  `AgentProgram`, every kind `sessions.Agents` offers, `cursor-agent` for
  cursor); a shell not at its prompt is `agent_pane_busy`, which
  `sessions.StartAgent` tries again; the start counts once something else
  holds the terminal, and fails when the shell is still at its prompt
  `startSeen` 10 s on; the name is the dictionary's alone (the core keeps none). **`AgentPrompt` goes
  only through a core that checks, as it types, that the agent is still
  in front** (`promptsNeed`: the hello feature `send_foreground`, Core 33;
  the agent's pid sent as `foreground`, checked by the core before the
  paste and again before its Enter; the
  look and the send both on the very connection that said so, a connection
  lost meanwhile failing the prompt rather than dialling a core that may
  not check): every
  other core refuses it as `invalid_request` "a prompt to an agent waits
  for a remuda-core that checks…" — an agent that left a moment before
  would have the prompt typed into its shell, which would run it — so no
  prompt reaches a core machine's agent before Core 33 (the tests lift the
  gate, `LiftPromptGate`). Through such a core it is `terminal.send` (the
  person's draft in the terminal waited for, `sendWithin` 75 s — shorter
  would cancel a prompt already typed; `StagePrompt` is the look and the
  send apart, so `sessions.Input` holds the pane's lock for the look alone
  and keys and answers pass a prompt the core holds, #329; one the core
  pasted and then left unsubmitted, the agent gone from the front or
  asking something before its Enter, keeps the core's `not_submitted` — the
  text may sit in the input line of whatever runs there,
  `sessions.ErrNotSubmitted` says to
  look at the terminal — and one through a terminal whose holder is older
  than the core (`needs_update`, nothing typed) is `invalid_request` with
  the core's words, that a terminal started since takes it):
  `agent_not_found` with no agent, `agent_not_ready` until it has reported
  a status since it took the terminal (`readyForPrompt`: the mirror stamps
  `agentAt` and `statusAt`, a report the foreground's next look comes
  after, within `foregroundLag` 3 s, being its first; one running before
  the mirror looked needs a status, a blocked child record counting) —
  **an agent that reports no status
  through OSC 7501 takes no prompt on a core machine** (Claude Code before
  2.1.325, and agents without it): the core reads no dialog off the screen,
  and an Enter typed into one could approve it — the core's `blocked` →
  `agent_blocked`, `unavailable` → `agent_not_ready`; right before the send
  the core's own view of the terminal is read (`terminal.get`) and must
  still show that agent with a status — a cleared one, as an agent leaving
  reports, gets nothing, one asking something, its root `blocked` or a
  blocked child record before the root reports, is `agent_blocked` at the
  look, nothing sent — and a send names the status it saw (`if`, a core
  whose `if` names idle and working alone — before Core 41's
  `send_if_any_status` — refusing done or error before it types: the
  person's message then goes without it and a prompt for the agent at
  rest is `invalid_request` in words of its own, so on such a core an
  update's restart, a sleep, a schedule, a booked continue and a tidy's
  `/compact` cannot reach an agent that reports done; never for a
  working one, whose turn may end as it goes;
  a `status_mismatch` — nothing typed — is read again, `sendTo`: the
  same agent in front under the same pid with a status gets one more
  send as it stands, at rest again after a short turn, or — the person's
  own message alone, `Submit`, and a pull request's hand-off at their
  press, `HandOff` — at work in a turn their draft started, which takes
  it as a message; a restart's exit, a sleep's, a schedule's or a first
  prompt is refused by an agent at work, at the look or there,
  `agent_working` — `sessions.ErrAgentWorking`, which a schedule skips
  quietly and the first prompts' loops wait out — and never goes to a
  turn; one read again and found asking something is `agent_blocked`,
  nothing sent again; anything else is `agent_left`,
  `sessions` saying `ErrNoAgent`; and a delivery tried again
  (`sessions.Delivery`: `FirstPrompt`, a task's and an arena lane's) is
  bound by its first sight of the agent — a refusal for its status
  included, before it has reported one — to that agent's pid, every later look
  refusing another as `agent_left` and every send naming it to the
  core's guard, so a prompt never reaches what replaced the agent); `PaneSendKeys` is
  `terminal.keys` with `now` (keys the person pressed); `PaneSendText` types
  bytes as they are into a terminal its shell holds — a command line remuda
  types into a shell it opened — through a `keep_size` attach of its own,
  since the core takes text only as a paste, as the terminal's automatic
  input (`Stream.WriteAutomatic`), starting no draft the core would hold a
  prompt back for; into a pane an agent holds it types nothing
  (`agent_pane_busy`: a person's typing there comes with the live terminal,
  and remuda's own would go ahead of the agent's next prompt); the bytes
  sessions sends for home, end,
  pageup, pagedown and delete (the core names none) go as the core's
  named keys, encoded for the program's keyboard modes (`keyBytes`).
  **Worktrees** (Core 20, `worktree.go`, tested on coretest with
  `shell.Local` in a HOME of the test's own and on paper,
  `worktree_parse_test.go`): the core knows no git, so the adapter runs it
  through the machine's shell (`NewAdapter`'s required `shell`, the machine
  itself; nil only in a test that makes no worktree). `WorktreeCreateAt` is
  `addScript` in the source workspace's folder, as `WorktreeCreate`
  — without a base a branch that exists checked out, else a new one from
  that folder's HEAD — but with a base the branch is new from it and git's
  `-b` refuses one that is there already (no branch of the person's taken
  over: an arena's lanes pass `HEAD`), in the path given or the core's place,
  `~/.herdr/worktrees/<main folder's name>/<text.Slug of the branch>` (the
  root `worktrees.Root` names, so those made before and after the move lie
  together and Tidy, Leftovers and the remove dialog stand), git's last line
  when it refuses (`text.LastLine`, 10 min at most), then a workspace on it
  labelled after its folder unless named. Nothing made is ever taken down
  again — whose a checkout is a moment later cannot be told: a worktree
  whose workspace did not open is named in the error (the New worktree
  dialog then finds it checked out and opens it), and after a refused add a
  checkout standing at the place that was free (a hook of the repository's
  failed after it, or another request made it meanwhile) is named as left; `WorktreeOpen` opens a workspace on
  a checkout, refusing a folder outside git, and answers one open on it
  already as the dictionary's `already_open` (`AlreadyOpen`, its pane in front,
  `frontPane`) from the mirror — the route's own look reads the watcher's
  snapshot, which may lag — one open at a time (`opening`), so two opens at
  once make one workspace. **The checkout a workspace is** — the core's
  `WorktreeInfo`: top, `git-common-dir` as `RepoKey`, the repository's main
  folder (`script.MainFolder`, the sweep's own rule) as `RepoRoot` and its
  name, linked when the git dir is not the common one (`probeFunc`,
  `script.ReadGit`, `--path-format=absolute`: git 2.31 and up;
  `parseCheckout`, spelt by `rpath`) — is read once when the workspace is
  made (`workspaceOn`, `checkoutOf`, 20 s; outside git or failed: none, the
  workspace made all the same) and kept in the document's workspace as
  `worktree`, so no snapshot asks git. A field of the document this build
  does not know — at its top, a workspace's or a tab's — is kept as read
  and written back (`kept`, `keep`, `put`), so an older remuda's rewrite
  drops nothing a newer one wrote there.
  **A scene's layout** (`layout.go`, tested on a throwaway core, a
  scene's capture laid out again in another folder too, and on a core with
  `run_literal` and `literal_record` a scene's pane command laid out as saved
  past a template of its program's name, a missing program refusing it, the
  shell a core restart gives it back at its prompt to a fresh adapter): `LayoutExport(tab)`
  is the document's tree of the tab — a pane whose terminal ended left out,
  one placed by its labels alone put to the right of the last — each pane's
  folder as the snapshot shows it now and its label; `LayoutApply` takes
  only a workspace or tab the document holds and starts every pane as the
  shell in its folder (else the workspace's), then writes the tree in one
  `doc.set` — a new tab, the one in front staying in front, or in place of a
  tab, whose old terminals end once the new tree stands. **A pane with a
  command of its own** (a scene captured on the core) starts its argv as it is,
  `terminal.run` with `literal` (`RunParams.Literal`), on a core whose hello
  lists `run_literal` and `literal_record` (`runsLiteral`, Core 35): no
  template of the program's name takes its place, no first message is sent,
  and a missing program fails the layout (`spawn_failed`); its record says
  `literal` (`Terminal.Literal`, a `*bool`: absent is not false) while it runs
  that command, so it never reads as a shell at its prompt, and the core sets
  it false when keep gives the pane its shell after a reboot, which then reads
  as one, its argv the same or not, to a remuda started afresh too. The
  layout also labels such a terminal `remuda.command` (`LabelCommand`), read
  only when the record says nothing of `literal` (a core rolled back below
  `literal_record` while the command runs, or one updated again after it,
  which keeps such a record without the field): the command is then never an idle
  shell, at worst the shell such a core gives the pane after a reboot stays
  taken for it (`runsCommand`). `Client.Run` sends `literal` only on a
  connection whose hello lists both (`needs_update` otherwise), since an older
  core ignores the field and may start that template, and one without the
  record would leave the command reading as a shell; such a core is refused a
  layout with a command before any pane starts (`invalid_request`): plain argv would run a
  template of that name, a `line` would let cmd expand `%VAR%`, a shell
  wrapper would hide a missing program. Every terminal of
  one apply carries the mark
  `remuda.layout=<id>`: a layout that fails ends every terminal so marked,
  those whose start never answered too (one that cannot be ended is said,
  and shows as a tab of its own); a write the core refused fails the layout,
  any other failed write is read back (`holdsTree`) — there, the layout
  stands; absent, it fails; unknown, its panes are left as they are and it
  says so. A workspace or tab closed while the panes started is not brought
  back (the write finds the target in the document as it reads then, or
  refuses), and `WorkspaceClose` / `TabClose` end, after their own
  write, every terminal still labelled for what they closed, so a layout or
  a tab made meanwhile goes with it. The document keeps no pane's
  environment; the tree is taken as scenes' `checkLayout` passed it, only one
  with no pane refused (`invalid_request`).
  The watcher paces the snapshot an event asks for (`internal/watch`):
  `eventDebounce` 150 ms for the rest of its burst, never closer than
  `localGap` 500 ms / `remoteGap` 1 s to the last — the pace a client that
  must ask for one needs. A client whose snapshot is its own
  (`SnapshotFromMemory`, which the adapter answers) waits only
  `memoryDebounce` 10 ms and no gap: the snapshot is a build of the mirror,
  not a request.
  **The live terminals** (`viewers.go`, tested on a throwaway core:
  `viewers_test.go`): `core.NewTerminals(client)` is a core machine's
  `coreapi.Terminals`; `Open` attaches one viewer of its own (`AttachParams`:
  the grid, `KeepSize` for a viewer in keep mode, `Observe` for a viewer
  link, `ResizeNotifications` for either, the grid by the core's `ValidSize`,
  `History` up to `attachHistory` 2000 rows — as many as the page's xterm
  keeps — so its first paint carries the rows above the screen and the find
  reads them in the page; a core on 0.2.4 cuts the history of a first paint
  past its 4 MiB stream queue to the newest rows that fit (Core 38), so the
  screen and the state arrive with it — though a screen alone past that queue
  is dropped whole, as an older core drops any paint that size (a richly
  coloured history can weigh that), and the viewer would stay blank for good
  or be handed the program's next output with no screen under it: a viewer
  whose first bytes do not begin as a paint (`paintStart`, CAN) or have not
  come within `firstPaintWithin` 3 s attaches again with its screen alone —
  before the first leaves, else the terminal would take the core's own grid
  between the two and its program a resize),
  so each gets the core's first paint, any number share a terminal with no
  refusal and no repaint through a resize, a phone keeping the size or a
  link watching never sizes the desk's, and the core answers the
  terminal's queries itself and strips them (no `queries.go`; xterm sees
  none to answer, so what a page sends is a person's and goes as DATA);
  a keep-size or watching viewer is handed each grid the core announces in
  order with the bytes, an `Out` of its own ahead of the paint drawn at it —
  never a sequence in the bytes, which the program could print itself (the
  socket sends it as a text frame `{"type":"grid","cols","rows"}`, never
  merged with bytes across it; every HTTP read carries the grid its bytes are
  drawn at, `X-Remuda-Grid: <cols>x<rows>`, a grid that comes after some
  bytes ending the read and opening the next, so a read lost on the way
  loses no grid, and on remuda-core the page drops a stream whose read
  failed for a fresh one (`transport.ts`, `freshOnLoss`), whose first paint
  draws an idle screen again — the first paint carries the screen and its
  history; the engine sizes its grid by it, see "Terminal size modes" in `web/src/features/terminal/CLAUDE.md`);
  a goroutine hands the stream's bytes to the viewer and reads no further
  while the viewer has not taken them, so the core's credit waits and it
  repaints a viewer gone 4 MB behind; the bytes close with the program,
  the stream or the viewer; the core ignores what a watcher types (the
  page sends none, `handlePaneWS` drops it); `Viewers` counts the
  person's open ones, never a link's, so a TV watching never silences a
  push.
- `Adapter.AgentExit(target, text, within)` is the idle sleep's one exit: the same look as `StagePrompt`, then a
  single `terminal.send` under `within` and never a second send after `status_mismatch`; a context deadline
  withdraws a send the core holds for a person's fresh draft. `Client.Send` takes an optional `foreground` pid, named
  by `AgentStartWith` on a core with `send_foreground`, so a start is refused rather than pasted into a program that
  took the terminal meanwhile.
