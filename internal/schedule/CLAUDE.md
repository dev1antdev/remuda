# internal/schedule

- `internal/schedule/` (cron as in Vixie: a restricted day-of-month and day-of-week fire on either, a day field that starts with `*` — `*/2` too — is unrestricted; a minute the hour a clock falls back repeats does not run again, `wallMinute`, and `Next` says so) — things on a timetable, four **kinds**
  (`Kind`, `prompt` for a record from before the field). A **scene**
  schedule (`scene.go`, tested) names one of the person's scenes
  (`Schedule.Scene`, no machine, folder, prompt or agent of its own, the
  label the scene's name by default, `Store.Scenes` — `Name`, `Run` —
  closures the app sets in `internal/app/scenes.go`): at its cron a start
  scene's every step runs as it was saved, a tidy's whole plan only while
  no agent on the machines it covers works or asks (`scenes.Service.
  AtWork`; else skipped as `SkipAtWork`, "skipped: an agent works or asks
  there", the run on its way already `SkipRunning`), the outcome
  `scenes.Summary`'s line ("3 started, 1 away") and a refusal a push
  (kind `schedule`); the page's editor has "Run a scene" with the scene
  picked from the list (`features/schedules/SceneFields.tsx`, `scene.ts`
  tested: `sceneSchedule`, `sceneScheduleWords`). A **prompt**
  schedule names a machine and a **folder** (panes come and go; the
  project stays), a five-field cron in the server's local time
  (`Parse`/`Matches`/`Next`, tested), the prompt, and a switch; delivery
  is `sessions.Input.SubmitToFolder` → the agent pane in that folder →
  `Input.SubmitToAgent`: an agent at work (`ErrAgentWorking`) or busy
  with a question (`ErrAgentBusy`) is never sent to — the run is
  **skipped** (`noteSkip`: `Skipped` the reason, `SkipWorking` /
  `SkipAsking`, `LastResult` "skipped: …", no push), never queued; a run
  that comes while the schedule's previous one is still on its way (a
  slow start, Run now beside a tick) is skipped as `SkipRunning`, any
  kind. A schedule of the standup's `digest` kind, gone with it, is
  dropped as the store is read (one log line, the file written once without
  it), and `Put` refuses one. A `schedules.json` that does not read runs
  nothing and is never written over: every save says to fix it first
  (`Store.unreadable`). An
  **agent** schedule (`agent.go`,
  tested) starts a fresh agent in a folder with a prompt — the "scout"
  that looks around a project every few hours and reports back: `Agent`,
  `Model`, `Args` (split by `sessions.SplitArgs`), `Prompt`, `Close`,
  and **`DenyPrompts`** ("Don't wait for permissions: deny and carry
  on", `deny_prompts`, a pointer: nil for a record from before the
  switch, which reads as off; `deny.go`, `deny_test.go`: `Denies` is it on for Claude Code alone;
  `denyPromptsOf`, tested: what the form said, else what the agent
  schedule had, else on — a new schedule, or one of another kind made an
  agent one); `checkAgent` refuses a shell, an unknown agent, no prompt,
  and `Schedule.Start` (the `sessions.Start` the app starts with) what
  its command line cannot take — arguments that do not split, a model
  without a flag, a `--settings` file of the person's while the switch is
  on. Firing goes through `Store.Agents` (`Start`, `Close`,
  `Answer`, `Status`, `Denied`, closures the app sets after `New` over
  `sessions.Launcher` and the watcher): a new tab of the folder's workspace, else a new
  workspace on the folder, the agent started with the model and
  arguments, the prompt handed over in the background (`FirstPrompt`;
  not delivered → a push), `LastResult` "started in w5:p2". The place is
  kept as `LastPane` (`Started`, persisted in `schedules.json` so a
  restart still watches it) whatever `Close` says, and `Store.OnStatus`
  hears every `events.PaneStatus`: `done`, or `idle` after the pane was
  seen `working`, settles it (`settle`, off the watcher's goroutine; the
  place is let go of as it is dispatched, so a further change of the pane
  before it lands settles nothing twice) — "answered: <first line of the
  last answer>" on the schedule, " · 2 calls denied" after it when the
  conversation holds calls Claude Code refused without asking
  (`Agents.Denied`, `chat.Service.Denied`, read before the tab closes;
  kept as `LastDenied`, cleared by the next run or skip, the row's
  quiet line under its result) — a turn that stopped on those calls with
  no answer (`Denials.EndsTurn`) is "stopped on calls it was denied
  without asking", not ok — and, with `Close` on, the tab taken down
  — the workspace when it was made for the run and holds no other tab by
  now — through `Close` and a push "Scout “…” answered" (or "… stopped on
  calls it was denied"), the denied calls
  named in its body (`transcript.DeniedWords`; the session file
  stays, so the conversation is still found by the search); `blocked`
  never closes (the person decides); a pane gone on its own is
  forgotten. **The next run waits for it** (`previousRun`, tested in
  `skip_test.go`): before a start the watched agent is looked at through
  `Agents.Status` (the app's: the core's `agent_status` off the watcher's
  snapshot, `events.Gone` for a pane gone or an agent that left it, ""
  for a machine with no snapshot) — working, blocked, no word yet, or at
  rest without ever working and no answer within `startingFor` (the first
  prompt's tries and a minute) skip the run (`SkipWorking`, `SkipAsking`,
  `SkipUnsure`, `SkipStarting`), so a schedule every ten minutes never
  piles agents up and a run never forgets the tab of the one before;
  done, or at rest after working or with an answer to show, is a finish
  nobody heard (remuda down at the time), settled then; gone, or past
  `startingFor` without taking its prompt (the launcher pushed that; its
  tab is left), is forgotten. **The plan window holds it too**
  (`hold_test.go`): `Agents.Hold` (`limits.Holding` on the schedule's
  machine and agent: 95 %, or forecast to run out within half an hour)
  skips the run as `SkipLimit` with the hold's words, and `Agents.Offer`
  offers it once per episode to run on the other vendor (`internal/limits`
  offers); `RunAs(id, Swap{Agent, Model})` is the taken offer — the run
  once with that agent, its arguments dropped (they were the other
  agent's), "… with Codex, for the plan limit" on its result, the saved
  schedule unchanged, a swap held too skipped without another offer.
  `Tick` every 30s fires what
  matches the minute and was neither run nor started this minute (`firing`
  notes the dispatch, since a delivery waiting on a pane's lock or a slow
  remote can outlast the half minute). The schedules' pushes
  — a failed prompt run (`Kind: "schedule"`) — go through
  `push.Service.Broadcast`, every device whatever its watchdog pref: a
  schedule is the person's own word. `schedules.json` in the state dir;
  routes `GET/PUT /api/schedules`, `GET /api/schedules/next?cron=` (the
  next three runs on the host's clock, `Store.Upcoming`; a 400 with the
  parser's reason), `DELETE /api/schedules/{id}`, `POST
  /api/schedules/{id}/run`. `features/schedules/Schedules.tsx` is the Automations panel:
  panel behind the calendar button in the sidebar head (a row says its
  cron in words, its next run through `whenAhead` in `lib/time.ts`, and a
  skipped run quietly in the page's words — `runs.ts`; `cron.ts` the
  presets and their parsing as a `When` — "Every 3 hours" and **"Every N
  minutes"** among them: `STEPS` 5/10/15/20/30 from the hour `from` up to
  the hour `until` (24 for midnight; the last run in the hour before it),
  weekdays only or every day, `*/10 9-16 * * 1-5`; `cronWords.ts` any
  cron in words, read as the server's parser reads it ("Mon–Fri, every
  10 min, 9:00–16:50"), and `hostClockWords`, the host's UTC offset when
  the next run's differs from this device's; `kind.ts`
  `kindOf`, `agent.ts` the scout's suggested prompt and an
  agent schedule's words, all tested; `WhenFields.tsx` the When row —
  the preset, its time, minute or window, the cron by hand, and under it
  the cron in words with `GET /api/schedules/next`'s runs;
  `ScheduleEditor.tsx` the form with
  the kind switch at its top: the agent kind takes the machine, the
  folder — a known workspace or a path typed by hand — a recipe that
  fills the next four (`features/recipes`), the agent, its
  model and arguments, the prompt, the close switch and the deny switch
  (`features/agents/DenySwitch.tsx` over `deny.ts`, tested: `canDenyPrompts`,
  `denyDefault` — on for a record being made, else what it was saved
  with — `whyNoDeny`, the reason it is disabled for another agent,
  `deniedCount`, `denialLine`, `deniedList`; the same switch in a
  project's agents and the second opinion's dialog); a row names a
  switch that is on (" · denies instead of asking") and the last run's
  denied calls (`deniedWords` in `agent.ts`)).
  **What the runs spent** (`runs.go`, tested in `runs_test.go`): **Claude Code** and **Codex** agent schedules
  (`CountedAgents`; `Counted(agent, windows)`) are counted — another agent's run is not recorded and the panel's row
  says `Usage is not counted for {agent}`. `NotOnWindows` (`codex`) is not recorded on a Windows PC (`Agents.Windows`,
  the app's machine OS) and its row says `Usage is not counted for {agent} on Windows`. A **prompt** schedule's run
  that reached a Claude Code pane is counted too. `<state>/schedule-runs.json`
  keeps the book (`Run`: id, schedule, machine, pane, at, prompt until measured, `delivered`, `sent_from` / `sent_by`
  (a prompt run's delivery window, on remuda's clock), `spent` (`usage.Totals`), `missing` why), runs kept `RunsKept`
  90 days, `since` when Claude Code counting began, `codex_since` when Codex's did (a book from before gets it at
  `New`), and `prompt_since` when prompt runs began to be counted; `Store.Delivered` is the launcher's report
  of the first prompt's delivery
  (`StartInFolder`'s callback); a failed start removes the run; `Put` moving a schedule to another machine and
  `Delete` mark `missing` / drop its runs. The agent run is recorded **before** `Agents.Start`; a run still unmeasured
  when the next run of its schedule is recorded (or started on another machine, or whose tab went `Gone`, or whose
  machine left, or whose prompt was never taken) is `missing` — never a figure from another conversation (the next
  run may resume it). A **prompt** run is recorded **after** `SubmitToFolder` delivered to a `claude` pane
  (`firePrompt`), with `delivered` true, `at` = `sent_from`, and the machine, pane and prompt the delivery used;
  nothing is written or measured before or during the delivery, and a skip, a failure, another agent or a schedule
  deleted meanwhile records nothing. The next prompt run does **not** mark earlier unmeasured runs of its schedule
  missing: its prompt is where they end. A run is measured only through `Agents.Spent` (`chat.Service.RunSpent`):
  the agent run in `settle` heard from `OnStatus` (`measureRun(…, closing)`) or in the sweep — **never on the launch
  path** (Close-on from `previousRun` only marks the run `missing`, unread) — and the prompt run in the sweep alone
  (never watched, no `LastPane`), passing its `Sent{From, By}` window so the measurement anchors on the first text of
  the person's written in that span (`transcript.RunTurnsWritten`). `measuring` lets one measurement of a run be in
  flight; a non-closing caller waits for it, a closing one never waits, and nothing retries; a `Delivered`-less run
  is `missing` past `startingFor`; `transcript.ErrBackgroundRunning` leaves the run running with a `retryAt`
  (`backgroundRetry` 2 min) for the sweep, else `settleRunLocked` stores the figure or the error (`missing`).
  The sweep runs in `Tick`'s own goroutine after the dispatch, never two at once (`sweeping`), never before a
  run is `sweepAfter` old or past `UnmeasuredAfter` (24 h), never closes, pushes or touches `LastPane`; it shares
  `through(status, worked, answer)` with `previousRun`. `Store.Spend(since)` totals each schedule's runs in the
  period (`runs`, `measured`, `running`, `missing`, `total`, `last`; a running run past `UnmeasuredAfter` reads
  `missing`) and carries `Counted` (each counted agent's counting date), `PromptCountedSince` (when prompt runs began
  to be counted) and `NotOnWindows`; `GET /api/schedules/spend?days=&tz=` (days default 7, clamped 90, `periodOf`
  shared with `/api/usage`) writes `counted` (agent → date), `prompt_counted_since` and `not_on_windows`. The panel
  (`features/schedules/spend.ts`, tested) draws a period picker from `PERIODS` (`features/usage/format.ts`), one
  `.schedule-sub` line per agent row (`spendWords`, `agentSpendWords` with the machine's Windows flag) and one per
  prompt row that has counted runs in the period (`promptSpendWords`, dating counting from `prompt_counted_since`):
  never `$0` for missing data, `no price for its model` / `+ unpriced tokens` for unpriced tokens, a wholly unpriced
  last run in tokens (`last run 110 tokens`), and the explicit Windows line for Codex.
