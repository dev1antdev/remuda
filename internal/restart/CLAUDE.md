# internal/restart

- **Chats restart only when the person asks** (`internal/restart`). An
  agent update never restarts chats: the "Restart <agent> chats" row
  (`what = restart-<kind>`, `Restarter.Now`) and the single chat's restart
  (`Restarter.Pane`) are the only ones, and `Restart.Kinds` knows the four
  agents whose chats it can restart (Claude Code, Codex, Gemini CLI, Kimi
  Code) — OpenCode is an agent `health.Agents` reads and `updates.Plan`
  updates, with no restart of its chats. **Claude Code restarts in
  place**: `AgentPrompt` with its own `/restart` (2.1.312, behind a flag
  of Claude Code's own, so not every build has it), which starts the
  installed version on the same session in the same process slot — the core
  sees no change at all, the status and the session id stand — so the
  outcome is read off the pane's screen (`inplace.go`, tested): `Outcome`
  looks past the command's newest echo (`Echoes` counted before it was
  sent, so an older one does not count) for "Session resumed", for
  "Unknown slash command" or "isn't available" (no such command here →
  the exit and resume below), or for a "Can't restart…" line (reported,
  the pane left as it is), `Version` the banner's version for the log;
  nothing within `inPlaceWait` is reported too. The others, and a Claude
  Code without the command, leave and come back: `AgentPrompt` with the
  agent's own `/exit` (Ctrl-C twice if it lingers), a wait for the shell
  prompt, then `AgentStartWith` with `--resume <session id>` (`codex resume`,
  `gemini --resume`, `kimi --session`) from the snapshot's `agent_session`,
  the model and the launch arguments `LaunchOf` reads off the live pane
  (`sessions.Relaunch`; the deny setting is carried verbatim in its
  `--settings`), then `Confirm` (one look `ConfirmWithin` 3 s later: the pane
  still runs that kind of agent and, once its session is read, the expected
  one; `*OtherSession` when another conversation came up); the pane is at
  rest by then and what
  it is sent next is the person's (a booked "continue" too). Idle/done chats
  go at once; working/blocked/unknown ones are booked and restarted after
  the watcher sees them settle (`events.PaneStatus` → `Restarter.OnStatus`,
  a 25 s timer, then its own job via `Restarter.Later`). A booking is kept
  in `<state>/restart-bookings.json` (`Restarter.Open`), so a restart
  booked just before remuda's own restart is not lost: the next start arms
  it from the machine's first snapshot once the chat is settled
  (`Restarter.OnSnapshot`). A pane without a session id
  is left alone; a pane that closes with its agent is reported. `what =
  restart-<kind>` runs the restart alone. A restart holds the pane
  (`sessions.Input.Hold`: the pane's prompts' lock, then its typing lock,
  as a prompt takes them, so a prompt remuda-core holds for a draft goes
  first and none goes after) from the exit to the resumed agent (nothing
  else lands in the bare shell in between), a booking is tied to the session id it was
  made for, and a settled chat waits 25 s more (any change in between
  calls it off) because the person is likely reading or typing right
  then. This is the one place remuda types text the person did not
  compose, and only because they pressed Run on an update or a restart.
  **One chat by hand**:
  `Restarter.Pane(mc, paneID, say)` is the same leave-and-resume for a
  single pane, behind `POST /api/panes/restart {machine, pane}` →
  `updates.Service.RestartPane` → a job (`GET /api/jobs/{id}`); the
  workspace's ⋯ menu ("Restart Claude Code on its session…", the active
  tab's agent pane) and the palette offer it behind a confirm, and
  `features/updates/restartPane.ts` follows the job with toasts.
  `restart.Resumable(pane)` is the one check — refused for a shell, an
  agent the table does not know, no session id, a question open
  (`/exit` typed into a menu is wrong) or an agent still working (a
  restart by hand is never booked for later: the person asks again once
  it has settled, or sends Esc) — run on the watcher's snapshot before
  the job starts (a 400 with the reason) and on a fresh look inside it;
  a pane restarted within the last two minutes is refused too.
  **The chats a reboot stops** (restart/recover.go, tested): the core
  restores the workspaces and panes after a reboot, every pane a bare
  shell. `restart.Memory` (`Restarter.Memory`, `OpenMemory(dir)`) hears
  every `events.Snapshot` (`Restarter.Observe`) and keeps, per
  machine|pane, the agent kind, session id, folder and title of every
  agent pane with a session in `<state>/chats.json` (written on change;
  `Ran` the agent's own folder when it is not its pane's, since remuda-core
  gives a lost shell back where the program that held the terminal last
  stood, either folder counting as the chat's, and the resume's check
  judging the folder the shell stands in;
  on a remuda-core machine only Claude Code's and Codex's, the sessions
  read off a process there being theirs alone);
  a remembered pane that is a bare shell in the same folder counts as
  *stopped* only when the change was not watched happening — the
  snapshot's `First` flag, set by the watcher on a machine's first
  snapshot and on the first after its polls failed, or the pane's
  `Restored` on a remuda-core machine, whose shell the core gave a new
  one while remuda watched (see `internal/core/CLAUDE.md`, Core 21) — and is forgotten
  when the person left the agent themselves, moved the shell elsewhere
  or closed the pane; a pane `Memory.Asleep` names (`sleep.Store.Holds`: a
  workspace the person put to sleep, its agents left at their word and
  the sleep's to wake — neither stopped by a reboot nor closed). The
  roster carries `machine.stopped [{pane, agent, title, dir, command, bare,
  warning, from}]` (`stoppedOf`: the folder, `command` = `ResumeLine(kind,
  session, launch)`, `bare` = `Resume(kind, session)` and `warning` =
  `NotCarried(kind, launch)`; a restricted caller's roster gets `command` =
  `bare`, never arguments) and
  `machine.resuming` while a recovery runs there (`Restarter.Recovering`,
  one at a time per machine, `claimRecovery`): the ⓘ's first concern
  ("2 chats stopped with the reboot: Claude Code in api, Codex in web",
  `features/roster/stopped.ts`, tested) with a **Resume…** button, and one
  toast per machine and episode (`episodeKey`, pref `recover.seen`, the
  last eight dismissed, none while resuming) with the same button; both
  open **Resume after restart** (dialog kind `resume-after-restart`,
  `features/sleep/ResumeDialog.tsx`, after Orca's hibernate mod — the
  palette's "Resume after restart on <machine>…" too): a row per chat
  with a tick (all ticked), its agent's logo and name, "workspace ·
  machine", and the exact command in mono (`commandLine` in
  `features/sleep/resume.ts`, tested: `cd <dir> && claude --resume <id>`,
  the folder and the arguments left out under the screen-sharing mode, where
  `bare` stands), a warn `Notice` under a row whose `warning` says what the
  resume leaves out, the switch
  **Resume automatically next time**, then Not now, Resume N (only while
  some but not every chat is ticked, `someLabel`) and Resume all; any
  other close is Not now (the episode marked seen). Resume is
  `POST /api/panes/recover {machine, panes}` (none for every one,
  `Restarter.Picked`) → `updates.Service.RecoverChats` →
  a job (`features/updates/recover.ts` follows it with toasts; the log
  under the machine's recent jobs) running `Restarter.Recover`: each
  pane under its lock, a fresh look — gone, another agent, the shell in
  another folder, the agent back already by hand — then the folder
  (`Machine.ResolvePath`) and, for Claude Code, the session file
  (`Transcripts.ResolveSession`, which finds the file an accepted process
  read even after its agent stopped and remuda restarted) checked (`CanResume`, which the wake
  shares), then `AgentStartWith` with the
  kind's resume arguments under a name of the pane's own; a start that
  fails leaves the pane on the list, a pane that will not come back is
  forgotten; a feed row (kind `recover`) says what came back. Nothing
  starts by itself — unless the person switched on "Resume
  automatically next time" (`sleep.Settings.ResumeAutomatically`, in the
  dialog and in Settings, off by default): then `Memory.OnStopped`,
  heard outside the memory's lock whenever a machine's stopped list
  gains a pane, starts `updates.Service.AutoRecoverChats` →
  `Restarter.AutoRecover` by itself (wired in `internal/app/sleep.go`),
  its feed row "N chats resumed by itself after the reboot on X".
  **herdr's agents carry on in remuda-core** (restart/recover.go,
  `fromherdr_test.go`; Core 26d): `Memory.Core` (`fleet.Core`) says the
  fleet is on remuda-core, and every chat remembered there is marked
  `core` in chats.json; one without the mark whose pane the core's
  snapshot lacks — herdr's, from before the move — goes into the
  machine's stopped list `from: "herdr"` (`herdrStopped`), never into
  closed.json, once by its key however often remuda restarts, until an
  agent of the core is on its session (then forgotten); `gained` leaves it
  out, so neither `OnStopped` nor "Resume automatically next time" ever
  starts one (`Rebooted`, which `AutoRecoverChats` and `AutoRecover` keep
  to). A workspace that slept in herdr stays in asleep.json — so a remuda
  put back on herdr finds it asleep — and its agents are listed the same
  way (`Memory.Sleepers` = `sleep.Store.SleptInHerdr`, the records without
  the sleep's own `core` mark), each taken off there once dealt with or
  found on its session in the core (`Memory.Woken` = `sleep.Store.Woke`).
  Resume of one is refused while herdr's server answers on the machine
  (`Restarter.MayCarryOn` → `*HerdrRunning`, a 409 `{herdr: true}` from
  `POST /api/panes/recover`, asked again inside the job; `Restarter.Serving`
  is `herdrollback.Serving` over the machine's shell, through the herdr remuda
  reached there, `Machine.MovedHerdr` — this machine's, which the app hands
  `Manager.SetMovedHerdr("", coreapi.SocketPath())`: no binary of its own (the
  look falls back to `herdr` on PATH) and herdr's default socket — a
  remote's `herdr_bin` and
  `remote_socket`, else the socket remuda dials there (`herdrSocket`, which
  the herdr connect shares, kept at every connect on the core too: herdr's
  default under `%APPDATA%` on a Windows PC, wherever the profile keeps
  it, else under the home), so the ssh environment's `HERDR_SOCKET_PATH`
  never picks another herdr —
  else herdr found as the probe finds it
  (`script.HerdrBin`) on its own socket, `internal/herdrollback/serving.go`,
  tested on `shell.Fake` and in sh on a stand-in at an explicit path:
  only herdr's own "status: running" or "status: not running" counts, a
  binary that would not run or any other answer being an error, never a
  server stopped); else `carryOn`: a session this run started already
  counts as back, then `CanResume` in the folder the agent ran in
  (`Ran`, else its pane's), then `startOnSession` (which the reopen of a
  closed agent shares: a look, so an agent started a moment ago is one of
  those read, the agents' sessions read again, `Reread`, a fresh
  snapshot, a pane already on the session answered as back, else
  `sessions.StartIn` with the kind's resume arguments), a tab of the
  workspace on the folder, else a new workspace named as herdr's was, so
  the agents of one herdr workspace in one folder become tabs of one; the
  record is forgotten once dealt with, a start that failed — or sessions
  that could not be read again — keeps it listed. **What the machine could
  not say forgets nothing**: `CanResume` (`Machine.Stat`, which keeps
  `os.ErrNotExist` apart from a machine that could not be asked and from
  a path behind a folder the user may not search — the remote stat
  script's `unreadable`, a link followed to its target's way, and links
  more than eight deep or unread, a loop of links, any failure whose
  message does not end ": No such file or directory" too, `missing` kept
  for a path known not there,
  tested in
  `machines/stat_test.go` — and
  `sessionFileExists`) wraps `ErrUnasked` for a look that failed, and the
  reboot's resume, the carry-on and the wake keep that chat listed or
  asleep instead of forgetting it; every chat a run did not bring back —
  failed or forgotten — is named in the job's error (`notBack`).
  `POST /api/machines/{id}/herdr/stop` (`internal/server/recover.go`, the
  person's only — a viewer link and an agent key get a 403,
  `internal/auth/herdrstop_test.go`; refused on a scratch instance,
  `app.Options.HerdrStops`, on a machine still on herdr, and on the page's
  own host under `-server`, whose `Ready` says so) is `herdrollback.StopServing`:
  herdr's own `server stop` on that same herdr, then herdr's word that it
  is down waited for — anything short of it an error — herdr left
  installed. The page: the ⓘ and the toast
  say "2 agents from herdr on GOG can carry on" (`herdrWords`,
  `concernWords`, `countWords` — the palette row's hint too — and
  `toastWords` in `features/roster/stopped.ts`, tested; the job's title
  and command say it as well, `updates.recoverChats`);
  Resume after restart marks each such row "from herdr" and says where
  they come back, and leaves a Gemini CLI or Kimi Code from herdr
  unticked, saying why (`unseen`, `firstPicks` in
  `features/sleep/resume.ts`, tested): on remuda-core only Claude Code's
  and Codex's sessions are read off their process, so remuda cannot see
  one of theirs resumed by hand — the memory keeps it listed and Resume
  all would start it twice. A refusal keeps the dialog open with a warn notice and
  **Stop herdr's server on X…**, whose confirm says all agents still
  running in herdr there stop and herdr stays installed (`askStopHerdr` in
  `features/updates/recover.ts`); Resume is pressed again after it. The
  e2e display suite dresses one such agent among the stopped chats.
  **The agents whose panes went away** (restart/closed.go, tested): the
  same memory notes, when a remembered agent pane is gone from its
  machine's snapshot — its tab or workspace closed, through remuda or
  anywhere — a `Closed` entry (agent, session, folder, the pane's title,
  its workspace's name and its tab's own name, read off the last
  snapshot that showed it, `paneFace`), newest first, once per session,
  the last `ClosedKeep` (20) per machine in `<state>/closed.json`; never a
  pane that came back as a shell (that is the reboot's list), dropped
  with its machine. `GET /api/closed` lists every machine's, less the
  ones whose session a pane runs again; `POST /api/closed/reopen
  {machine, id}` → `Restarter.Reopen`: the folder and, for Claude Code,
  the session file checked, a pane already running that session answered
  as `open_already` (and the entry dropped), else `sessions.StartIn` with
  the kind's resume arguments — a tab of the workspace on that folder
  (named as the closed tab was), or a new workspace on it — the entry
  dropped once the agent is back; one reopen of an entry at a time
  (`ErrReopening`, a 409: a double click starts one agent), the entry
  looked up again once claimed. **The launch and warnings** (restart/launch.go,
  tested): `LaunchOf(pane, answered)` is `sessions.Relaunch` of the pane's
  `AgentArgs` with the model as last used — `answered` is the meter's model of
  that very session (`usage.Tracker.Answered`); when it differs from argv's
  model (`sameModel`: canonical ids equal; the family aliases `opus`, `sonnet`,
  `haiku` match their family; any other alias is the same model) the model is
  the meter's and `StartedOn` keeps the argv one, `Switched` says so.
  `NotCarried` names what is left out (flag names only; "its model and
  arguments were not recorded" when `Launch` is nil); `ResumeLine` is the
  command for the person's job log; `Confirm` is the post-start look.
  `Chat.Launch` (`chats.json`) and `Closed.Launch` (`closed.json`) persist it,
  a chat keeping its `Launch` when one snapshot's foreground is unknown for
  the same kind and session, and `sameChat` comparing by value. Every resume
  start is confirmed: a failure keeps the chat listed or asleep and the closed
  entry, never a retry without options. While a reboot's or herdr's chat is
  started the memory holds it (`trying`: no snapshot forgets it, takes it off
  the list or wakes its herdr sleeper); released `back` false, the shell grace
  has run out, so a bare shell there is listed again at once. **Displaced**
  (D9): `*OtherSession`, or the "back already" look reading another session,
  puts the conversation into the closed list (`displace`: the write first, the
  entry in memory only after it succeeded; the folder is the agent's own,
  `cmp.Or(Ran, Dir)` / `cmp.Or(ForegroundCWD, Dir)`), off the stopped list,
  with `Resume` bare in the job and Activity. A warning goes in the job log
  (`  ! not carried: …`), in one `recover` Activity row per run that left
  something out (title "N without all of their options"), and a `Closed`
  reopen with a warning writes one too. The page (`features/reopen/`:
  `closed.ts` tested — `closedTitle`, `closedWhere`, `justClosed`,
  `offerWords`, `reopenKeyAsked`; `offer.ts`, `ReopenDialog.tsx`,
  `useReopenKey.ts`): after a tab or workspace closed through the page,
  `offerReopen` finds its agents on the list (the watcher notes them
  within a snapshot or two) and a toast "Closed … · Reopen" stands for
  ten seconds (store field `closedOffer`); the palette's "Reopen a closed
  agent…" and **Alt+Z** (by key code: ⌘⇧T is the browser's own; never
  over the terminal or a dialog, nor a field on a Mac) open the dialog
  kind `reopen`, the list newest first, ↑ ↓ and Enter or a click to
  reopen, the new pane selected; never for a viewer.
  **The leave** (restart/leave.go, tested): `Leave(client, pane, kind,
  typed, say)` is the agent's own exit through `AgentPrompt`, twelve
  looks `LeavePoll` (1 s) apart for the shell under it, Ctrl-C twice and
  eight more when it lingers, answering `Left` — shell, gone (the pane
  closed with it), still, other, unseen; `swap` and the sleep share it.
- `LeaveOnce(client, pane, kind, typed)` (`leave.go`, tested in `leave_once_test.go`): the idle sleep's exit, one
  `Adapter.AgentExit` under `ExitWithin` (10 s) and `waitShell`; no keys, no second send after `status_mismatch`,
  no retry; a client without `AgentExit` refuses before typing. `Leave` is unchanged.
