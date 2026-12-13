# internal/limits

- `internal/limits/` — **the plan limits**: how much of each agent's
  subscription is spent, before an agent stops on it (tested). `Script`
  is one shell per machine (`shell.Text`, here or over ssh): the newest
  `rate_limits` line of Codex's rollouts of the last 8 days, in
  `~/.codex/sessions` and in the folders beyond it a Codex named for
  itself (`CODEX_HOME`, learned by the reader: `transcript.RootsFor` /
  `NamedRoots`, `TestScriptReadsACodexHomeItsAgentNamed`) (its
  `primary` 5-hour and `secondary` weekly windows: `used_percent`,
  `resets_at`), the snapshot `remuda statusline` keeps in remuda's state
  dir there (`claude-limits.json`), and whether that wrapper is in
  Claude Code's settings; `Parse` makes `Window{Agent, Name 5h|week,
  Used %, ResetsAt, At}`, the ones already reset left out. **Claude
  Code's limits come only through its status line** (`rate_limits.
  five_hour` / `seven_day` in the JSON it hands the command, Pro, Max
  and Ultra plans, after a session's first answer): `remuda statusline`
  (`statusline.go`, `RunStatusline`) is that command once installed — it
  keeps the limits (written only when they moved, at most a minute
  stale), then runs the person's own status line on the same input with
  `StatuslineTimeout` and prints what it prints; nothing it does fails
  the status line. `remuda statusline install|status|uninstall [-host
  H]` (`InstallStatusline` / `UninstallStatusline`, `setup.Statusline`
  for a remote, refused by a remote remuda too old to have it) wraps
  `statusLine` in `~/.claude/settings.json` — the one write remuda makes
  under `~/.claude`, only when the person runs it or presses Run on the
  Updates row `what = statusline` ("Show Claude Code's plan limits",
  offered where Claude Code and remuda are and the vitals probe's
  `statusline=wrapped` line is absent, `Report.Statusline`): the file is
  copied to `claude-settings.backup.json` and the replaced setting kept
  in `statusline.json` in remuda's state dir first, the other settings
  keep their order (the top level read token by token), a settings
  file kept as a link (a dotfiles folder) stays one — the file it names
  is rewritten — uninstall puts the person's own back (from
  `statusline.json`, else the backup's, else nothing changes and it says
  so) and leaves a status line changed since alone;
  tested in a temp HOME only. `Service` (`internal/app` wires it): every
  `events.Snapshot` asks `Refresh` (at most every `Every` 2 min per
  machine, never two at once), the roster carries `machine.limits
  {windows, wrapped}` less the windows reset since (a machine away keeps
  its reading); `warn` pushes through `push.Notify` (kind
  `limits`, a tap opens the Usage panel, the webhooks' kind `limits`) at
  80 % and at the limit once per window — keyed by agent, window and
  reset minute, so one account read on three machines warns once, kept
  in `limits.json` across restarts and dropped once the window resets.
  **The limits seen coming** (`forecast.go`, tested): every reading's
  windows join their recent readings (`notePaceLocked`: by the window's
  own key, whichever machine read it, once by the moment the agent
  reported it, a reading closer than a six-hundredth of the window to
  the one before taking its place, at most 200, kept in
  `limits-pace.json`, written at most every 10 minutes once they moved); `Forecast` is
  the slope of a least-squares line through the readings of the last
  fifth of the window (an hour of the 5 hours, a day and a third of the
  week), projected from the newest to 100 % — `Outlook{runs_out_at |
  lasts, pace}` on each window `Of` hands out, so the roster carries it
  — and none from fewer than `MinSamples` 4 readings, readings covering
  less than a twentieth of the window, a rise under a point (a flat line),
  readings gone quiet for a tenth of it, a spent window or one of no known
  length; a window forecast to run out `ForecastAhead` 30 min or more
  before its reset is pushed once (`ForecastWarning`, kind `limits`, tag
  `limits-forecast|…`, kept as `foreseen` in `limits.json`). **A new
  start is held** (`hold.go`): `Holding(machine, agent)` — the machine's
  own windows of the agent, else the freshest reading of any machine's
  (one subscription, one account) — holds at `HoldAt` 95 % or when the
  forecast runs out within `RunAhead` 30 min (the run would stop half
  way), with the words and the window's key as its episode; the agent
  schedules ask it. **The offers** (`offers.go`, tested): a
  start so held is offered to the person, once per schedule and episode, to
  run now on the other vendor (`Other`: Claude Code ↔ Codex, no other
  agent's limits are read) — `OfferInstead(o, from, at, dir, why)` decides:
  `other(machine, agent)` answers the vendor when it is on the machine
  (`Lacks`, from the vitals: nil is "not known", which stands in no one's
  way) and its own windows hold nothing, then `Holding` must hold the agent,
  and `ModelFor` gives a recipe's model for the folder (or any folder), else
  its default; `HeldWhy(machine, agent)` is the hold in words, for a
  schedule's `Hold`. `Offer` keeps the offer in `limits.json` and pushes
  `OfferPush` (kind `limits`, panel usage, one button `push.ActionOffer`
  "Run on Codex", `Payload.Offer` its id); `RunOffer` claims it (one run at a
  time, `ErrOfferRunning`), runs it through `Run` (the app's closure,
  `schedule.Store.RunAs`) and marks it taken, a failure leaving it open;
  `DeclineOffer` lets it be for every device; `Tick` drops the ones whose
  window reset. The app wires `Lacks` (the machine's vitals
  `Report.Has`) and `ModelFor` (the recipes' `Store.ModelFor`) and offers
  from `schedule.Agents`' `Offer`, nothing saved changing. Routes (the person's
  only: not a viewer route, and an agent's key never reaches
  `/api/limits`): `GET /api/limits/offers`, `POST
  /api/limits/offers/{id}/run` (404 gone, 409 refused with why), `DELETE
  /api/limits/offers/{id}`; the roster carries `offers`, the open ids
  alone, so a viewer's page never reads a task's title through it.
  **An agent stopped on a limit**: `chat.Service.RateLimited` reads the
  last 64 KB of the pane's live file for `transcript.RateLimited` — the
  conversation's last record an assistant one with `isApiErrorMessage`
  and `error: "rate_limit"` — checked for a Claude Code pane at every
  rest (`OnStatus`) and once for one first seen at rest (`Observe`),
  cleared when it works again or closes; the roster's `pane.limit
  {hit_at, text, continue_at}`. **Continue after the reset** is the
  person's booking (`Book`, `POST /api/limits/continue {machine, pane,
  at}`, `DELETE` calls it off; at most `MaxAhead` 8 days ahead; kept in
  `limits.json`): `Loop` says "continue" when due through
  `sessions.Input.SubmitToAgent` — only to the conversation booked for, at rest
  and asking nothing (working again: dropped quietly; a question,
  another conversation or a pane its agent left: dropped with a push
  saying so, never typed into a shell) — a quiet "sent"
  row in the activity and a push with what it did; never sent by
  itself. The page: `features/usage/limits.ts` (pure, tested:
  `accountWindows` the freshest reading of each window across machines,
  `limitTone` amber from 80 % / red at the limit, `gravest`,
  `limitWords` "Claude 5 h: 62 %, resets 14:00", `resetForHit` the reset
  a stopped agent waits on — the latest of its windows at the limit, since
  a full week still blocks once the 5 hours come back — `claudeUnread`,
  `forecastWords` "runs out ≈ 15:40 at this pace" / "lasts to its reset
  at this pace", `forecastTone` amber for a run-out 30 min or more early,
  `limitLine` a window and its forecast for a tooltip), `offers.ts` (pure,
  tested: `holdWords` the held window in the page's words — an offer carries
  its `window`, `used` and, held on its forecast, `runs_out_at`, `Hold.Offer` —
  `offerWords`, `runLabel` "Run on Codex", `modelWords`,
  `offersToShow` / `rememberOffer` for pref `limits.offers.seen`) and
  `useOffers.ts` (`GET /api/limits/offers` whenever the roster's ids move,
  never for a viewer; `takeOffer`, `letOfferBe`), the Plan limits section at
  the top of the Usage panel (a bar per window with its forecast under its
  name, `.limit-forecast`, each open offer as a `.limit-offer` row with
  "Run on Codex" and "Let it wait", and on a machine whose
  Claude Code nobody reads, where to switch it on), the usage pill's tone
  and tooltip (with the forecasts), the machine's ⓘ rows (with the
  forecasts, amber for an early run-out), one toast per offer and device
  (`plan-offer-<id>`, its button the run, none for a viewer —
  `viewerToasts`), `LimitNotice.tsx` over the chat's
  composer (`Chat`'s `notice`, composed by `PaneArea`) with "Continue
  after the reset" / "Call it off", and the sidebar card's amber
  "stopped on its plan limit" (`limited` in `workspaces.ts`).
