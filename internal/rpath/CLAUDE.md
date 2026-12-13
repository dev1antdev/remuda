# internal/rpath

- `internal/rpath/` — **a path on a machine of the fleet in that machine's
  spelling** (tested): `Style{Windows}`, `For(home)` (a Windows machine's
  home is `C:\Users\me`, so a home tells the spelling), `Clean` (Windows:
  backslashes, the drive in capitals, Git Bash's `/c/…` read as `C:\`, no
  separator at the end but a root's — the core names a home `C:\Users\me\`),
  `IsAbs`, `Join`, `Dir`, `Base`, `Equal` and `Within` / `Rel` (case and
  separators ignored on Windows), `Slash` (`C:/Users/me`, which Git Bash and
  git both read whole). The cockpit runs on a Mac or Linux, where Go's path
  and filepath read everything as POSIX: every place that takes a remote
  machine's path apart goes through here — the file viewer and uploads, the
  folder picker, the review's main folders, the sidebar's `FolderOf`, the
  worktrees' root and leftovers, a session path's roots, the viewer's
  folders, a project's place, a new tab's name, `sshx.Conn.Put`.
