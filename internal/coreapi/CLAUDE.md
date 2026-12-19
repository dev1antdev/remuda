# internal/coreapi

- `internal/coreapi/` — **the dictionary of a machine**, not a client any more (Core 26j). `api.go`: what a package
  asks of a machine, as interfaces — `API` (the snapshot, the event stream as `EventStream`, every request),
  `Terminals` (`Open` a live terminal as one `Viewer` — what it is handed in order (`Out`: the program's bytes, or
  the terminal's grid), its keys, its size, `Close` — with a `View` of its grid, `Keep` and `Observe`; `Viewers`)
  — and `ValidSize`: a viewer's grid is one to give a terminal when it is 20–500 columns and 5–300 rows, a collapsed
  or hidden mount measuring nonsense. remuda-core's adapter (`internal/core`) is their one implementation, handed out
  by `Machine.Ready()`. `model.go`: the model as a machine speaks it — `Snapshot`, `PaneInfo` (with `Dir`,
  `AgentName`, `DisplayTitle`, `PaneSize`, and `CreatedMs` — its terminal's creation, the id being given out again),
  workspaces, tabs, panes, the layout (`LayoutNode.Panes()`), `Screen`,
  `AgentInfo` (`AgentNow`: a terminal's agent status and whether it left, read directly for a decision the snapshot
  mirror cannot be trusted with), the create/open results, and the `Status*`/`UI*` vocabularies with `UIStatus(status, hasAgent)`.
  `events.go`: `Subscription`, `OutputMatch`, `Event` and its kinds (`pane.agent_status_changed`,
  `pane.output_matched`), `ErrEventsLost`. `error.go`: herdr's own `Error` and `IsCode` — the vocabulary of every
  refusal, in which the core answers too. `agents.go`: the one matcher of which programs are agents
  (`AgentProgram`), `AgentArgs` (the words after the agent word; nil when argv names no agent) and the commands that start them. `PaneInfo.AgentArgs` is the arguments the agent's process runs with, remuda-core's alone and never served (`json:"-"`). `regex.go`, tested on what a throwaway herdr 0.9.5 refused and
  matched: **an output watch's regex is herdr's Rust dialect** — `CompileRegex` spells `\d`, `\w`, `\s` and their
  negations as Unicode classes (herdr matches `\bошибка\b`, `ошибка:\s+\w+` and `٣ failed`; Go's own are ASCII),
  leaves `\b` / `\B` out on a row outside ASCII (a row herdr matched is never missed, one it would not have may
  count), and refuses what Go reads and herdr does not or reads otherwise: an octal escape or backreference (`\12`),
  `\Q…\E`, `\<` / `\>`, `\b{…}`, a `[` inside a class and `&&`, `--`, `~~` there, a range from a class
  (`[\d-z]`), a `{` that counts nothing (`a{b}`, `{"ok":1}`, `x{,n}`). Not caught: Rust's compiled-size limit
  (`\w{1000}\w{1000}`), which herdr refuses as `invalid_regex` and the watcher handles as a refusal. `socket.go` and
  `serving.go`: the few things still asked of the herdr a machine came from — its socket (`DefaultSocket`,
  `SocketPath`), its binary (`FindBinary`, which also finds remuda-core) and whether its server answers (`Serving`,
  `StopServing`) — for the move at the person's press. The client, its event stream, its layout and server calls,
  `keeper.go` and `herdrtest` are gone with Core 26j; a test that needs the API without a core puts
  `internal/coreapi/corefake` in its place (`corefake.API`, `corefake.NewStream`, `corefake.Terminals`), and one
  that needs a core starts `coretest.Server`.
