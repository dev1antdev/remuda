# cmd/remuda

- `cmd/remuda/` — main; flags `-addr` (default `127.0.0.1:7317`), `-print-token`,
  `-version`, `-tailscale` / `-tailscale-hostname`, `-no-version-check`,
  `-code-port`, `-no-door` / `-door` (`doorOpen`, tested: the agents' door files are placed by the
  real service only — never with `-no-door`, and not by a scratch
  instance with `REMUDA_STATE_DIR` set unless `-door` asks, so a look or
  the e2e beside the real one never overwrites its door on a remote;
  `app.Options.Door`, one log line when it stays closed), `-record`
  (`recordsHere`, tested: the agents' timelapses are recorded, and their
  turns' checkpoints taken to be undone, by the real service, and by a
  scratch instance only when it asks, so a look beside the real one never
  reads the person's screens or work into a folder of its own;
  `app.Options.Record` → `timelapse.Recorder.Scratch` and
  `undo.Tracker.Scratch`; and, with no flag of its own, `herdrStops`,
  tested: a scratch instance never stops herdr's server, which may be the
  real one's — `app.Options.HerdrStops`, see `internal/restart/CLAUDE.md`), `-server`
  (also `REMUDA_SERVER=1`; `app.Options.Server`, see "Server mode" in
  `internal/machines/CLAUDE.md`; without it the host is a machine of its own, there is no
  `-client` flag). A remuda speaks remuda-core on every machine —
  `machines.NewManager`, see "On remuda-core" in `internal/machines/CLAUDE.md`
  — herdr neither found nor kept, its list of machines neither read nor
  written, and nothing of remuda's written into its sidebar (the mirror
  that did was Core 26f); `-core` and
  `REMUDA_CORE`, with `-herdr-bin`, `-socket` and `-mirror`, went with the
  move (Core 26e); subcommands
  `search`, `usage` and `limits` for the deployed binary on a remote
  machine, and
  `setup`, `uninstall`, `code` and `core` (see "Installing and uninstalling" in
  `internal/setup/CLAUDE.md`) and `mcp` (the agents' door to the roster and the recaps, see
  `internal/mcp/CLAUDE.md`); `remuda -h` lists them (`help` in main.go). On Windows
  `remuda` with no subcommand exits with one sentence (`windowsServes`):
  there it is the helper a cockpit reaches, never a server. `main.go`
  parses the flags and hands `app.Options` to `internal/app`; the
  subcommands are `commands.go`, with `mcp.go` for it.
