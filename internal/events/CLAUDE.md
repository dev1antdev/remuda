# internal/events

- `internal/events/` — the in-process bus: `PaneRef`, `PaneStatus` (To is
  `Gone` for a closed pane), `Snapshot`, `MachineRemoved`, `JobDone`.
  `Subscribe` / `Publish` are typed, synchronous and in
  subscription order; the watcher and the jobs publish, push, the
  restarts, the radar, the review badges, the meter and the vitals
  subscribe — in `internal/app`.
