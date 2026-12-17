# internal/backup

- `internal/backup/` — **the cockpit's state copied to another machine**
  (tested on temp dirs, a live WAL database and `shell.Fake`), since a
  cockpit on a Raspberry Pi lives on an SD card. `Snapshot` packs the
  state dir as one gzipped tar in memory — the dir followed through a
  symlink, and refused when it holds no `token`, since a copy of an empty
  or a wrong folder would count as a good night and push the real copies
  out: every file but the cockpit's own `token` — left out, so a copy on
  another machine does not sign anyone in as the cockpit; the next start's
  `LoadOrCreateToken` mints one — each SQLite
  database through SQLite itself (`VACUUM INTO` over a read-only
  connection, its path escaped as a URI by `databaseURI`, a `#` or `?` in
  a folder's name else ending it early: a consistent copy of a `tasks.db`
  the server is writing, its WAL included), the `tailscale/` node state (so a restore on a new
  machine keeps the tsnet node, its address and every device's sign-in)
  without its `*.txt` logs; never `ssh/` (the masters' sockets),
  `backups/` (the copies this machine keeps), `timelapse/` (the agents'
  recordings, `internal/timelapse`: up to 200 MB of screens), `undo/` (the
  turns kept to be undone, `internal/undo`: up to 200 MB of patches), `search/` (the
  conversation search's index, `internal/search`: copies of transcript texts, rebuilt on the other machine),
  the door's `agent-door.lock.*`, `serve.lock`, a `-wal` /
  `-shm` / `-journal`, a `.log`, a file the atomic writer is still
  writing (`name.123456789`, a number of any length; the tailnet node's
  `name.tmp123456789`; `.partial`, `.new`); a `remuda-backup.json`
  manifest at the root (format, host, version, time, files), at most
  `MaxSnapshot` 256 MB. `Service` (`backup.json` in the state dir:
  `Settings{machine, at "HH:MM", keep}`, the last run and the last good
  one, the failures in a row) takes it nightly at the person's time in
  the cockpit's zone (`Due`: the time came since the last run, or the
  last run failed an hour ago; a target not connected yet is waited for
  `WaitForTarget` past the time; `Loop` ticks a minute) and on demand
  (`Run`, one at a time, `ErrBusy`), writes it to the target as
  `<name>.partial` through `Target.PutFile` (a `*machines.Machine`: the
  ssh master, or a local write), then `FinishScript` moves it in place,
  0600, clears the `.partial` copies cut-off runs left, and removes every
  copy past the newest `keep`; the target is a machine of the fleet
  (`Manager.List`: a `-server` host never, a copy on its own disk dying
  with it — refused by the route and by `Target` in `internal/app`; a
  cockpit's own machine needs no core to take one); the folder is the
  target's remuda state dir `backups/<cockpit>/` (`FolderScript`, the
  door's own reckoning of the dir) or, on the cockpit's own machine,
  under its own state dir (a second instance's is its own). A failure
  is one `push.Broadcast` per run of failures (kind `backup`, so the
  feed has it, the webhooks' kind `backup`, the activity's Machines
  family). Routes (`internal/server/backup.go`, the person's only): `GET
  /api/backups`, `PUT /api/backups {machine, at, keep}` (a machine the
  fleet knows, "" for none; under `-server` never the host itself, a 400:
  a copy on the disk it copies dies with it), `POST /api/backups/run` (409 busy, 400 no
  machine, 502 the reason), `GET /api/backups/files` (`ListScript`,
  newest first). `remuda backup now|list [-addr]` asks the running
  service with its state dir's token; `remuda restore [-yes] <file>`
  refuses while the dir is held (`state.Held`: a lock that cannot be
  read counts as held; saying the service's stop command),
  reads the archive (`Read`: a manifest of format 1, no absolute or
  `..` names, folders and regular files only), confirms, and `Restore`
  moves the dir aside as `<dir>.before-restore-<time>`, unpacks into a
  fresh 0700 one (every file 0600 or tighter) and carries the aside dir's
  `backups/`, `timelapse/`, `undo/` and `skillshare/` over (`keptHere`: this machine's, not the
  cockpit's); a failure puts the old dir back. A copy holds the
  state dir alone: the machine's own `~/.ssh` (its key, the hosts it
  reaches) is not in it, which `restore` says when it is done. The page: Settings ›
  Backups (`features/settings/BackupSection.tsx`, `backupApi.ts`,
  `backup.ts` tested: `bytesWords`, `lastWords` — a failure followed by
  how old the newest good copy is, or that there is none — `nextWords`,
  `validTime`) — the machine (none by default: nothing is copied before
  one is picked), the time, how many stay, the last run, the next, Back
  up now, the copies there; never for a viewer.
