# internal/script

- `internal/script/` — every POSIX script remuda runs is built with it:
  `ReadGit` (git for any read that diffs or lists a checkout: no optional
  lock, no fsmonitor hook, no stat refresh, so an agent's `git add` never
  meets an index.lock of ours; `script/readtest.LeavesIndex` checks a script
  for it on a real checkout), `Quote`, `SkillsharePending` (a subshell that
  succeeds on a Windows machine where skillshare's old
  `%USERPROFILE%\.config\skillshare` path is still there — a folder, a
  file, or a symlink to either, as `migrateDir` renames whatever exists —
  and whose next run might move it and follow with a rewrite of its config:
  environment names
  read case-insensitively, and it errs toward "pending" — no automatic read
  runs skillshare there; the one skip needs XDG_CONFIG_HOME spelt as a
  Windows path naming `%USERPROFILE%\.config` itself, since a `/c/…` value
  may reach skillshare unconverted), the `PATH` line (`~/.local/bin`, Homebrew, Kimi Code's own
  `~/.kimi-code/bin`; on a Windows machine, in Git Bash's spelling of the
  profile, herdr's stable alias `~/AppData/Local/Programs/Herdr/bin` before
  `$PATH` and npm's `~/AppData/Roaming/npm` after it — folders that are
  not there elsewhere), `InDir` / `InRepo` (cd, or answer nothing),
  the portable `Stat`, `Remuda(home, version)` (a machine's own remuda
  and the guard that it is this version; `RemudaPath(home)` —
  `C:/Users/me/.local/bin/remuda.exe` for a Windows home), `StateDir(var)`
  (the dir remuda keeps on the machine, as `state.Dir` reckons it there:
  Application Support, `%APPDATA%\remuda` through `cygpath`, XDG — the door,
  the limits, the backups' target and keep-awake use it),
  `WindowsDefaultShell` (the one PowerShell line that makes Git Bash the
  PC's ssh shell), `CwdOf` (the shell function `cwd_of PID`: a process's
  folder whole, `/proc/<pid>/cwd` or lsof under a UTF-8 locale), and the
  separators `GS` / `RS` / `US` / `FS` with `Sections` / `Lines` / `Fields`
  for reading an answer.
