# internal/progress

- `internal/progress/` — **each agent pane's own progress line**, written by the agent through the cockpit's door and
  carried on the roster as `session.progress` for its workspace's card, apart from the person's note (`internal/notes`).
  One update per pane, the newest replaces the older; `Text` folds it to one line (line breaks and tabs to spaces,
  whitespace collapsed, ends trimmed) and refuses past `MaxText` 200 characters or any control character (U+2028/U+2029
  included); empty text clears the pane's own update; the cockpit sets the agent (`pane.AgentName()`) and the time
  (`at`). Kept in `progress.json` in the state dir (0600, written through `state.SaveJSON`, a damaged file logged once
  and read as none), surviving a remuda restart. An update lives only with **its own terminal**: the record keeps the
  pane id, the workspace and the terminal's `created_ms` (`coreapi.PaneInfo.CreatedMs`), and `Observe(machine, snap,
  first)` (the app's `events.Snapshot` subscription, before `hub.RosterChanged()`) deletes it when the pane is gone, its
  address belongs to another terminal (`created_ms` differs) or it sits in another workspace — never moved onto another
  card. **Outdated** (`outdated: true`, sticky until the pane publishes again) is for the same terminal whose agent
  session ended: no agent, another agent, a different known conversation id, or a watch gap (`first`: a record still
  without a session is outdated at once and never adopts one later; a session is adopted only on non-first snapshots).
  A finished turn is not an end. `Forget(machine)` drops a removed machine's updates. `Of(machine, snap, workspace)`
  re-checks the own terminal against the snapshot the roster builds from (a read can run before `Observe` cleaned up),
  current first and newest first in each group. Who writes: an agent's key (`PUT /api/progress`, the one write it
  makes, its machine from the key, for a remote only with `Machine.DoorKey()`) or the person's token with `machine`; a
  viewer is refused. Who reads: the roster (`internal/roster`).
