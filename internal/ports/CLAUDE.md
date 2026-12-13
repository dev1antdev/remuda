# internal/ports

- `internal/ports/` — **the live ports of the workspaces** (tested on
  `shell.Fake` and on a server the test starts and stops): `Tracker` reads
  every connected machine's listeners but a Windows PC's
  (`Server.PortTargets`: `preview.ScriptKnowing` with the pids it knows,
  `Recall`, `Parse` with `Server.PreviewSkip` (which adds code-server's port
  and skillshare's), `Match` against
  `previewFolders`, the floating terminal's left out)
  every `Every` 15 s while the roster was read within `WatchedFor` a minute
  (`Touch`, from the roster handler) and, for the machine the status bar
  shows alone, every `QuickEvery` 5 s while the bar asked about it within
  `QuickFor` 20 s (`Hurry(machine)`, from `/api/resources` and `/api/ports`:
  the others keep the roster's pace, so a bar on a Pi's page does not
  triple the looks at every machine of the fleet); one read at a time per
  machine, a failed read keeping the ports before it with its reason and
  the time they were read (logged once an hour), `OnChange` the live hub's `RosterChanged` — also when a
  read follows a stale reading, whose ports the roster had dropped. `For`
  is a workspace's `[]Port{port, process, label, pid, address}` —
  `AddressOf`: localhost:5173, *:8080 — the roster's `session.ports`
  (nothing once a reading is older than `StaleAfter` 2 min), the contract
  the sidebar's card shares; `Of` the machine's whole reading, its other
  listeners too, not read while stale (the bar then counts "…", not 0, and
  `/api/ports` names no `at` until a reading). `Stop(host, skip, pid,
  port)` looks afresh and sends `kill -TERM` only to that very pid on that
  very port among the listeners the person may stop — never remuda's,
  remuda-core's, ssh's, Tailscale's, an agent's, a skipped port's or another user's
  (`ErrNotListening`, a 404). Routes `GET /api/ports?machine` and `POST
  /api/ports/stop {machine, pid, port}`, the person's only, at the page's
  press after its confirm.
