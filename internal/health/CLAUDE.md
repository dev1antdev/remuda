# internal/health

- `internal/health` — each machine's vitals (Claude Code / remuda /
  remuda-core versions, how Claude Code was installed, disk, load, the
  core count, uptime, and **the body**
  (`host.go`, tested on rp-orange's and a Mac's recorded answers):
  `HostScript` prints raw lines that Go parses — memory from
  `/proc/meminfo` or a Mac's `hw.memsize` and `vm_stat` (free, inactive,
  speculative and purgeable pages as available) with the swap, the CPU's
  thermal zone (the cpu / x86_pkg / soc one over a battery's or the
  wifi's, its critical trip point), cpufreq's clock against its top, the
  board's model, and a Raspberry Pi's throttling: `vcgencmd
  get_throttled` or sysfs's `get_throttled`, decoded by `ParseThrottle`
  (bits 0–3 now, 16–19 since boot: under-voltage, frequency capped,
  throttled, soft temperature limit), else — Ubuntu keeps `/dev/vcio`
  root's — the `rpi_volt` hwmon's `in0_lcrit_alarm` alone, now only; and
  the machine's own battery (`battery.go`, tested on pmset's recorded
  lines and a stand-in power supply folder: `pmset -g batt` on a Mac —
  "drawing from 'Battery Power'" is on battery whatever the status says —
  `/sys/class/power_supply/*` on Linux, a device's own battery, `scope`
  Device, left out; `Report.Battery{percent, discharging, charging}`, none
  on a desktop, a Pi or a Mac mini); no
  sudo anywhere; **`Agents` is the one catalogue of the coding agents the
  vitals read** (claude, codex, gemini, kimi, opencode, in the order every list
  keeps), and `Report.Agent(kind)` / `Latest.Agent(kind)` the one reader
  of a version and how it was installed — the drift rows, the updates
  and the restarts go through them; the page's `features/roster/body.ts` (tested) words
  them (`batteryWords` "64 % · on battery", `batteryLow` on battery at
  20 % or less), `BodyRows.tsx` draws them in a machine's ⓘ and the Server place,
  and `bodyConcerns` (under-voltage and heat from 85 °C bad, a capped
  clock, 75 °C and tight memory a look) join the ⓘ's concerns)
  from one POSIX script per machine through `shell.Text`, every 15
  minutes, whenever a remote connects (`events.MachineState`) and on
  demand (`POST /api/machines/{id}/health`, `Recheck`).
  **Claude Code's sign-in and settings** (`claude.go`, tested on a
  `claude` stand-in first on a bare PATH): `LoginScript` runs `claude
  auth status --json` (2.1.318's `loginExpiresAt`) in a call of its own
  (20 s, a failure keeps the last answer and is tried again only after
  `LoginRetry` 1 hour) at most every `LoginEvery` 6
  hours — it starts Claude Code, which counts the call in its own
  analytics — and on demand, never on a `-server` host; the reads are
  kept in `<state>/claude-logins.json` (`signIn`, `due`: a restart asks
  nothing new, a read the clock was set back from counts as old, a
  damaged file is none); its `sed` passes
  on `login_expires=` alone, so the account's e-mail and organization
  never leave the machine; `ParseLogin` → `Report.ClaudeLogin {expires,
  at}`, carried between reads and through a probe that failed
  (`lastLogin`); `SettingsScript` in the probe reads the top-level
  `"model"` of `~/.claude/settings.json` (`Report.ClaudeModel`) and
  `claude_fast=on` when `fastMode` is saved on and not reset per session
  (`Report.ClaudeFast`), what `internal/retire` weighs a setting without a
  model on; `Collector.OnRead` hears every reading as it is kept (the
  sign-in warnings, wired in `internal/app`). **The day's
  vitals are kept** (`history.go`, tested): every probe that read the
  machine adds a `Sample{At, Load, DiskFree %, MemUsed %, Temp °C}` (the
  last two where read; sparklines of them in `BodyRows`) to the machine's history
  — one on demand within a minute of the last replaces it — the last
  `HistoryKeep` (96, a day of probes) per machine, written to
  `<state>/vitals.json` after each probe and read back at start (a
  damaged file is an empty history, logged once); `Collector.Report`
  attaches them as `Report.History`, so the roster's `health.history`
  carries the day and the ⓘ draws it: two sparklines under the Disk and
  Load rows (`features/roster/Sparkline.tsx` over `spark.ts`,
  tested — `sparkPath`, `thresholdY`, `rangeOf`, `loadThresholds` one
  and two per core, `DISK_THRESHOLDS` 10 % / 5 % free, `spanWords`,
  `sparkTitle`), pure SVG, the thresholds as dashed amber and red lines,
  hidden with fewer than two samples; the newest
  Claude Code, Codex, Gemini CLI, Kimi Code and OpenCode (npm registry —
  OpenCode's own `@opencode/cli`, v2, not the v1 `opencode-ai`) and **remuda
  itself** (GitHub releases) every 6 hours unless `-no-version-check` —
  the only outbound requests remuda makes by itself (a read on demand
  asks again when the last look is over 5 minutes old, `RefreshLatest`);
  the others are a site's favicon and a GitHub owner's avatar, fetched
  only when the person asks for them in the icon dialog (`internal/icons`).
  `release.go`: the newest release with its assets (`Collector.Release`).
  **`internal/updates`** turns all of that into what the page offers:
  `Plan(what, report)` / `Offered(report, latest)` are the commands for the
  agents and remuda-core (`what = mcp`, "Connect the agents":
  `remuda mcp install` on every machine with a remuda, see
  `internal/mcp/CLAUDE.md`), `ReleaseUpdate(have, os, arch, rel, local)` offers
  `what = remuda-release` ("Download & install remuda vX") when the
  release's x.y.z is newer than the machine's (a build past a tag,
  `v0.4.0-24-g…`, is 0.4.0) and it has `remuda-<os>-<arch>` for the
  machine; `ReleaseScript` is what the machine runs on Run: curl the asset
  to `~/.local/bin/remuda.new.<the job's pid>`, its own so two updates at
  once never install each other's file, check it against the release's
  `checksums.txt` when there is one (a mismatch keeps the old binary;
  none → installed with a "not verified" line), `InstallScript` (chmod,
  `-version`, mv; a binary that does not run fails the job, nothing restarted;
  between `-version` and the mv, `coreFollows` has an installed remuda-core
  brought to the release the new binary pins through its own `remuda core
  install` — a machine without a core gets none — and a failure there fails
  the job, nothing moved or restarted, in `ReleaseScript`, `windowsInstall`
  and the deploy `what = remuda` alike)
  and `RestartScript` (launchctl kickstart / systemctl
  restart, a line saying so where neither exists) — the machine serving
  the page restarts detached two seconds after the job instead, so the
  job ends first and the stale-page pill
  does the rest. `updates.Service` (`Available`, `Start`, `Recent`, `Job`)
  is what the four update routes call: `Start` refuses a command that is
  not the one shown with a `StaleError` (409), deploys this very binary
  for `what = remuda`, and **an update never restarts chats** — the
  `restart-<kind>` rows and a single pane's restart are the person's alone.
  **Update everywhere** (`everywhere.go`, tested; the Updates dialog's
  button, the machine's "Update…", the Server place, the palette, dialog
  kind `update-everywhere` with an optional `machineId`
  → `features/updates/EverywhereDialog.tsx`, `everywhere.ts` tested):
  `GET /api/updates/everywhere` is `EverywherePlan`, every update each
  connected machine can take as `Step{machine, label, what, title,
  command, pending}` — the agents of `health.Agents` (OpenCode included),
  code-server, remuda-core (where none is or an
  older one), a newer remuda release, in that
  order on each machine, the remotes first and the page's own host last,
  since its remuda restarts once its job ends; `pending` marks something
  newer known (`pendingUpdate`); the page shows only the pending steps
  across the fleet, or every step of `machineId`, ticked per step and per
  machine (`shownSteps`, `pendingKeys`, `pickedSteps`, `machineTick`,
  `toggledMachine`, tested) and sends the ticked ones back; each command
  shown before Run; `POST /api/updates/everywhere {steps}` checks every
  step against the plan as it stands (a moved one is a `StaleError`,
  nothing starts; a second run while one goes is `ErrBatchRunning`, both
  409), puts them in the plan's order whatever the request's (`inPlanOrder`,
  tested: the page's own host last) and `runBatch` runs them one after
  another through `Start`, each waiting for its job (`StepTimeout` 30 min), a
  failed or skipped step leaving the rest to run; before each step the
  machine is read again and a step whose command moved, or that was
  `pending` when shown and has nothing newer left by its turn, is skipped
  with the reason, not failed (`stillPending` / `skipReason`, tested; a
  step ticked by hand without anything newer known still runs);
  `GET …/everywhere/{id}` is the run's `Batch` with
  each step's state, the last five kept in memory — a run gone with the
  page's own remuda, its release step started, reads on the page as
  that restart, not as an error (`hostRestarting`, tested). `make release` writes the six binaries (two of them `remuda-windows-<arch>.exe`) and `bin/checksums.txt`; `make
  publish` (on `main` with `release` fast-forwarded in, a tag on HEAD, a
  clean tree, the checks green) pushes the tag, and
  `.github/workflows/release.yml` builds the binaries and makes the
  GitHub release from it; `.github/workflows/ci.yml` is /verify's list
  plus govulncheck, npm audit (`--omit=dev --audit-level=moderate` fails
  the build: what the binary embeds; the dev tools' `--audit-level=high`
  runs `continue-on-error`, a report — a ReDoS in picomatch with no fixed
  release, 2026-11-18, came only through vite and vitest) and gitleaks on every push to main or
  release and every pull request (`.gitleaks.toml` allows just the auth tests' fixed token
  of 29f9b8e7, by path and value), and on `release` (and by hand,
  `workflow_dispatch`) the end-to-end smoke too: `make e2e` is
  `scripts/e2e.sh` — a throwaway remuda-core on a socket and HOME of its
  own (Core 26e: the only backend), the agents' CLIs (`claude`, `codex`,
  `gemini`, `kimi`) stand-ins first on its PATH — the vitals probe runs
  `claude --version` and `claude auth status`, and the person's real Claude
  Code would reach their account through the macOS keychain, which no
  throwaway HOME hides — and a remuda on it with its own state dir,
  headless Chrome — driving `e2e/smoke.mjs` over the
  DevTools protocol with no dependency: sign in, a scratch shell
  workspace through the API, a command typed into the terminal lens and
  read back through `/api/screen`, the shell's lens switch vacant (a
  shell has its terminal alone), Review, Activity,
  the palette, the workspace closed, no console errors — then
  `e2e/display.mjs`, **the display checks**: a repository with two tabs
  and a linked worktree and a plain folder made through the API, a task,
  a Jira site nobody answers at, and the browser's copy of the roster
  dressed with agents (CDP's `Fetch` on `/api/roster`: a Claude Code at
  work with a PR, a Codex asking, a finished one, plan limits, a folder
  icon — nothing changes on the server) — the repository, the workspaces
  and the dressing live in `e2e/fixture.mjs`, shared with the device
  fixture (`e2e/devices.mjs`); five passes, 1440×900 and
  390×844 (touch), in English and Russian (`E2E_DISPLAY_PASSES` picks
  some), each in a theme other than Catppuccin's set through its pref
  before the load and checked on the root (the desks Nord, Tokyo
  Night and remuda's Graphite; the phones Latte and Rosé Pine Dawn); two more
  passes name the Quiet Cockpit's reference states (`REFERENCE_PASSES`) and run
  only when `E2E_DISPLAY_PASSES` names them, `ref-desk` (1440×900, Graphite, RU)
  and `ref-phone` (390×844, Latte, RU), both at the default text size and the
  comfortable density; each opening
  every screen the way a person does — Settings › Look's twenty-two theme
  cards checked to fit the dialog and to dress the page at a tap — the sidebar,
  a folded folder, the card's, the machine's and the vitals' menus, the
  tab strip and its + menu, the View menu, the chat lens (its tool cards, a message sent mid-turn, the spinner's progress, the prompts list with a card open — `fakeQuestion`, `PROMPTS_CHAT`), the split
  view, the files rail's Project tab on the repository (its marks, a link, an
  ignored folder, a folder opened, a row's menu, Send to agent unsent, the
  light theme's icons at a desk) and the file viewer's changed lines with the
  old ones shown in place, the floating terminal, the screen-sharing chip, the icon
  dialog's four tabs, the state band, the usage summary with its limits' ticks, the
  details panel's ports, the Tasks board, list and detail, Review, Code, every panel, each
  section of Settings, the palette, the keys sheet and the dialogs (new
  workspace, the two imports, arena, teleport, reopen, resume after restart, the sleep's confirm, recipes, budget,
  broadcast, the triggers with a rule's form, Fleet setup with every fact
  and its Run… into Updates) — the palette by its rows' `data-entry` ids, so either
  language finds them; a shell pane's line as wide as the terminal splits a
  word at its edge, and the terminal's find takes the whole word on the
  screen and, after the rows above it were pushed off and the page
  reattached, in those rows too (`terminalWrapFind`, the core's paint
  keeping the wrap, Core 15); every screen checked for a sideways scroll, a
  menu, popover, dialog, toast or drawer past the screen's edge, text
  squeezed to nothing, a notice with an action keeping its words at 10em
  or the whole row with its action inside it and its dismissal at the end
  of the first row (REM-84; the phones' `notice-wrap-320` and
  `notice-wrap-390` draw the retired-model notice with the larger text,
  and every pass draws `wake-notice`), the year's Sunday square clear of
  an overlay scrollbar at 1280 px and at the pass's width — a desk
  emulates overlay scrollbars for that screen (CDP `scrollbarType:
  "overlay"`, the default restored after it, so a Mac's bar on the last
  row fails on any weekday), the square in the column before today's
  probed at its centre and lower edge and pressed to name a Sunday
  (REM-105), content under the rail or the
  header, a selected control (`.tab.on`, `.split-pane.on`, the selected
  lens) outside its scroll container's visible area, its
  landmarks and no console error, screenshotted, a line each with its
  time; a phone's passes also open REM-44's width group after the chat
  screens — 320×568, 375×812, 390×844, 430×932 and one rotation, the
  app's tabs dressed with long names (`dressLongTabs`), the longest
  permission mode wording of the language (`fakeMode`), the selected tab
  checked at both strip ends and probed on top, the header naming it,
  the composer's 44×44 controls (Stop and Send apart on one line, the
  mode's whole words on their row), the strip's controls 44 px tall, the
  header, composer and turn actions 24×24 (`probeTargets`, sampling
  `elementFromPoint` over each target's box), and the sidebar's note,
  subagents fold, pin and menus 24×24 on the phone `sidebar-agents`
  screen; every failure named by pass, screen and element, any one fails
  the run. The e2e remuda gets `-code-port` 7439, so the Code mode
  never reaches the person's own code-server; the run's remuda, Chrome
  DevTools and fake Jira get free ports the OS picks unless `E2E_PORT`,
  `E2E_CDP_PORT` or `E2E_JIRA_PORT` pins one (printed as they start), and
  a pinned port already taken, or the code port something answers on,
  fails the run before anything starts, naming the port. Each server is
  checked to be the run's own before it is used — remuda by the run's
  token, Chrome by its `DevTools listening` line naming 127.0.0.1, the
  fake Jira by its log line naming the port it bound — so two runs at
  once never reach each other's. `E2E_SMOKE_ONLY` runs the smoke alone.
  The temp folder stays on a failure, with the screenshots
  (an artifact in CI, kept after a green run too). The run is on a
  **throwaway remuda-core** (`E2E_CORE`, else `remuda-core` on PATH, linked as
  `remuda-core` first on the run's PATH, so the core served, remuda's
  `connect` and the stop are one binary) — the backend there is now (Core
  26e): `serve` started
  as the script's own child under the environment `coretest.Server` gives
  one — `RC_SESSION`, `RC_SOCKET` (`<tmp>/rc.sock`), the XDG state, config
  and runtime folders and `RC_LAUNCHD_DIRECT` naming the script's shell
  exported for the whole run, `HOME` the run's own set on every core and
  remuda command — so remuda's own `remuda-core connect` reaches it and no
  command reaches the person's core; remuda started with no flag of a
  backend; at the end remuda is stopped and waited for first,
  then `remuda-core server stop` (a remuda still up would start a core
  again through `connect`). The smoke and the display checks run every
  screen: no screen is left out on a core now (Core 26g took the last one,
  the screen terminal).
  CI's `e2e` job (on `release` and by hand)
  installs remuda-core by its checksums, as the check job does, and is the
  gate; pull requests target `release`; `main` is what is out (AGENTS.md,
  "Build and check").
  The roster carries `health` per machine and `latest`; the sidebar's ⓘ
  (`features/roster/HealthButton.tsx`; the rules in `concerns.ts`) turns amber on an update, a lagging
  remote remuda, a nearly full disk, Claude Code's sign-in running out (`internal/signin`) or a
  setting there on a model being retired (`internal/retire`; `concerns(…, more)` takes the
  machine's name, its `retiring`, the roster's `retirements` its hits name and the clock); a Windows PC's ⓘ opens on a System row, "Windows · no Code mode".
