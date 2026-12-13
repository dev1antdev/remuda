# internal/preview

- `internal/preview/` — **previews of what the agents serve** (tested):
  `Script` is one POSIX script per machine — `ss -ltnpH` and `/proc` on
  Linux, `lsof -iTCP -sTCP:LISTEN -Fpcn` and `ps` elsewhere — printing
  every listening TCP port above 1023 with its pid, process, working
  folder (its parent's when it has none, both through `script.CwdOf` — one
  rule for a process's folder, the one the sessions' pid lookup reads, which
  takes lsof's escapes and a locale's bytes back to the folder itself) and
  arguments; `Parse` keeps one
  per port (the IPv4 loopback's socket first), leaves out the ports given
  (the cockpit's own `-addr`, 7317, the door 7318 — on a port its sshd
  picked, the door goes by that process's name — code-server's and
  skillshare's dashboard's), the
  processes remuda, the core, ssh and Tailscale run, an agent's own
  (`agentProgram`, through `coreapi.AgentProgram`: claude, codex, gemini or
  kimi as the program or the script node or python runs — Claude Code holds a loopback port in its
  workspace's folder, never a server to preview, count or stop), and any
  whose folder is `/` or unknown (a system daemon, another user's), names
  what it is from its arguments (`labelOf`: vite, next, http.server,
  uvicorn …) and where
  the machine reaches it (`Dial`: 127.0.0.1 for a wildcard, ::1 for an
  IPv6 one — a Mac's Vite listens on `[::1]` alone — else the address);
  `Match` names the deepest workspace folder holding it (a Mac's
  `/private/tmp` read as `/tmp` on both sides, `unprivate`: the core names a
  shell's folder by its real path too). `ScriptKnowing(known)` is `Script`
  that looks nothing more up of the pids given — a server's folder does not
  change while it runs, and the lookups are most of the script's time (1.3 s
  for 21 listeners on a Mac, 35 ms once they are known) — answering `Known`
  (`=`) for their folders and arguments; `Recall(out, seen)` puts back what
  an earlier look learnt (`Seen`), drops a line whose pid another program
  took since, and forgets the pids that listen no more (tested on fixtures
  and on a server the test starts). `Service.Open` (after the dial reached
  the machine) opens a listener of the cockpit's own: `Listen` is the
  tailnet node's TLS port on its name (`tsnetx.Node.ListenTLS`, 80 and
  443 refused) with `-tailscale`, else a port of the `-addr` host
  addressed by the name the page was asked at (`LoopbackListen`, tested:
  never a port something on the host already answers on over 127.0.0.1
  or ::1 — a Mac lets a 127.0.0.1 listener bind over another process's
  wildcard one, which would take the host's own dev server's port and
  proxy a local preview into itself); the machine's own port number
  first, else forty of 41000–41999, never one a browser refuses
  (`unsafePorts`), and a second Open answers the one open; `closeIdleAt`
  shuts, every half minute, a preview unasked for `IdleAfter` (30 min)
  that holds no connection; `CloseMachine` shuts a removed machine's
  (`events.MachineRemoved`), and after `Shutdown` nothing opens.
  `Proxy` forwards over the master (`Machine.ForwardHostAddr`, the
  forward cache keyed by host and port, `sshx.Conn.ForwardTCPTo`), with
  Host rewritten to `localhost:<port>` (a dev server's own allow list),
  the preview's own Origin and Referer written as that address too —
  another origin's Origin passed as it is, so the app's CORS and CSRF
  checks still see a stranger, a stranger's Referer dropped — and
  upgrades (live reload) passed; `Guarded` lets in `Guard.SignedIn`
  alone. Routes
  (`internal/server/preview.go`): `GET /api/previews?machine=`
  (listeners and the previews open), `POST /api/previews/open {machine,
  port}` (a port found listening now, never one the body names alone; 503
  while the tailnet is not up), `DELETE /api/previews {machine, port}`.
  The page: `features/preview/` — `PreviewsDialog.tsx` (dialog kind
  `previews`: "Previews…" in the workspace's ⋯ menu, the palette's
  "Previews of “x”…" and "Previews on <machine>…"; the workspace's ports,
  the other workspaces', and the rest folded; Open opens the tab on the
  click itself, so no popup blocker takes it, its opener cut, then sends
  it to the address; Shut; polled every 5 s while open; under the
  screen-sharing mode the machine, the workspace and the servers'
  folders go through `useSharing().redact`), `previews.ts`
  the pure part, tested: `listenerWords`, `whereWords`, `split`,
  `openOn`, `hostOf`.
