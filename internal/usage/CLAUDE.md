# internal/usage

- `internal/usage/` — the **cost and context meter**. `prices.go` is Claude
  Code's own baked model catalog (read from the installed 2.1.322: twelve
  price tiers, 26 models, 200k vs 1M windows — Fable 5.2 and Mythos 5.2 at
  $8/$40, Haiku 5.5 with its long-prompt rates past 100k prompt tokens,
  `LongPrompt`, Sonnet 5.5's $0.10 cache reads; a newer id is listed before
  the older one its prefix matches, tested in `prices_test.go`) and its
  cost formula (the 1h cache tier, fast mode (`usage.speed`) from its own
  table — `FastRates`, for the models it names alone: Fable 5.2 and Mythos
  5.2 at $16/$80, Opus 5.5 at $8/$40, Opus 4.8 and 5 at $10/$50, Opus 4.6
  and 4.7 at $30/$150; any other model at its usual rates whatever the
  record's speed says — a prompt past a tier's long-prompt size priced whole at its long
  rates, ×1.1 when `inference_geo` is "us" — not on web search); `transcript.UsageOf` reads
  an assistant record's `message.usage` (`<synthetic>` records and
  `isApiErrorMessage` ones are skipped: no API call behind them), and
  `transcript.NewUsageScanner(path)` is the same for every format — a
  Codex rollout's `token_usage_record`s count too, tokens alone (no
  OpenAI price in the catalog: `unknown`, the model named as the file
  names it, the window from the file), in the meter, the report
  (`ScanRoots`: Claude Code's project files and Codex's rollouts, a
  rollout's project the encoded folder its head names, so a folder's
  budget covers both agents) and `remuda usage` on a remote. One API response is written as
  several records sharing `message.id` with the same usage — `Accumulator`
  counts an id once (the records sit together; the last wins), holding the
  pending one until the next id; `PriceTurns` (turns.go) prices a
  transcript's turns the same way for the chat, in a copy that is never nil — an empty conversation is served as
  `turns: []`. **Live meter**: `Tracker` keeps a sum per
  transcript file and, beside the live file a pane is bound to, the session it was resolved from;
  `Tracker.Answered(machine, pane, session)` answers the last response's model only when that
  session is still the pane's ("" otherwise) — the resume's model "as last used". It reads only its growth (`transcript.Reader.ReadFrom`: a
  seek locally, `tail -c +N` over ssh), at most every 20 s per file, whole
  lines only; `Tracker.ObserveSnapshot` takes every `events.Snapshot`
  (every agent pane's session file, and the files it continues after a
  compaction, read once and summed in — the reader's whole `Lineage`, so a
  second compaction loses no file; the file moved to opens with a copy of
  the old one's tail, the same responses, so each file keeps the message
  ids it counted, the earlier files are read first and a later one leaves
  out an id another counts (`elsewhere`), and a file holding only copies
  takes its context from its predecessor's last response; it runs off the poll's path with one
  in-flight read per machine, and a first read over 64 MB takes the tail
  only, `partial`);
  the roster pane carries `usage{model,name,context,window,cost,turns,
  tokens,speed,cache_at,cache_ttl}` — context = the last response's input +
  cache tokens, speed what it ran at ("fast" in fast mode, `internal/retire`'s
  word on a live pane), `cache_at` the unix ms when the request behind the last
  response began and `cache_ttl` the seconds the cache entry it wrote lives
  (300 or 3600; with `cache_at`, or neither). Each Claude Code file keeps a
  `cacheClock` (`cacheclock.go`), fed line by line in `read()`: the start of
  the request before the latest main-conversation response and the tier that
  response wrote (5 min if any of the write is in it, else 1 h). It comes from
  the live file alone, is cold after a compaction and after a rewrite, and is
  absent without an `api-request` record or after a response that only read (a
  hit restarts the read entry's own lifetime, which the transcript does not
  tell). It describes the newest entry only: earlier entries (an earlier 1 h
  breakpoint, a global system prompt) may outlive it, so its expiry means "may
  cost more" and no amount is claimed. The countdown is the page's agent line
  (`features/roster/promptCache.ts`, pref `radar.cacheCountdown`). Billing is
  unchanged.
  The live session's `<session>/subagents/*.jsonl` (listed in one round
  trip, `Reader.DirVersions`) and sidechain records count toward the pane
  too, less the copy of the parent's response a fork's file opens with
  — the number should agree with Claude Code's own. **Report**: `Scan` (`GET /api/usage?days=&machine=
  &tz=`, since = a local midnight) walks the machine's session roots for files
  written since, oldest first, each message id once across the files (a
  continuation's copied tail is credited to the session that made it),
  subagent files count toward their session, per day in
  the viewer's zone, per project/model/session; opencode has no files, so `ReadHost` asks `OpencodeSince` and
  `mergeReports` adds its answers (days, projects, models, sessions, the year's `Daily` too), while a pane's meter comes
  from `OpencodeUsage`'s session row and last answer; `usage.Collect` asks every
  connected host at once, and remotely the deployed binary runs `remuda
  usage -since -tz` (gated on the version, like search). UI: `features/usage/Usage.tsx` (📊 in the sidebar head, or the header pill),
  the pill in the header (fill bar · cost; its tooltip names the context as it stands, "418k of 1M", by `tokFine`; it wears a budget's tone when
  that is graver than the context's and says the budget in its tooltip,
  its width unchanged) and on radar rows from 50% up
  (amber 70%, red 90%), Chat's compaction notice from 80% with "Compact
  now" (`/compact` through submit). Prices are API-equivalent: on a
  subscription a measure, not a bill. The panel draws the spend, its plan
  limits and budgets (`UsageSections.tsx`); `ByName` is the catalog's way
  back from a name to an id. **The year**
  (after Orchi's Stats; `days.go`, `book.go`, `year.go`, tested on temp
  homes, a fake reader and a fake clock): `ScanRootsDays` is `ScanRoots`
  with `Report.Daily`, every local day folder by folder (`DayFolder`: the
  cost, tokens and responses, tokens by model, each session's first and
  last response that day; a subagent's are its session's), `remuda usage
  -daily` on a remote (`DaysScriptRoots`), `ReadHost` the one per-machine read
  `Collect` shares. `Book` (`OpenBook`, `<state>/usage-days.json`, 0600,
  a damaged file read as none, said once) keeps by machine and the
  viewer's zone the days that ended, each read once after it ended and
  never again (a day nobody worked kept empty); a shelf keeps the session roots it was read from, so a folder learned
  later reads the year again, while one forgotten as gone leaves the days already kept for it alone — a restart offers
  the same folders the reader kept, so it reads only today again, not the year;
  `Look(hosts, loc, tz)`
  answers the last `YearDays` 365 days from what is kept and starts, one
  read at a time per machine and zone, in the background, the read it
  lacks — from the earliest ended day never read, else today's midnight
  once today's reading is `TodayFresh` 2 min old (`DaysTimeout` 10 min,
  a failure said in the answer and tried again after `RetryAfter`); the
  days past a year are dropped, a zone nobody looked at for `ShelfIdle`
  60 days, a removed machine's (`Forget`, on `events.MachineRemoved`); a
  machine away answers what was kept and reads nothing. The answer
  (`Year`) is each machine's days as cells by folder index (`DayCell`
  cost, tokens, responses) and its folders over the year (sessions, the
  longest from first response to last, tokens by model), `reading` the
  ended days still being read, `busy`, `today_at`, `away`, `error`, and
  the models' `names`. Route `GET /api/usage/days?tz=` (no viewer link,
  no agent key). The page: `features/usage/YearSection.tsx` in the Spend
  tab under the chart, never for a viewer — the last 365 days as one SVG
  of squares, a path per level, Monday at the top, weeks as columns,
  the months named, today ringed and at the right end (the strip
  scrolls sideways inside its box wherever it is wider than the panel, a
  desk's included, and keeps room under the squares for an overlay
  scrollbar so a Mac's bar never lies on the Sundays), toned by Spend or
  Responses (pref
  `usage.heat`, synced), a hover, a tap or the arrow keys naming a day;
  under it the favourite model, total tokens, sessions, the longest
  session, active days of 365, the current streak (to yesterday while
  today has nothing yet), the longest streak and the busiest day, "…"
  while days are read ("Reading 365 days…", polled every 2 s while a
  read goes, a minute otherwise), the panel's machine pick followed, a
  folder hidden while the screen is shared left out of all of it and
  counted in a line; `heatmap.ts` the pure part, tested: `yearView`,
  `hiddenFolder` (a marked folder, one inside it, a workspace of the
  roster on it, a worktree of it), `heatGrid` (levels by the
  quartiles of the busy days), `cellAt`, `streaks`, `dayWords`,
  `lengthWords`.
