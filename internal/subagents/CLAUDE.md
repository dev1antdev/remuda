# internal/subagents

- `internal/subagents/` — **how many subagents each Claude Code agent
  runs, and the first of them by name**, for the sidebar's tree (tested on fakes: the cadence, the watched
  window, forgetting, one sweep per machine, a failed read): `Tracker`
  hears every `events.Snapshot` (`Observe`: the Claude Code panes and
  whether the core reports each working, a pane gone or no longer Claude
  Code's dropped), `events.PaneStatus` to `Gone` and
  `events.MachineRemoved` (`Forget`), and reads through
  `chat.Service.RecentSubagents` — `Reader.RecentSubagents` over the
  pane's live session file, `SessionFile` followed through compactions
  as the chat finds it: the folder listed in one stat round trip, a
  script over ssh on a remote, and only the subagents whose transcript
  moved within `QuietAfter` read (tested), since one silent longer is
  quiet or done, so the hundreds a long session spawned and left are
  never fetched — counted by `CountOf(session, list)` into
  `Count{Working, Session, List}` (the quiet and the finished ones are
  not counted: telling them apart would mean reading every one): the
  oldest `MaxListed` 5 at work by `Started` as `Working{ID, Description
  (its kind when it has none), Doing}` — the tool call it is on in a few
  words, `doingOf`: "Read · service.go", "Bash · go test ./..." — and
  `Session` the live file's id (`chat.Service.RecentSubagents` answers
  it beside the list, the file's stem through `rpath`), which the
  transcript viewer opens a subagent of; a count is `same` by its figure,
  its session and its list. A pane the core
  reports working, or a resting one whose last count had a subagent
  working (subagents run on while the parent rests), at most every
  `WorkingEvery` (10 s), until none is; any other agent pane — one with
  a quiet subagent too, which may never finish — every `RestingEvery`
  (60 s);
  one sweep in flight per machine, off the watcher's goroutine, a machine
  not `Ready()` skipped; nothing read unless the roster handler's `Touch`
  came within `WatchedFor` (a minute), so a page nobody reads costs
  nothing, and a Touch reads what is due at once. A failed read keeps the
  last count and is logged once an hour per machine (`ComplainEvery`); a
  read whose pane was forgotten meanwhile writes nothing. A count that
  moved calls `OnChange` (the live hub's `RosterChanged`). The roster's
  `pane.subagents {working, session, list}` (nil while none works or
  nothing was read yet).
