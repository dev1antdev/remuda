# internal/watchdog

- `internal/watchdog/` — notices agents that need a person: **stuck**
  (working ≥ 20 min with no transcript write for 20 min), **loop** (the
  last 6 tool calls of the current turn identical), **waiting** (blocked ≥
  15 min). A sweep a minute over `radar.Episodes()`; the inputs are
  functions wired in `main.go` (session file + mtime shared with the
  radar's recovery, the transcript's last turn for the loop check), so
  `watchdog_test.go` drives the rules without a core. A note goes on the
  pane (`radar.SetAlert` → `pane.radar.alert`, an amber `!` in the
  sidebar, cleared when the state moves on) and one push per episode
  (`push.Notify`, pref `watchdog`, default on, tagged with the episode's
  key `machine|pane|kind|<since>` so it is taken back once the pane's
  state moves on) with a reminder every 30
  min; the notification carries `actions` — Open, and **Send Esc**, which
  the service worker posts to `/api/keys` itself — refused or unreachable,
  it opens the page on the pane instead, as a choice does
  (`app/serviceWorker.test.ts` runs `sw.js` on stand-ins) — (a question's push
  carries its choices the same way, see `internal/push/CLAUDE.md`).
