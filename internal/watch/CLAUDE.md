# internal/watch

- `internal/watch/` — **the only poller**: every machine's
  `SessionSnapshot` whether or not a browser is open, **asked for the
  moment the core says something moved** (`stream.go`, tested on a fake
  `coreapi.API` and its `EventStream` in `stream_test.go`,
  `stream_fail_test.go` and `stream_quiet_test.go`, and on a throwaway
  remuda-core: `triggers_core_test.go` has a trigger fire once through new
  streams, `firesOnce` in `triggers_live_test.go`):
  one `Subscribe` per
  machine (`coreapi.API.Subscribe`) holding the global kinds — a
  workspace, tab, worktree or pane made, closed, renamed, moved or
  focused, an agent detected, a pane exited, a layout updated
  (`urgentKinds`) — every pane's `pane.agent_status_changed` (the core binds
  that one to a pane, so the set follows the panes) and the output watches
  `Watcher.Outputs` names (`internal/triggers`), which is told the watches the stream subscribes to now, so at the cap
  a standing watch is never taken for a pane that just appeared; a stream's subscriptions
  are fixed, so a pane made or gone, or a rule changed (`Resubscribe`), is
  a new stream — opened before the old one closes — never more than two.
  A move the snapshot asked for is kept pending for the rest of its burst
  (`eventDebounce`), so the watches asked of a machine move no faster than
  they did, at most one set per burst; a pane
  that appears and goes within that rest swaps no stream at all, and a
  stream that opens meanwhile subscribes to the set that stands
  (`TestAPaneThatComesAndGoesSwapsNoStream`,
  `TestAStreamOpeningWhileASetSettlesHoldsTheOneThatStands`); a later
  snapshot replaces the set still settling without moving its rest, so the
  one stream that opens holds the latest topology and a status event cannot
  push a watch out (`TestASettlingSetTakesTheLatestTopology`,
  `TestASettlingSetIsNotPushedOutByTheSameSetAgain`); a rule changed, or a
  refusal taken again, is promoted at once
  (`TestARuleEditPromotesASettlingSetAtOnce`);
  every stream
  that opens is followed by a snapshot, so what moved before it stood —
  a new pane's agent already at work, anything in the gap — is
  not missed, and a new stream that could not open while the old one
  stands is tried again (`swap`), never left holding the old set until
  the panes move once more. Any event asks
  the loop for a snapshot (`pace.go`): `eventDebounce` 150 ms for the rest
  of its burst, never closer than `localGap` 500 ms / `remoteGap` 1 s to
  the last, the pace a client that must ask for a snapshot needs; a client
  whose snapshot is its own (`coreapi.API.SnapshotFromMemory`, which
  remuda-core's adapter answers) waits only `memoryDebounce` 10 ms and
  never a gap, so an agent's status reaches the roster as the core says it
  (`pace_test.go` measures both at the paces that ship). `pane.updated`,
  which an agent's spinner fires several times a second through its title,
  only within `lazyGap` 5 s of the last. While
  the stream stands the poll is the safety net, every
  `localStreamingEvery` 15 s / `remoteStreamingEvery` 20 s; without it,
  today's 2 s local and 4 s remote, the moment it ends. A stream that
  ends, a reconnect, or the core's `events_lost` (the core closes the
  connection after it) is a snapshot now and a new stream, the old one
  closed here whatever ended it, and the next one carrying its watches
  (`Carried`), so a row
  that stood through the gap is no news and one that came in it is; a
  stream that cannot be opened, or one that ends, is tried
  again `streamRetry` 1 s → 30 s apart, reset by one that stood a minute,
  a set that
  moved trying at once — never sooner than that, never in a loop; a
  `pane_not_found` (a pane gone under the subscription) is a snapshot
  too; a core refusing the person's watches (`invalid_regex` alone) the set
  again without them, told to `Watcher.Refused` and left out until they
  change, the refusal standing while they are; a core too old for the
  stream itself (`invalid_request`) keeps today's pace, asked again every
  5 min, said once in the log. A stream's error that is no refusal marks
  the machine dead (the adapter's transport hook), so a dead remote is
  noticed at once, and the reader goroutine ends with its stream.
  An output match goes on the bus as `events.OutputMatched` for every
  watch whose pattern the row matches (the core names no subscription; a row
  remuda-core told goes to the watch that told it alone, `coreapi.Event.Watch`,
  so a new rule's standing copy never reaches an old rule matching the same
  row, `standing_test.go`), with
  `Fresh` (within `freshFor` 2 s of its stream's start: the core tells a match
  already standing on the screen when a watch begins — an older core's clock
  alone; remuda-core says it of every row, `coreapi.Event.Standing` from its
  `fresh`, and its word stands either way: a row it told late, a core telling
  at most 256 rows a look, still stood, and one printed live as the stream
  opened is news, `standing_test.go`) and `Carried` (the
  stream before held that watch too, looking for the same thing: a rule
  edited is a new watch), the row read again in the core's dialect
  (`coreapi.CompileRegex`). Handlers read its cache
  (`Snapshot` returns the last good snapshot plus the last error, `Pane` one
  pane with the snapshot it stands in — nil for a pane or a machine it does
  not know, and for a watcher that is nil — `LookupPane` the same in one
  read with the watcher's own error, and `WorkspaceLabel` its workspace's
  name) and never ask the core inline; mutations call `Refresh`.
  It publishes `events.Snapshot` — once the snapshot is in its cache, so
  an ear asking `Snapshot` about the panes is told of the same one (tested)
  — and one `events.PaneStatus` per pane
  status transition (push, the restarts and the radar hear them); the
  first snapshot of a machine only seeds state — a reconnect must not
  replay a day of alerts. A status move reaches the roster in about a
  quarter of a second (measured on a throwaway core), where the 2 s poll
  took up to two.
