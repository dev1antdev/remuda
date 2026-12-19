# internal/feed

- `internal/feed/` — the **activity**: what happened across the agents while
  nobody was looking. `push.Service.OnAlert` hears every alert the pushes
  carry, or would have carried without a subscribed device — a question
  after 10 s, a finish after 10 s (any turn), a watchdog note, a budget
  near or past its limit, a schedule
  that failed, a task that moved, a rejected workspace whose agent says
  it is ready again — and `feed.Service.Add` keeps it in `feed.json` (numbered,
  never given a number again: `feed-last.json` keeps the largest ever issued,
  so a cleared one is not reissued even after the newest go; `Max` 300 entries
  of other kinds beside `MaxRequests` 100 requests — an `input` or `waiting`
  entry of a pane — so a flood of other entries never pushes a question out).
  A new non-quiet entry comes `unread`, a quiet one is born read. `Mark(refs,
  read)` sets entries read or unread and `Clear(refs)` deletes read ones, both
  naming an entry by `(id, at)` so a number given again never reaches another;
  `Unread()` counts the unread, `Rev()` moves with every change of the list.
  `GET /api/feed?limit=` (up to 400) lists them; the roster carries `feed`
  (the newest id, for the toasts), `feed_rev` (for every caller: an open panel
  reads the feed again when it moves) and `unread` (not for a viewer) — the
  bell's dot. **What a device sent is a row too** (`internal/sent`,
  tested): every `/api/submit`, `/api/keys` and `/api/question/answer`
  (`Server.noteSent`) and the restart's own exit and `/restart`
  (`Restarter.Typed`, wired in app.go) add a `quiet` entry — "iPhone sent
  «yes» to api · w3:p1", the device's name from `auth.Devices.Name`, an
  agent key's name, else "an API client"; the text one line cut at 80
  runes, keys by their names (a combination by its parts, "Ctrl+A",
  "Alt+Enter")) — that `feed.LastID` skips, so it lights no bell; the panel
  draws it in the quiet colour. `features/activity/Activity.tsx` is the
  panel behind the bell (store panel `activity`): a `Dialog` that keeps one
  height with its filters pinned, by day or by agent (`group.ts`, tested:
  `groupByDay`, and `groupByAgent` under the per-device pref `activity.group`,
  default by time — one section per machine|pane by its newest entry,
  "Not tied to an agent" last), a row (`Row.tsx`) opens its pane and marks
  that entry read, its own button toggles read/unread, the head's visible
  "Mark all as read" acts on what the filters show, `InboxMenu.tsx` holds
  "Clear read…" (a confirm naming the count; `toClear` sends every shown
  read row, pinned ones too, and the server decides), an empty inbox and a
  filtered-out list say so through `Empty`, the alert settings at its foot;
  the palette has it too. Opening the panel marks nothing.
  **Requests without an answer** (`IsRequest`: `input` or `waiting` with a
  pane): `PendingOf` gives the page a hint from the last snapshot alone —
  `Standing` (wired in `internal/app` from the fleet and the watcher's
  snapshot: `asking` when its pane's raw status is blocked; `unseen` when its
  machine is not connected or its agent is there without a status yet) —
  carried as the not-stored `pending` field (`List` fills it on its copies),
  shown under the Unread chip and, on the newest `asking` request of a pane
  (`waitingBadges`, `inbox.ts`), as the "waiting for an answer" badge. A
  deletion never trusts that hint: `Clear` asks `StillAsks` (wired in
  `internal/app`), which reads the pane from its core itself (`AgentNow`:
  `terminal.get`, never the snapshot mirror that may lag) and keeps a request
  unless the pane is gone (`pane_not_found`), the agent left (the terminal is
  not `live`, or its own shell holds the prompt) or its status is a definite
  one that asks nothing — `working`, `idle` or `done`; `blocked`, an unknown
  or missing status, an unready machine and any error keep it (`StillAsksOf`,
  tested). No hook at all keeps every request. **Filters** (`filter.ts`,
  tested; `FilterBar.tsx`): a chip per family
  of kinds — questions, finished, watchdog, schedules, budgets,
  review (a collision too), machines, triggers (failed tests and the person's triggers), sent, other for a handover, a recovery, a test or a
  kind the page does not know — with its count for the machine chosen, the
  Unread switch (a request the server hints may still wait stays visible even
  read), a Select for the machine, Show everything; the pref `activity.filter`
  (per device, not synced), and the bell's tooltip says what is on.
