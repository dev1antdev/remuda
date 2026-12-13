# internal/feed

- `internal/feed/` — the **activity**: what happened across the agents while
  nobody was looking. `push.Service.OnAlert` hears every alert the pushes
  carry, or would have carried without a subscribed device — a question
  after 10 s, a finish after 10 s (any turn), a watchdog note, a budget
  near or past its limit, a schedule
  that failed, a task that moved, a rejected workspace whose agent says
  it is ready again — and `feed.Service.Add` keeps it in
  `feed.json` (300 newest, numbered); `GET /api/feed?limit=` lists them, the
  roster carries `feed` (the newest id) so the bell shows a dot when it is
  past pref `feed.seen` — or below it, the activity started over on a new
  state folder or another machine at the same address (`unread` in
  `features/activity/group.ts`, tested). **What a device sent is a row too** (`internal/sent`,
  tested): every `/api/submit`, `/api/keys` and `/api/question/answer`
  (`Server.noteSent`) and the restart's own exit and `/restart`
  (`Restarter.Typed`, wired in app.go) add a `quiet` entry — "iPhone sent
  «yes» to api · w3:p1", the device's name from `auth.Devices.Name`, an
  agent key's name, else "an API client"; the text one line cut at 80
  runes, keys by their names (a combination by its parts, "Ctrl+A",
  "Alt+Enter")) — that `feed.LastID` skips, so the bell stays
  dark and `feed.seen` does not move for it; the panel draws it in the quiet
  colour. `features/activity/Activity.tsx` is the panel behind
  the bell (store panel `activity`): by day (`group.ts`, tested), a row
  opens its pane, the alert settings at its foot; the palette has it too.
  **Filters** (`filter.ts`, tested; `FilterBar.tsx`): a chip per family
  of kinds — questions, finished, watchdog, schedules, budgets,
  review (a collision too), machines, triggers (failed tests and the person's triggers), sent, other for a handover, a recovery, a test or a
  kind the page does not know — with its count for the machine chosen,
  a Select for the machine, Show everything; the pref `activity.filter`
  (per device, not synced), and the bell's tooltip says what is on.
