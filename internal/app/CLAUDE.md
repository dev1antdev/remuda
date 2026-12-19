# internal/app

- `internal/app/` — the composition root: `Run(ctx, Options)` builds every
  service, lists who hears which event (the one place the subscriptions
  live), starts the loops and serves. Nothing here does work of its own.
  One thing it removes: `dropTaskList` deletes `tasks.db` and its `-wal` /
  `-shm` from the state dir at start, once, logging when it did — the
  person's task list moved to their Jira site and nothing opens the file.
  Every writer of a checkout asks `WhoHolds` (`holders.go`: `holderOf`, with
  herdr's unseen agents first, and `holderSeen` without) which is
  `internal/checkout`'s `HolderIn` over the watcher's snapshot and the turns
  still ending — one answer, one semantic, for the Git lens, Changes, a pull,
  an undo, a worktree's operations and the removal of a leftover. An agent in a
  nested worktree holds its own checkout, while a pane whose shell works in the
  checkout still holds that one.
  Hooks of the activity are wired here: `Standing` (the hint from the fleet and the watcher's snapshot) and
  `StillAsks` (the direct `AgentNow` of a request's core before it is cleared).
