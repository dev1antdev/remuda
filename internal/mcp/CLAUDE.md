# internal/mcp

- `internal/mcp/` + `internal/doorapi/` — **what the agents are doing, for an agent**.
  `remuda mcp` is a Model Context Protocol server over stdio
  (`mcp.Server`: hand-written JSON-RPC 2.0, one message a line, no
  dependency — `initialize` answers the client's protocol version when
  it is a known one, else `Version`; `tools/list`, `tools/call`, `ping`;
  empty resources and prompts; an unknown method is -32601, a bad line
  -32700, and a notification gets no answer). Its three tools (`mcp.Tools`,
  tested): `progress_update {text}` — the one write this server makes: the calling agent's own one-line (≤200
  characters) progress update on the pane it runs in (`Source`, from `RC_TERMINAL_ID`), empty text clears it, nothing
  sent outside a remuda terminal, answered "cleared" or quoting the text; `agents_list`, every agent pane on every connected machine as
  a table with its state and for how long (`agentState` from the roster's
  `radar`), the first line of its last answer, its PR link and its
  conversation's cost, shells left out, the caller's own pane marked
  "(you)" by `HERDR_PANE_ID`, a machine away named under the count;
  `agent_recap {machine, pane, since?}`, the pane found on the machine
  named by id or label, the recap route's `markdown` under a line saying
  where the agent is and how it stands; `since` is `midnight`, `24h`,
  `7d`, a date or an RFC 3339 moment (`sinceOf`), nothing for the tool's
  own default; `Tools.Now` is the clock for tests. Each answers Markdown
  an agent reads; the `initialize` answer carries `instructions` saying
  what the roster is for. They speak through `doorapi.Client` (the
  cockpit's routes with `Authorization: Bearer <key>`, a refusal as
  `*doorapi.Error`, tested on `httptest`; `read.go` is the read side —
  `Roster()` into `doorapi.Roster` with `Machine.AgentPanes()`,
  `Recap(machine, pane, session, since)`, the route's `markdown`; `progress.go` is the one write,
  `Progress(pane, text)` as `PUT /api/progress`)
  found by `doorapi.FindDoor()`: `REMUDA_AGENT_URL` / `REMUDA_AGENT_KEY`,
  else the state dir's `agent-url` and `agent-key` files the cockpit
  leaves on every machine its agents run on (`http://127.0.0.1:7317` on
  the cockpit, its door forwarded over ssh on a remote), read again for
  every call by a running `remuda mcp` (`doorapi.Following`: a reconnect
  may leave the door on another port or with another key, or place the
  first one); without a door the server still answers, every tool saying
  why, so the agent can tell the person. `remuda mcp install|status|
  uninstall [-host H]` (`setup.MCP`, `install-mcp.sh`, tested on
  stand-ins) registers the server through each agent's own command —
  `claude mcp add --scope user`, `codex mcp add`, `gemini mcp add -s
  user`, Kimi when its CLI has `mcp` — with remuda's absolute path,
  removed first so it can run again; the Updates panel offers it as
  `what = mcp` on every machine with a remuda. Never run the install
  against the person's real agents from a test: `setup_test.go`'s
  stand-ins are the pattern.
