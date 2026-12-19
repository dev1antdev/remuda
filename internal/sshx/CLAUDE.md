# internal/sshx

- `internal/sshx/` — one OpenSSH `ControlMaster` per host (BatchMode: fail,
  never prompt; sshd's MaxSessions is 10 by default, so every session takes
  one of 9 places first (`Conn.enter`, `sessionCount`), waiting within its
  own timeout: at most 5 scripts, 3 of them over a minute long, the last
  place left to short scripts and the last two to the core's RPC; a session
  sshd refuses anyway is said plainly, `SessionRefused` — the host refused
  one more ssh session, too many are open on the connection), with socket and port forwarding (`-O forward -L`; a
  socket forward the master already holds is cancelled first, since
  asked for the same one again the master keeps its listener and binds
  nothing, so the file unlinked before the ask would be gone for good),
  the reverse forward of this remuda's port (`ForwardBack`: `-O forward
  -R 127.0.0.1:<remote>:127.0.0.1:<ours>`, a forward of that port left
  on a reused master cancelled first; asked as 0, a port the host picks,
  which the master prints), remote exec (`RunWithInput` for a
  secret that must not travel on a command line).
  Every session — a script, the `nc -U` bridge — rides the master or fails (`session`: `-o ProxyCommand=false`, which a live master
  never consults): with the master gone ssh would connect by itself, a
  handshake per request, and a bridge answering that way never lets the
  machine notice (tested on the real ssh against the loopback's port 1).
  `RemoteCommand(script)` is the one command line a script travels as,
  `sh -c '<script>'` — Windows' OpenSSH hands it to Git Bash with its
  quotes whole, while a line that begins with a quoted word is cut there
  (seen on the Windows runner); **every script travels on the session's
  stdin** (`Remote`: the line reads it whole with `cat` and runs it only
  when it ends with the `#remuda:end` mark, its stdin at its end as on the
  line — a host whose ssh config discards the session's stdin, `StdinNull`
  or `ForkAfterAuthentication`, gets exit 125 and words saying so, never an
  empty run, and an ssh that knows the options, OpenSSH 8.7 on (`keepStdin`,
  asked per binary with `ssh -F none -G`, no config read, 5 s at most, one
  probe at a time whose answer its waiters share; an answer is kept, a
  timeout asked again by a later caller; each caller waits for it within
  its own time, taken before its session, `stdinWithin`, which refuses a
  script holding a NUL byte, since the shell would drop it and run another), is told `StdinNull=no` and
  `ForkAfterAuthentication=no`; the session asks for no terminal, `-T`), since sshd hands the line to
  the account's login shell first — fish reads `\\` and `\'` inside single
  quotes, tcsh refuses a line break inside them — and Dropbear drops the
  whole connection — the master, the event stream, every session — over a
  command past 9000 bytes ("String too long"; seen on a Mac whose sshd is
  Dropbear); a script with data for its stdin (`RunWithInput`, `Put`) goes
  first on that stdin, its length on the line (`RemoteWithInput`: `dd bs=1
  count=N`, a byte at a time so the data stays the script's)); every script's
  line carries its deadline when the caller has one (`Remote` /
  `RemoteWithInput` take it): a probe `timeout -k 5 1 true` first, and where it
  answers as POSIX `timeout` does (its own process group, never the
  connection's — Dropbear does not setsid a command — and its `-k`) the loader
  program runs under `timeout -k 5 S`, `S` its time left rounded up plus a
  second, the group TERMed at `S` and KILLed 5 s later; otherwise (no `timeout`,
  Windows' `timeout.exe`, a BusyBox without `-k`) the program is `eval`ed as
  before, with no machine-side deadline. The program travels as the line's `$1`,
  a second single-quoted word (`sh -c '<guard>' sh '<program>'`), so fish, tcsh
  and Dropbear's length limit still hold; `remuda setup -host` and
  `wintest.SSH.ForwardingBack` pass 0;
  `run` and `Stream` go through them (`stdin_test.go`, `deadline_test.go`,
  `deadline_unix_test.go` on an `ssh` stand-in
  refusing as Dropbear does and on tcsh and fish as the login shell where
  there is one; `TestOnWindowsALongScriptTravelsOnStdin` on the runner,
  whose `wintest.SSH` goes through `Remote` too); an RPC exec keeps a line
  of its own, one line whose only escapes stand outside
  its quotes, their stdin being the core's; `remuda setup
  -host` (`internal/setup`) still puts its script on the line; `CommandConn` is an exec as a `net.Conn`
  (the `nc -U` transport, and the Windows tests);
  `Put` cuts a Windows path at its own separator (`rpath.For`).
  remuda implements no SSH itself.
