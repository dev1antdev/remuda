# internal/proc

- `internal/proc/` — a child process's group (`Group`: its cancel ends the
  whole group; the process alone on Windows) and a detached start
  (`Detach`: a session of its own, `CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS`
  on Windows), `_unix.go` / `_windows.go`, so remuda builds for Windows.
