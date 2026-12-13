# internal/triggers

- `internal/triggers/` — **what a pane prints, and what it sets off**
  (tested: the built-in patterns on recorded lines, the rules, the dedupe,
  the actions on fakes, and the core itself running both built-in patterns on
  a throwaway server, and remuda-core the same way — `firesOnce` in
  internal/watch, a rule past Rust's compiled-size limit refused as
  `invalid_regex` there too). the core watches the rows (`pane.output_matched`, its
  Rust regex a line at a time, the last `lines` 40 rows of `recent`, a
  match told when it appears and once more when a watch begins with one
  standing); on a remuda-core machine the adapter hands the same watches
  to core's `events.subscribe {output}` (see `internal/core/CLAUDE.md`), which tells
  every matching row as it comes into the last rows, not only the first
  while one stands, and again every one standing when a watch's feed begins
  (a new watch, or the connection was lost) — so `OnMatch`
  remembers each row a watch matched lately (`maxStanding` 64), not only the
  last, by its text and, from a core that tells it, its place in the terminal
  (`pos`): a row told again as a stream opened is no news, while one that came
  in the gap is — even with the very text of one matched before; a core older
  than Core 34 tells no place, and the text alone is all it has; `Service.Watches` is the set for a machine's snapshot — the
  person's rules where they look, then two built-in ones on every pane, at
  most `MaxWatches` 200 a machine — past it the person's rules come before
  the built-ins and, within either class, the watches the stream holds now
  before the ones it does not (`Installed`, told by the watcher when a
  stream stands), so a pane that just appeared takes no watch of a pane
  that stands and a rule just saved still takes its place from a built-in
  (`TestANewPaneTakesNoWatchFromAPaneThatStands`,
  `TestAtTheCapAPersonRuleKeepsItsPlace`; the rest left out, logged once an
  hour). **Built in**: `ServePattern`, a dev server announcing its address
  (Vite, Next.js, CRA, Astro, webpack-dev-server, http.server, uvicorn,
  Flask, Django, Rails, Hugo, Jekyll, php -S, "listening on :3000"),
  `ServedAt` its port (none under 1024) → once the previews find the port
  listening (`Listening`, the server's own `listeners`, tried at 0, 1.5 and
  4 s) an `Offer{port, url, label, by, at}` on the roster as `pane.serves`
  for `OfferKeep` 15 min — a server saying it again while its offer of
  that port stands (one that restarts on every save) is the same offer,
  no new toast and no look at the ports — which the page offers once per
  device in the corner — "web serves on :5173 (vite) · Preview", `features/triggers/
  offer.ts` opening it through `/api/previews/open`, which opens only a
  port it finds listening; nothing opens by itself, a viewer gets no such
  toast. `TestsPattern`, a run that failed (go test's `--- FAIL:` and
  `FAIL  pkg  0.2s` — a tab is spaces by the time the core reads it — jest,
  vitest, pytest, cargo test, mocha, rspec, node's runner) → one
  `push.Notify` of kind `tests` ("Tests failed in api") per pane, never
  while its agent works (it is on it), never while a viewer has the pane's
  terminal open through this remuda (`core.Terminals.Viewers`: the person's
  viewers, never a link's), then quiet
  for `TestsQuiet` 30 min. **The person's rules** (`rules.go`,
  `triggers.json` in the state dir, 0600, replaced whole, at most
  `MaxRules` 50): `Rule{name, machine, dir, match substring|regex,
  pattern, action push|feed|preview|task, column, enabled}` — everywhere,
  every folder of a machine, or a folder and what is under it (`Covers`:
  the pane's workspace folder or its shell's). A rule's folder is named the
  way its machine names it (`Machine.Canonical`: a symlink resolved, on the
  machine, so it meets the sessions' own folders) when the list is saved.
  `Check` refuses a pattern
  with a line break, a regex Go cannot read or the core's Rust one would not
  or reads otherwise (`coreapi.CompileRegex`: octal escapes, `\Q…\E`, `\<`,
  nested classes and the rest), one every line matches; `Try` and the
  built-in patterns read rows the way
  the core does, Unicode classes and all;
  the actions push (kind `trigger`, so the feed and the webhooks hear it),
  a row in the activity alone (kind `trigger`), or a preview offered as the
  built-in one does, each at most once a `RuleQuiet` minute per pane; in a
  muted folder (`Service.Muted` = `push.Service.Muted`) a push is silenced
  as any push is and no row goes into the activity. **What is news** (`OnMatch`):
  a row the watch matched lately (any of its last `maxStanding` 64) told
  again as a stream opened, or through two streams at once (`dupWindow`
  3 s), is that row again; a row standing
  when a watch began on a pane that was there before (`Fresh` and not
  `Carried`, the pane first seen in a machine's first snapshot or more
  than `newFor` a minute ago) is where things stood — a pane born while
  watched prints its first rows as news. Routes
  (`internal/server/triggers.go`, the person's only): `GET /api/triggers`
  (the rules, the core's refusals by machine, the built-in patterns, the
  cap), `PUT /api/triggers` (a rule's machine one the fleet knows), `POST
  /api/triggers/try {machine, pane, rule}` (`Try`: the rows of the pane's
  last `TryRows` 500 the rule matches, the last `MaxShown` 20, a preview's
  port). The page: `features/triggers/` — `TriggersDialog.tsx` (dialog
  kind `triggers`: "Triggers…" in the workspace's ⋯ menu with its folder,
  listing the rules that look at it, and the palette's "Triggers…" for
  every rule and "Triggers in “x”…"), `TriggerForm.tsx` (the fields and a
  Test on a pane of the workspace, else of any machine), `triggers.ts` the
  pure part, tested: `ruleWords`, `scopeOf`, `looksAt`, `withScope`,
  `draftCheck`, `offersToShow`, `offerWords`, `rememberOffer` (pref
  `serve.seen`, the newest 30, an offer older than `OFFER_FRESH` 10 min
  never toasted). The webhooks' kinds `tests` and `trigger`, the
  activity's Triggers family.
