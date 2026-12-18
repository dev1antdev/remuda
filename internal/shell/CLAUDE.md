# internal/shell

- `internal/shell/` — the port scripts go through: `Shell` (`Run`,
  `Stream`), `Host` (+ `ID`, `Label`, `Home`, `Local`; a Windows machine's
  `Home` is `C:\Users\me`, which `rpath.For` reads its spelling off), `ExitError`,
  `Text`. `shell.Local` runs here through `sh -c`, `sshx.Conn` is the
  adapter over the master, `shell.Fake` answers scripts in tests. A remote
  script (`sshx.Conn`) also ends on the machine at its timeout where the
  machine has POSIX `timeout` (see `internal/sshx`), as `shell.Local` already
  ends its process group here. review,
  jobs, search and usage take a `shell.Host` and know nothing of ssh or
  the core; a `*machines.Machine` is one.
