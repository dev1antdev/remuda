# internal/state

- `internal/state/` — the one state dir (`<user config dir>/remuda`, 0700 — `%APPDATA%\remuda` for remuda.exe on Windows,
  or `REMUDA_STATE_DIR` for a second instance beside the real one)
  and the one atomic 0600 writer (the file synced to disk before its
  rename and the folder after it, so a power cut on a Raspberry Pi's SD
  card leaves no name on an empty file); token, machines.json, vapid.json and
  push-subscriptions.json all live there. A serving remuda holds the dir's
  lock (`Hold` / `Held` in `lock.go`, a flock on `serve.lock` that goes
  with the process however it ends, tested; on Windows the file opened
  shared with nobody, `lock_windows.go`) so `remuda restore` can refuse.
