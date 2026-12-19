# internal/machines

- `internal/machines/` — the multi-PC registry: `manager.go` (the
  registry), `machine.go` (one machine: its state, the ssh master, the core
  client, port forwards), `herdr.go` (`MovedHerdr`: the herdr a moved machine
  came from, for the stop at the person's press), `files.go` (the file
  viewer's reads and the one write), `shell.go` (a `Machine` is a
  `shell.Host`: `Run` / `Stream` here through `sh -c` or over the master,
  `PutFile` writes a file whole there, the way a teleport's archive
  arrives, and `Canonical` names a folder the way that machine does —
  `cd -P … && pwd -P`, `cygpath -w` on a Windows PC, the folder as given
  when it cannot be reached — which the documents on its core, the
  triggers, the repository settings and a schedule's folder are keyed by);
  `Machine.Transcripts` is a `transcript.Reader`; `Manager.Ready(id)` is the
  machine with its client and its terminals, or the error of `Get` or of
  `Machine.Ready()` — the one lookup `internal/app`'s closures use, in place
  of a `Get` then a `Ready` of their own. `local` is always present,
  named "This Mac · <host>" on a Mac and "This machine · <host>" on
  anything else (`localLabel`, tested) until the person renames it.
  **Server mode** (`remuda -server`, `Manager.SetServer`, tested): the
  host serves the page only and is no machine of the fleet — `List`
  leaves it out, so the roster's `machines`, the watcher (no local poll),
  the search, the usage,
  teleport's targets and the budgets' hosts never see
  it — nor the mirror, the timelapse recorder, the triggers, the
  subagents' counts or the retirements' look, which go by the watcher's
  snapshots and that list, and its Claude Code sign-in is neither read
  nor warned of (`readLogin`, `signinWarnings` in `internal/app`) —
  while `All` (the vitals collector, `Close`) still has it; its
  `Ready()` is `ErrServerHost`, so a route naming it says why; the app
  neither needs nor starts a core of its own (it never looks for one now),
  places no door for its own agents (the remotes still get theirs), and
  `/api/health` answers `server: true` with no core. The roster
  carries the host as `server {id, label, health}`; the page's
  `useRoster()` gives it as `server` (a machine with no workspaces,
  `hostMachine` in `features/roster/server.ts`, tested) and `host` (the
  machine serving the page, the fleet's local one or the server), which
  the release toast and panel use; the empty states say how to add a
  machine (`NO_MACHINES`) and a start button picks the first connected
  machine (`startOn`). `remuda setup -server [-host H]` installs no
  core and writes `-server` into the service unit (`REMUDA_SERVER=1`
  to `install-service.sh`, tested on its stand-ins); since setup leaves
  a remuda already on the host in place, the script first asks the
  binary (`remuda -server -version`) and refuses, the running service
  untouched, one older than the flag — its unit would exit at once,
  over and over. A herdr already there is left installed and running.
  The host is offered its own release alone (`serverHostOnly` in
  `updates.Available`, tested): remuda-core, an agent or the agents' MCP
  there serve no workspace; the Server place lists the release, the disk
  and the body alone (`hostConcerns`, tested).
  **Remotes are the ones setup added**: `SyncHerdr` used to read the old
  runtime's own `machine list --json` and add them under its id, and that
  read is gone (Core 26e: no binary of the old runtime is found, so the
  watcher's call returns
  without running anything). The machines live in `machines.json`, added by
  `remuda setup -host` or **+ PC**, and are removed from the page. A name of the user's own
  for any machine (the local one too) lives in `labels.json` and shows
  through `Machine.Label()` everywhere (`Cfg.Label` stays what the
  registry said); `PATCH /api/machines/{id} {label}` sets it, empty goes
  back. The sidebar's per-machine ⋯ menu (`MachineMenu`) has Rename, Move
  up and Move down, Copy
  SSH host (through `copyText`, so a plain-http address copies too, and a
  toast) and, for a manually added one, Remove. **The machines stand in
  the person's order** (`order.go`, tested): `Manager.SetOrder(ids)` keeps
  the ids as they were dragged in `order.json` in the state dir — each one
  the registry has, each once, at most `maxPlaced` 256 — and `List` (the
  roster, and with it the sidebar, the palette and every pick of
  a machine, on every device) names them first in that order, a machine
  the order does not name after them as it arrived (`arranged`), a machine
  gone and back keeping its place; `All` keeps the arrival's. `PUT
  /api/machines/order {ids}` (the person's only; 400 for a machine the
  registry lacks or one named twice), the roster moved after. On the page
  (`features/roster/useMachineOrder.ts` from the Sidebar, `machineOrder.ts`
  the pure part, tested: `movedBeside`, `stepped`, `inOrder`, `dropMark`,
  `lowerHalf`) a machine is dragged by its head — a grip shows there under
  the pointer, the sign of it and where a drag starts in Firefox, which
  starts none on a button — and dropped on another machine's block: its
  upper half takes it before that machine, its lower half after, a line of
  the accent showing where, the dragged block dimmed; the new order shows
  at once and stands until the roster lists it; a finger and the keyboard
  have the menu's Move up and Move down; with one machine, or for a
  viewer, nothing drags. **On remuda-core** (tested on a throwaway core):
  `NewManager` reaches every machine
  through remuda-core instead of herdr — the local one through a
  `remuda-core connect` of this remuda's own (`dialLocalCore`: `remuda-core`,
  PATH first, under this process's environment, so `RC_SESSION`, `RC_SOCKET`
  and the XDG folders aim a scratch instance at a throwaway core), a remote
  one through the same over its master
  (`remoteCoreDialer`: `DialExec`, one connection that stays, one of the
  master's places for RPC) once the probe found the binary (`coreLookup`
  over `script.CoreBin`, the lookup the vitals share: `~/.local/bin/
  remuda-core`, or `remuda-core.exe` with its ConPTY beside it; none is
  `errNoCore`, naming Updates' Install remuda-core and `remuda core -host H
  install`) and it answered a hello; `rc connect` starts a core where none
  runs. **A remote whose core is missing or not answering stays connected**
  (`noCore`, tested over an `ssh` stand-in and a throwaway core in
  `core_missing_test.go`): the master is kept, so its scripts, the vitals
  and Updates' Install remuda-core reach it and every check of
  `StateConnected` counts it, while `Ready` answers that reason with no
  client (`NoCoreError`) — the watcher's snapshot error, so the roster shows the machine
  in error with those words and no workspace, `reached` beside it (its
  master is up: the page offers no Wake up, `wake.ts`), and the queue and
  the placer start nothing there (`runsAgents` in `internal/app/queue.go`:
  `Ready` without an error, tested) — and `RetryCore` looks for
  the core again over the same master (of two looks at once, the second
  to find it lets its link go): from `Ready` every 15 s and at once on
  every `events.JobDone` of the
  machine (`internal/app`), a lookup that fails asking `transportError`
  whether the master is gone; once it follows the core it tells the
  manager's `OnState` the machine is connected, and every such move —
  a remote connected or back, or following a core installed there by hand
  — has the app read its vitals again. A remote's ⓘ says "remuda-core is
  not installed" first, bad, with Install opening that Updates row
  (`concerns.ts`, while the vitals read no `remuda_core`; Updates says why
  when the row is not offered). A Windows PC is reached the same way, and the
  Windows CI job proves it over the runner's own ssh (a person's PC is Core
  19's). The machine's `coreapi.API` is then the core
  adapter (`coreLink`: the client and `core.NewAdapter`, lent the machine
  as its shell for git, its transport
  errors heard by `transportError`, closed off the adapter's goroutine by
  `fail` and `Close`, and the manager's `Close` waits for that stop, so
  nothing dials a core once it has answered), its terminals are `core.Terminals` (every viewer
  an attach of its own, see `internal/core/CLAUDE.md`), and it has no bridge on
  Windows. Nothing of herdr's is offered there at all (Core 26k): its
  update, hooks, integrations, plugins and a restart of its server are gone
  from the page and from `internal/updates`, since herdr's agents on such a
  machine are not the ones this remuda sees. For the
  same reason every checkout write holds back as while an agent works
  there — the Git and Changes lenses, a pull, an undo, a worktree removed
  the writes into a checkout the Git and Changes lenses, a pull and an undo
  make wait while herdr's server still runs on that very machine
  (`holderOf` in `internal/app/holders.go`; the `heldByHerdr` refusal
  on leftovers, a move and a worktree's tidy on close) — its agents there
  are not the ones this remuda sees, and the move is pressed machine by
  machine (Stop herdr's server), after which the reason goes with the
  server (Core 26e). The wait is asked at the moment of the write, not read
  from a cache: `herdrollback.Serving` on that machine, on the endpoint the stop
  uses (`Machine.MovedHerdr`, so `HERDR_SOCKET_PATH` before the default
  session's, and a remote's `remote_socket`), answered running, stopped or
  none — anything else holds, and a herdr started again holds anew, since
  nothing is remembered; the removal itself asks — `worktrees.Tidy` holds a
  worktree on a machine whose herdr still runs, so a workspace's close, a
  leftover and a schedule's tidy are all held alike, and a server started
  mid-scan loses nothing already taken down; a move asks once at its
  acceptance and again before each landing, the full-bundle retry too
  (`teleport.Move.BeforeLand`); a lens's look says only what the agents this
  remuda sees are doing (`gitstage.Advisory`); leftover
  worktrees are listed and removed, and work is moved; a new
  worktree is made there by the core adapter (Core 20), as herdr's
  worktree.create made one — and a page-only host (`-server`) starts no
  core of its own. An exec connection keeps
  its stdin and asks for no terminal whatever the host's ssh config says
  (`DialExec` is a script's session). `OnCore` is the
  roster's machine `core`, where the ⓘ says a Claude Code older than
  `CORE_STATUS_CLAUDE` 2.1.325 tells remuda-core no status (`concerns.ts`).
  Each remote connects in the background: dial master → one script reads
  `$HOME` and the system and finds remuda-core's binary (incl.
  `~/.local/bin`, `probe.go`) → `remuda-core connect` over the master, its
  hello → **the door**
  (`door.go`, in a goroutine, once per connection): this remuda's port
  forwarded back to `DoorPort` 7318 on the machine's loopback or, when
  the machine's sshd refused that `doorPortAsks` times (after this
  remuda's own restart it holds 7318 a moment for the connection that
  just ended), to a port it picks (`doorForward`: a connection the network
  lost holds 7318 for hours, sshd not noticing, and a request to it hangs),
  and `DoorScript` placing `agent-key` (the machine's agent key, bound to the machine id, on
  stdin, never on a command line, kept on the `Machine` so a reconnect
  places the same one while it still passes; `Machine.DoorKey()` is the key this registration holds, the only one a
  remote's progress write is accepted with, and a machine added again under the same id is another value with none) and `agent-url`
  (`http://127.0.0.1:<that port>`), each replaced whole, in the machine's
  state dir, 0600 — the files `remuda mcp` reads there.
  **Cockpits sharing a machine**: the script looks and places under one
  lock (`agent-door.lock.<half minute>`, this one and the next, none taken
  while one of now or of the next `doorLockAhead` half minutes stands; a
  dead script's lapse or, dated further ahead, count for nothing, placing
  is asked again long enough to outwait them, `doorPlaceTries`; each run
  marks its locks and places nothing once they are no longer its own, and on
  its way out releases only the marks it still holds) and
  answers `placed`, `taken` or `busy`. A door that answers `/api/health` — asked straight, past any
  proxy; one nobody could ask counts — stays against a door that would
  move, and one on a port of its own (`agent-door-moved` names it, so a
  cockpit on the machine itself, whose `agent-url` is its own `-addr`, is
  none) stays against 7318 too; a forward no door came of, for whatever
  reason, is cancelled (`CancelForwardBack`), and one a reused master still
  holds on a picked port goes first. A `Conn` reaches the host's master of
  the moment, so every step runs under `doorMu` while its connection is
  the machine's, the next connection's first step waiting for it. `Door{LocalPort, Key}`
  is the manager's, given by `internal/app`; a step that failed is asked
  again while the connection stands (`trySoon`, a minute, placing longer),
  then a sshd that forbids the forward is a
  log line, not a failure of the connection. **One connection carries it
  all** (Core 26i): a machine is reached by one `remuda-core connect` exec
  over the master, its RPC, its event subscriptions and its terminals
  multiplexed inside it (the `nc -U` transport and the forwarded socket went with the old
  runtime's client). The watcher's event
  stream rides that same connection, as one long-lived `DialExec`:
  session of the master for as long as it stands (one of its places for RPC),
  its dial deadline cleared
  once the core answered (`sshx/exec_stream_test.go`), swapped for the next
  one only after it closed. Remote
  transcripts are fetched by `stat` + `tail -c` delta into a per-machine
  byte cache (`transcript.Reader.Turns` hides local vs remote; the last
  8 MB of a file, 128 MB of tails in all and 64 MB of subagents', the
  ones read longest ago going first, never one read in the last minute
  for a file not cached yet: a fleet of agents reads every file in turn);
  `Reader.ResolveSession` finds `<uuid>.jsonl` and caches the hit on both sides, keyed by the session roots it looked in,
  and a miss for half a minute only when the file is known not there — a
  machine that did not answer is no miss.
  `Machine.Ready()` reconnects a dead remote at most every 15s; a removed
  machine never reconnects and its watcher loop exits. **A sleeping
  machine is woken** with the magic packet (`internal/wake`, tested:
  `ParseMAC` in the three spellings, `Packet` 6 × 0xFF + the address 16
  times, `Broadcast` of a network, `Send` to every up, broadcast-capable,
  non-loopback interface's broadcast address and the limited broadcast,
  UDP port 9, from this remuda only — a remote never relays it): the
  address lives in `macs.json` by machine id (`Manager.SetMAC` / `MAC`,
  `PATCH /api/machines/{id} {mac}` beside `label`, the body partial now),
  rides on the roster as `mac`, and `POST /api/machines/{id}/wake`
  (`internal/server/wake.go`) sends it — 400 without an address, 409 for
  a connected machine — answering how many went out; the machine's ⋯
  menu has "Wake up" for an away machine with an address and "MAC
  address…" (`features/roster/MacDialog.tsx`, `wake.ts` tested).

- `internal/machines/files.go` — the file viewer's reads, local or over
  SSH, plus the one write: `SaveUpload`. `ResolvePath` accepts absolute, `~/`, or pane-relative
  and, on a relative miss, searches the pane folder by suffix (agents say
  `demo.mp4` for `docs/demo.mp4`); several hits come back as `candidates`.
  `GitDiff` = `git diff` in the shared patch form (`script.PatchForm`, so no colour whatever `color.diff` says) against `HEAD -- file` in the file's repo (the file's own lines, which the File tab's gutter marks)
  (`gitDiffScript`, tested: `untracked` for new files, no `repo` outside git,
  a file HEAD holds counts as tracked though `git rm` took it, read from the
  nearest folder still there when its own went with it). `ListDirs(path, hidden)` lists a folder's
  subfolders (repositories marked by a `.git`; `""`/`~` is home) for the
  folder picker behind the New workspace dialog's browse button
  (`web/src/features/roster/FolderPicker.tsx`: crumbs from / or from a drive on a Windows PC (`pathCrumbs`), subfolders with their
  Material icons (`ui/FileIcon`), the machine's known
  workspaces as quick picks, hidden on request). Routes: `/api/fs/dirs`,
  `/api/fs/tree` (one folder of the files rail's tree, `internal/filetree`),
  `/api/fs/stat` (resolve + kind; `dir=` stands in for the pane's folder
  when there is no pane — a transcript on its own, a task's comments),
  `/api/fs/file` (bytes; text is always `text/plain`, CSP-sandboxed, 512KB
  text / 24MB raw caps), `/api/fs/diff`, `POST /api/fs/upload` (multipart
  `file` ×≤4, 25MB each → `<pane dir>/.remuda/uploads/<time>-<tag>-<name>`,
  stem and extension sanitized separately, remote via `sshx.Conn.Put`).
  `.remuda/.gitignore` (`*`) is written alongside so uploads never reach
  a commit. Uploads are one of the things remuda writes into a project;
  the others are a new worktree's `.worktreeinclude` files (`internal/worktrees`),
  an agent's turn undone at the person's word (`internal/undo`) and git's
  writes on a checkout at the person's press (`internal/gitops`).

- **A Windows PC of the fleet** (the remote side): a Windows machine is a
  remote reached over ssh like any other — its terminal is live, an attach
  of remuda-core like any machine's — the cockpit itself always a Mac or
  Linux. Its ssh shell is **Git Bash** — the person sets Windows'
  OpenSSH `DefaultShell` once (`script.WindowsDefaultShell`, which remuda
  never writes and never elevates for) — so every POSIX script runs there
  under MSYS2 as it is. The connection's probe (`machines/probe.go`,
  `probeScript` / `parseProbe`, tested on the runner's recorded answer in
  `machines/testdata/windows-probe.txt`) prints `home`, `os` (uname:
  MINGW*/MSYS*/CYGWIN* is `windows`) and on Windows `winhome` (`cygpath
  -w "$HOME"`, the machine's `Home()`), `%APPDATA%` (herdr's named pipe lives
  there, and `MovedHerdr` names it so the stop at the person's press is not
  sent to another session by a `HERDR_SESSION` the ssh environment exports),
  and `coreLookup` prints remuda-core.exe where its installer puts it; a `cmd.exe` or PowerShell
  answer ("is not recognized as") fails the connection naming the line to
  run. Nothing of herdr's is looked for there any more (Core 26i): the PC
  is reached by `remuda-core.exe connect` over the ssh, as every machine
  is, which is also what `Machine.OS()` / `Windows()` / `Paths()` and the
  roster's machine `os` ("darwin" | "linux" | "windows" | "" before a
  remote's first connect, the page's contract) come from. What runs there
  and how: the vitals (`health/winhost.go`: `winver` the registry's
  edition and build as the model — Windows 11 still says "Windows 10"
  there, the build tells — `winup` /proc's uptime and load for Git Bash's
  missing `uptime`, MemFree as the available memory; tested on
  `health/testdata/windows-vitals.txt`), keep-awake (`awake/windows.go`: a
  hidden PowerShell holding `SetThreadExecutionState(ES_CONTINUOUS |
  ES_SYSTEM_REQUIRED)` as an `-EncodedCommand`, its pid checked by
  `tasklist`, ended by `taskkill`), the door (`script.StateDir`:
  `%APPDATA%\remuda`, where remuda.exe's `state.Dir` reads it; the reverse
  forward works with Windows' sshd), `remuda mcp install` (the agents told
  remuda.exe by its Windows name), `remuda statusline` (written as
  `C:/Users/me/.local/bin/remuda.exe`, Git Bash running it), the release
  (`remuda-windows-amd64.exe` / `-arm64.exe`, `updates/winrelease.go`: the
  running remuda.exe renamed aside first, no service to restart, the next
  run uses the new one; never "Deploy this remuda there" from a Mac or
  Linux). Not there: the Code mode
  (`code.NoCodeOnWindows`; `install-code.sh` refuses), previews
  (`preview.NotOnWindows`: Windows names no listening process's folder),
  teleport (`teleport.NotWithWindows`, both ends), Codex's session found by
  its process (`Reader.SessionsOf`: Git Bash has no `lsof` or `/proc` for a
  Windows process). **CI's windows job**
  (`.github/workflows/ci.yml`, `windows-latest`) is the proof: remuda.exe
  built into `~/.local/bin`, the runner's own OpenSSH server given Git Bash
  and a key, then every `TestOnWindows…` (build-tagged `windows`, gated on
  `REMUDA_WINDOWS_CORE=1`, helpers in `internal/wintest`: `Remote` runs a
  script through Windows' ssh on its stdin as `sshx.Remote` sends it, `Host`
  is the runner as a remote `shell.Host`, `Record` keeps an answer for the
  fixtures, uploaded as the job's artifact) — setup first, which installs
  remuda-core.exe and its ConPTY on the clean runner with the shipped
  installer and its pinned checksum, then the probe, a terminal run in the
  core through `remuda-core.exe connect` over ssh (its own `RC_SESSION` and
  `RC_SOCKET` under a temp folder, stopped again at the test's end; the
  runner's elevated sshd refuses to start a core, so the test starts it with
  `server start` in the job's session first), the snapshot read through
  the adapter and the terminal attached as a viewer, the door's files and its
  reverse forward, the vitals, keep-awake, the file viewer's scripts, the
  Changes lens with the secret check, a session found, read and searched
  through remuda.exe, a Claude Code session found by its native process's
  pid, `remuda setup -host` and `mcp install -host` against
  the runner, and a release's install beside a running remuda.exe. The
  check job vets and builds for `GOOS=windows`. What the runner cannot
  prove: a person's own PC, Windows on arm64, a cockpit's ControlMaster to
  a Windows sshd (Windows' ssh client holds none; the tests run each exec
  as its own connection).
