# internal/live

- `internal/live/` — **the page's one event stream**, so the screens
  reload when something moved instead of polling for it. `Hub`:
  `Subscribe()` is one page's stream (`Events`, `Watch(keys)` — the
  panes it shows as `machine|pane`, at most `MaxWatched` — `Close()`);
  `RosterChanged()` books a check of the roster's fingerprint
  (`Inputs.Fingerprint` = `server.RosterETag`, the roster as served,
  hashed) at most every `Debounce` 300 ms and announces `{topic:
  "roster"}` only when it moved, and builds nothing while no page is
  connected (the first page to come hears the first check, tested) —
  app.go calls it on every
  `events.Snapshot`, `JobDone`, `MachineRemoved` and alert (`OnAlert`),
  so the sidebar, the badges, the meters, the vitals and the bell's dot
  all ride on it; `PaneChanged(machine, pane)` (every `events.PaneStatus`)
  tells the pane's watchers at once; `QueueChanged(machine, pane)` (`notequeue`
  through app.go) tells them `{topic: "queue", machine, pane}` at once when
  the pane's queued notes moved, no version in it; `Run` ticks `Tick(now)`, which stats
  every watched pane's conversation (`Inputs.Version` =
  `chat.ConversationVersion`: the live file's version and its subagents'
  stamp, `Reader.SubagentsStamp`, no file read) every `LocalEvery` 1 s
  locally and `RemoteEvery` 3 s over ssh and announces `{topic: "chat", machine, pane, version}`
  when it moved — the first version seen is remembered, not announced.
  A page whose `queue` (64) is full drops frames and blocks nobody; its
  polls, slower, are the safety net. `GET /ws/events`
  (`internal/server/live.go`, coder/websocket like `/ws/pane`, behind
  the token and csrfGuard) carries the events out as JSON text frames
  and `{"sub": [keys]}` frames in, pings every 30 s, and closes with
  "remuda is stopping" when the hub does (`live_test.go` covers the
  debounce, the cadences, the watchers, the slow page, the close).
