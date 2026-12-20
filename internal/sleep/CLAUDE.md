# internal/sleep

- `internal/sleep/` — **a workspace put to sleep and woken**, after
  Orca's hibernate mod (tested on a fake core: `fake_test.go`; the
  routes' refusals on a throwaway core; a sleep and a wake on a throwaway
  remuda-core, `internal/core/lifecycle_test.go`). `Plan(snap, workspace)` is
  every agent pane of the workspace remuda can bring back on a session
  (`restart.Knows`, `restart.SessionOf`) as an `Agent{pane, tab,
  tab_name, kind, session, dir, title}`, the ones at work or asking as
  `Busy`, and the agents with no session (or of a kind remuda cannot
  resume) left running, named — on a remuda-core machine every agent but
  Claude Code and Codex, whose sessions alone are read off their processes
  there. **Sleep** (`Service.Sleep(mc, workspace,
  anyway)`): nothing to record is refused; busy agents are a `*BusyError` (409 with `busy`,
  Orca's words: "Sleep api? Still busy: Claude Code is working…
  Sleeping interrupts them. Waking resumes their conversations where
  they stopped.") unless the person said anyway; then the record goes
  into `<state>/asleep.json` at once (`Store`, by machine and workspace,
  merged with what an earlier sleep of it still holds) — so the roster
  says asleep and the restart memory skips its panes from the next
  snapshot — and a job ("Sleep api") makes every agent leave side by side,
  each under its pane's hold (`sessions.Input.Hold`, as a restart): a fresh look — on remuda-core with its session
  read off its process again, `restart.Reread`, an agent that moved to another conversation since the plan left
  awake — (a pane gone stays asleep, a
  wake opens a tab for it; another conversation there is left), an Esc
  for one at work or asking (`interrupt`, a quiet "sent" row of the
  activity like the exit, `Typed`) and a wait for it to rest, then
  `restart.Leave` (an `agent_blocked` exit gets one more Esc); shells,
  panes and tabs stay. An agent that would not leave stays awake and off
  the record ("api is asleep, but 1 agent did not stop: …"; none left,
  the record goes). **Wake** (`Service.Wake`): a job ("Wake api"), one
  agent after another under its pane's hold: back already (the same
  kind and session) counts as woken; another agent in the pane, a shell
  in another folder, a shell `PaneAtPrompt` says is busy, or a start
  the core refused stays asleep — never typed into a busy shell; a folder or
  Claude Code session file gone (`restart.CanResume`) is forgotten,
  said; a pane gone gets a new tab of the workspace on its folder
  (`TabCreate` under the tab's own name, else `sessions.StartIn` on the
  agent's folder), and a start that fails there is tried in that same
  tab next time; every start is `sessions.StartAgentWith` with
  `Agent.launch` (`asleep.json`: the model and safe arguments `sleep.Plan`
  took off the pane by `restart.LaunchOf`, nil when not recorded), then
  `restart.Confirm` within 3 s — an agent that leaves at once, or comes up on
  another session, stays asleep. A wake that leaves something out names it in
  the job log (`  ! not carried: …`) and writes one `recover` Activity row
  through `Service.Note` ("api woke · N agent(s) without all of their
  options"). What stays asleep is
  `Store.keep`'s; a partial wake is the job's error, "api is still partly
  asleep · not restarted (busy or gone): Codex in w1:p2 (something runs
  in its shell)". One sleep or wake per workspace at a time (`claim`).
  `Store.Observe` (every snapshot, `internal/app/sleep.go`) forgets a
  workspace a watched snapshot no longer shows (never on a machine's
  first), `Forget` a removed machine's; on a fleet moved to remuda-core
  (`Store.Core`) a workspace that slept in herdr — a record without the
  `core` mark a sleep on the core gives — is no core snapshot's to forget:
  `SleptInHerdr` offers its agents to Resume after restart
  (`restart.Memory.Sleepers`) and `Woke` takes each off once it is back or
  can never come back, the workspace waking with its last (tested in
  `store_test.go`), and a wake of one is refused (`ErrSleptInHerdr`, a
  409: a wake would start its agents with herdr's server perhaps still
  running them); a look the machine could not answer in a wake
  (`restart.ErrUnasked`) keeps the agent asleep. **The switches**
  (`sleep-settings.json`, `Settings{wake_on_open, resume_automatically}`,
  both off): routes `GET/PUT /api/sleep/settings`; `POST
  /api/sessions/{id}/sleep {machine, anyway}` and `…/wake {machine}`
  answer `{job, agents}` (`internal/server/sleep.go`, the person's only:
  neither a viewer link nor an agent key, tested in `internal/auth`).
  The roster's `session.asleep {at, agents}`. The page
  (`features/sleep/`): `sleep.ts` (tested: `canSleep`, `busyOf` off the
  radar, `sleepAsk`, `sleptWords` "api is asleep · 3 agents stopped.
  Wake it from its menu.", `wokeWords`, `asleepTip`, `wakeKey`),
  `flows.ts` (`askSleep` — the confirm with **Sleep anyway** when busy,
  and again when the server's 409 says the roster was behind — and
  `wake`, each following its job with toasts; exported for any other
  place that offers Sleep beside a workspace), `menu.ts` (the workspace
  ⋯ menu's Sleep… or Wake), `commands.ts` (the palette's "Wake “x”" per
  workspace asleep, "Resume after restart on <machine>…"; "Sleep “x”…"
  for the workspace on screen in `app/commands.tsx`), `useWakeOnOpen.ts`
  (from Shell: with **Wake a sleeping workspace when I open it** on, the
  pane on screen in the Agents mode being one of a sleeping workspace's
  wakes it, once per sleep), `SleepSection.tsx` (Settings › Sleep and
  resume, never for a viewer), `ResumeDialog.tsx` (above). The sidebar
  card of a workspace asleep (`rows.tsx`) wears the moon for its mark and
  "Asleep" for its words, `.is-asleep` dimmed, its tip "Asleep · 3 agents
  stopped · Wake from the menu". The e2e display suite dresses the notes
  workspace asleep and a reboot's two stopped chats (`STOPPED`, while
  `dressStopped`), and opens the sleeping card's menu, the sleep's
  confirm (cancelled), the toast, Resume after restart (left by Not now)
  and the switches.

- **An idle Claude Code put to sleep by itself** (`idle.go`, `idle_store.go`, tested in `idle_test.go`,
  `idle_store_test.go`, on a throwaway core in `internal/core/lifecycle_test.go`): Settings › Sleep and resume's
  **Put an idle agent to sleep after** (`Settings.IdleMinutes`, Off/15/30/60/120, `Settings.Check`, no other number)
  starts a sweep every `IdleEvery` (2 min, `Service.IdleLoop` → `SweepIdle`) over the connected machines. `Idle` is
  what the sweep reads of the fleet and cockpit (wired in `internal/app/sleep.go`; nil means nothing runs): the
  radar's state/time and look, viewers, plan limits, prompt schedules on the folder or following the pane, the
  conversation's background work (`chat.Service.Background`) and the input box (`chat.ParseDraft`).
  `sweepIdle` only takes a `claude` pane with a session at rest (`done`/`idle`), quiet `IdleMinutes` since its last
  work and last look, no viewer, no limit or schedule, `Background(...)` `""`, `Draft(...)` false and
  `restart.CanResume`. Under the pane's hold `leaveIdle` asks `Reread`/`Look`/the viewers/draft again, then writes
  `putIdle` (agent `idle`, `unseen` when its finish was not looked at, `at`, `exit:"pending"`) and calls
  `restart.LeaveOnce` → `core.Adapter.AgentExit` (one `terminal.send`, 10 s `ExitWithin`, no Esc, no Ctrl-C, no
  retry). `leftIdle` takes an untyped refusal (`untypedRefusals`) off the record, clears `exit` for a bare shell, and
  keeps `exit:"pending"` for anything typed whose outcome is unknown (it settles through `Store.Observe`'s
  `settleIdleLocked`: a bare shell clears it, the agent working drops it; pane gone drops it). `Status` counts only
  non-idle agents so a workspace awake stays awake; `Holds`/`HoldsPane` cover both. `WakePane(mc, pane)` →
  `POST /api/panes/wake {machine, pane}` (the person's only; 400 not asleep, 409 claimed) claims, reads the record
  again, runs `wakeOne` in a job and `settle`s it; `wakeOne` keeps a pending sleeper ("it is still leaving") and
  never counts it back. `Wake` claims before reading the record and `wakeAll` settles per agent. Page:
  `features/sleep/` `wakeAgent.ts` (per sleep key: waking/joined/failed/settled, `markShellOpened`), `WakePanel.tsx`
  (the waking panel over a read-only terminal; failed: Wake again / Open its shell; `AsleepNotice` with Wake), the
  roster's `pane.asleep` and sidebar line (`agent-asleep`/`wake-panel`/`wake-notice` screens in `e2e/display.mjs`).
