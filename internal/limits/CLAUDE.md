# internal/limits

- `internal/limits/` — **the plan limits**: how much of each agent's
  subscription is spent, before an agent stops on it (tested). **The
  sources are the providers themselves**, read on each machine by its own
  `remuda limits` (`cmd/remuda`, `ReadHere` in `here.go`): Claude Code's
  `GET api.anthropic.com/api/oauth/usage` with the OAuth token from macOS's
  Keychain (`Claude Code-credentials`, `-w`, once: exit 0 is the secret, 44
  no item, anything else `locked`, as 36 over ssh on GOG) or from
  `~/.claude/.credentials.json` — a valid token wins, the latest expiring
  of them, an expired one only when none is valid (`expired`, no request);
  its `five_hour`/`seven_day` windows (`utilization_precise`, else
  `utilization`), each `limits[]` `weekly_scoped` as a `week` window with
  `Scope` ("Fable"), and an Enterprise seat's `extra_usage` as a monthly
  `Spend` (`used`, `limit`, `percent`, `currency`) — `claude.go`; Codex's
  `codex app-server` JSON-RPC `account/rateLimits/read` (`primary`,
  `secondary`, `planType`; a sign-in refusal `signed_out`, null
  `rateLimits` `no_subscription`; no `codex` on PATH is no account) —
  `codex.go`; OpenCode Go's `GET opencode.ai/zen/go/v1/usage` with the
  active `opencode-go` key in opencode's database
  (`transcript.OpencodeDBHere`, read-only; no key is no account;
  403/EntitlementError `no_subscription`, HTML or 401 `refused`) — its
  `rolling`/`weekly`/`monthly` windows as `5h`/`week`/`month` and plan
  `go` — `opencodego.go`. Every answer's codes: `expired`, `locked`,
  `signed_out`, `refused`, `no_subscription`, `rate_limited` (with the
  429's `Retry-After`, default 300 s, at most an hour) and `failed`
  (`Detail`, "HTTP <code>" or our own few words); `Reading` is
  `{windows, accounts, wrapped}`, `Window{Agent, Name 5h|week|month|<n>m,
  Scope, Used %, ResetsAt, At, Forecast}`, `Account{Agent, Plan, Spend,
  Error, Detail, At, RetryAfter}`, the reset ones left out, ordered
  claude, codex, opencode-go; 5h, week, month; the plan's own before a
  scoped one. **The credentials stay on their machine**: tokens travel only
  in an `Authorization` header to their own provider, never in argv, env,
  output, an error or the `Reading`; remuda writes, refreshes and logs
  none (`TestReadHereLeaksNoCredential`). `Service` (`internal/app` wires
  it): every `events.Snapshot` asks `Refresh` (at most every `Every` 5 min
  per machine, never two at once, nor before a 429's wait the sweep keeps
  as `until`). Every read that lands announces the roster (`Changed`): its
  `at` is the page's "read N min ago". A machine removed (`Forget`) moves
  its generation: a read begun before writes, warns and announces nothing,
  and its sweep's end leaves a re-added machine's sweep alone. `Read` runs
  the machine's script — `script.PATH`, then the
  version guard `script.Remuda` and `<bin> limits`, else the legacy
  sources marked `legacy\n` (an older remuda there: the newest
  `rate_limits` line of Codex's rollouts of the last 8 days in
  `~/.codex/sessions` and the folders a Codex named — `transcript.RootsFor`
  / `NamedRoots`, `TestScriptReadsACodexHomeItsAgentNamed` — and the
  snapshot `remuda statusline` keeps in remuda's state dir there,
  `claude-limits.json`, with `wrapped` when that wrapper is in Claude
  Code's settings; `Script` and `Parse`, legacy only). A failed agent keeps
  its last plan, spend, `At` and its not yet reset windows beside the
  error (`carryOver`); an agent absent from an answer loses its windows.
  The roster carries `machine.limits {windows, accounts}` less the windows
  reset since (a machine away keeps its reading); `warn` pushes through
  `push.Notify` (kind `limits`, a tap opens the Usage panel, the webhooks'
  kind `limits`) at 80 % and at the limit once per window — keyed by the
  machine, agent, window, scope and reset minute, rounded to the nearest
  (`alertKey`: a provider's reset a fraction of a second either side of the
  minute is one window), so each machine's own account warns; scoped
  windows warn too, a spend limit does not — kept in `limits.json` across
  restarts and dropped a minute past its reset (`keyExpired`). A key of
  v0.27.0 and before (`agent|name|minute`, one for the fleet) still counts
  for an unscoped window within the minute either side (`legacyKeys`), on
  every machine, until it goes. **`remuda statusline`**
  (`statusline.go`, `RunStatusline`): as
  Claude Code's status line, it keeps the limits Claude Code hands it
  (`claude-limits.json`, written only when they moved, at most a minute
  stale), then runs the person's own status line with `StatuslineTimeout`
  and prints what it prints; nothing it does fails the status line.
  `remuda statusline install|status|uninstall [-host H]`
  (`InstallStatusline` / `UninstallStatusline`, `setup.Statusline` for a
  remote, refused by a remote remuda too old to have it) wraps
  `statusLine` in `~/.claude/settings.json` — the one write remuda makes
  under `~/.claude`, only when the person runs it by hand (Updates offers
  no such row): the file is copied to `claude-settings.backup.json` and
  the replaced setting kept in `statusline.json` in remuda's state dir
  first, the other settings keep their order (the top level read token by
  token), a settings file kept as a link (a dotfiles folder) stays one —
  the file it names is rewritten — uninstall puts the person's own back
  (from `statusline.json`, else the backup's, else nothing changes and it
  says so) and leaves a status line changed since alone; tested in a temp
  HOME only. **The limits seen coming** (`forecast.go`, tested): every
  reading's windows join their recent readings (`notePaceLocked`: keyed by
  the machine and the window's own key, once by the moment the agent
  reported it, a reading closer than a six-hundredth of the window to the
  one before taking its place, at most 200, kept in
  `limits-pace.json`, written at most every 10 minutes once they moved); a
  machine whose own key has no readings yet takes a legacy key's
  (`legacyPaceLocked`), the legacy key going at its reset; `Forecast` is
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
  own windows of the agent, the plan's own alone (a scoped window holds
  nothing), no other machine's — holds at `HoldAt` 95 % or when the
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
  schedule's `Hold`. `Offer` keeps the offer in `limits.json` (an offer
  kept under a legacy episode, from v0.27.0 or before, stands:
  `offeredLocked`) and pushes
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
  `machineWindows` that machine's windows not reset in the server's order,
  `limitTone` amber from 80 % / red at the limit, `gravest`,
  `windowTitle` "weekly · Fable", `limitWords` "Claude 5 h: 62 %, resets
  14:00", `resetForHit` the reset a stopped agent waits on — the latest of
  its unscoped windows at the limit, since a full week still blocks once
  the 5 hours come back, a scoped window never — `spendWords` "$91.23 of
  $1,500.00", `errorWords` / `errorShort` why an agent failed,
  `planWords`, `forecastWords` "runs out ≈ 15:40 at this pace" / "lasts to
  its reset at this pace", `forecastTone` amber for a run-out 30 min or
  more early, `limitLine` a window and its forecast for a tooltip),
  `offers.ts` (pure,
  tested: `holdWords` the held window in the page's words — an offer carries
  its `window`, `used` and, held on its forecast, `runs_out_at`, `Hold.Offer` —
  `offerWords`, `runLabel` "Run on Codex", `modelWords`,
  `offersToShow` / `rememberOffer` for pref `limits.offers.seen`) and
  `useOffers.ts` (`GET /api/limits/offers` whenever the roster's ids move,
  never for a viewer; `takeOffer`, `letOfferBe`), the Plan limits section at
  the top of the Usage panel (the panel's picked machine, or every machine
  with limits — rows named by their machine when several — the plan beside
  the agent's name, a bar per window with its forecast under its name,
  `.limit-forecast`, a spend row and an error line per account, each open
  offer as a `.limit-offer` row with "Run on Codex" and "Let it wait"),
  the status bar's limits of the machine on screen (`features/statusbar`,
  web/src/app/CLAUDE.md), the usage pill's tone and tooltip and the chat's
  limit notice of the pane's machine (with the forecasts and the scoped
  windows), the machine's ⓘ rows (with the forecasts, amber for an early
  run-out, and its accounts' plans, spend and errors), one toast per offer and device
  (`plan-offer-<id>`, its button the run, none for a viewer —
  `viewerToasts`), `LimitNotice.tsx` over the chat's
  composer (`Chat`'s `notice`, composed by `PaneArea`) with "Continue
  after the reset" / "Call it off", and the sidebar card's amber
  "stopped on its plan limit" (`limited` in `workspaces.ts`).
