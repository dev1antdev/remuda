# internal/server

- `internal/server/` — the HTTP adapter: one file per context (`roster.go` is the route and the ETag only, over
  `roster.Sources`,
  `machines.go`, `sessions.go`, `chat.go`, `files.go`, `push.go`,
  `search.go`, `usage.go`, `quick.go`, `schedule.go`, `review.go`,
  `code.go`, `update.go`, `screen.go`, `question.go`, `devices.go`, `keys.go`, `progress.go`, `terminal.go` with `termhttp.go`), each registering its routes in a `…Routes(mux)` that
  `Handler()` calls; a handler reads the request, asks one service and
  writes the answer, and the logic lives in the context packages.
  `/api/health` and `/api/login` are mounted outside the token guard;
  everything else behind it. A GET no route answers is the page itself
  (`staticHandler`), but under `/api/` a JSON 404, so a page from before a
  route went away is told so (tested in `static_test.go`). Every route resolves its machine through
  `machineFor` (query → `X-Remuda-Machine` header → POST body `machine`)
  and `ready()`. The three create routes share `create()` (agent kind
  validated by `sessions.KnownAgent` *before* any RPC, and a `resume`
  session id by `text.SessionID` with an agent to go with it, as are the
  person's `model`, `args` and `prompt` — `createReq.start()` refuses
  them for a shell, splits the arguments and asks `sessions.StartArgs`
  whether the kind takes the model; container made, agent started by
  `sessions.StartAgentWith`, watcher refreshed, and a `prompt` handed to
  `Input.FirstPrompt` in a goroutine, a failure a note in the activity
  with the pane to open, `firstPrompt`); a tab's close is
  `closeHandler`, a workspace's `handleWorkspaceClose` (its worktree
  after it, see `internal/worktrees/CLAUDE.md`), the two renames (`PATCH
  /api/tabs/{id}`, `PATCH /api/sessions/{id}`, body `{label}`) share
  `renameHandler` — `TabRename` / `WorkspaceRename`.
