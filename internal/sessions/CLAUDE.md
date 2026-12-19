# internal/sessions

- `internal/sessions/` — the input side of the core: `Agents` / `KnownAgent`,
  `StartAgent` (retries `agent_pane_busy` for a few seconds), `StartAgentResumed` (the same, with the kind's resume arguments after a session id — `ResumeArgs`, the one table of them: `claude --resume`, `codex resume`, `gemini --resume`, `kimi --session`; the restarts use it too — and beside it `ForkArgs` / `CanFork`, the agents that start on a copy of a session, `Start.Fork`), both thin over
  `StartAgentWith(client, pane, kind, Start{Resume, Model, Args})` — it types
  the command line into the pane's shell (the core keeps no agent names); the
  dictionary's `agent_name_taken`, which the core never gives, is answered
  once more under `UniqueName(kind, pane)`,
  "codex-w1-p3", the restarts' own scheme: two Claude Codes, or an agent
  on each of ten prompts, run side by side —
  `StartArgs` lays the command line out as resume, then the model
  (`ModelArgs`, the one table of model flags: `--model` for claude, codex,
  gemini and kimi; a kind without one refuses a model), then the person's
  own arguments, which `SplitArgs` reads from what they typed the way a
  shell would (quotes, backslashes; a control character or an unclosed
  quote is an error; nothing else is filtered — the flags are their
  choice) — **an agent nobody watches does not stall on a permission
  prompt** (`deny.go`, tested): `Start.DenyPrompts`, for a kind
  `CanDenyPrompts` (Claude Code alone; any other is refused), starts it
  with Claude Code's `permissions.denyInsteadOfPrompting` (2.1.319 on:
  a call that would wait on a prompt is denied at once and the turn
  carries on; read from `--settings`, a file or a JSON string, true in
  any source winning) as `--settings '{"permissions":
  {"denyInsteadOfPrompting":true}}'` before the person's own arguments —
  a JSON string, so nothing is written on the machine (the adapter types
  it as one quoted line, `commandLine`, checked on a paper client)
  — or merged into each `--settings` they pass as JSON
  (`withDenySetting`: their keys kept, numbers as written, nothing after
  a `--` read as a flag), while a `--settings` naming a file is refused
  with what to put in it, since remuda adds to no file of theirs; the
  agent schedules, a project's queue and stages and a Claude Code second
  opinion ask for it — `Keys`
  (the core's `terminal.keys` grammar as remuda allows it, `typing.go`,
  tested: `ctrl`, `alt` and `shift`, each once, before a named key — enter,
  esc, tab, space, backspace, the arrows — or `ctrl` / `alt` before a letter
  or digit; home, end, the page keys and delete stand alone, named as the
  core names them; a printable key alone is text), `RefOK` (a branch name git gets as an
  argument), and `Input`: one lock per pane (a client that stages its
  prompt, `StagedPrompter` — remuda-core, which holds a prompt while a
  person finishes a draft in the terminal and checks the agent as it types —
  holds it for the look alone, the pane's prompts one after another by a
  lock of their own, so keys, typing and an answer pass the wait; `Prompt`
  is that door, once, and `Deliver` a prompt tried again, bound to the
  agent its first look saw, which the arena's and a task's first prompts
  and `FirstPrompt` take;
  `Hold` takes both, the prompts' lock first, for a restart or a sleep),
  `Submit` (`AgentPrompt`: what is
  written for an agent is never typed into a pane without one, whose shell
  would run every line; `ErrNoAgent` when none is ready, `ErrAgentBusy`
  while a menu is open, `ErrNotSubmitted` for a prompt remuda-core pasted
  but left unsubmitted, each a 409 that leaves the person's draft;
  `NotDelivered` names those outcomes that did not surely reach the agent;
  `Untouched` the three refusals made before typing anything
  (`ErrAgentBusy`, `ErrNoAgent`, `ErrAgentWorking`, `settle.go`); **a message
  that names a picture gets a second Enter** — `settle.go`,
  tested on a paper client: the core writes the paste and its Enter as
  one, Claude Code swallows an Enter that arrives while it takes a paste
  in and presses it again itself afterwards, except when the paste names
  a picture (`NamesPicture`: a composer's `@.remuda/uploads/shot.png`),
  which it reads first, the Enter gone for good and the message left in
  the prompt box as "[Pasted text]" (read off 2.1.325's paste hook); so
  after `AgentPrompt` took the text, `enterAfterPaste` asks `AgentGet` (the
  adapter's; only for an agent `claude`), waits `SettleFirst`
  250 ms and then while the footer's last rows say "Pasting"
  (`stillPasting`, a look every `SettlePoll` 150 ms, `SettleFor` 10 s at
  most), looks again — a question put up meanwhile gets no Enter,
  `ErrAskedMeanwhile`; an agent gone or a shell back at its prompt none
  either, `ErrLeftMeanwhile`; both a 409 — and reads the prompt box (`promptBox`): empty, the message went; the
  paste still in it with the agent idle or done, Enter alone through
  `SendKeys` (`terminal.keys`); anything else, an agent at work or a screen unread
  included, presses nothing and says to look, `ErrNotEntered`, a 409 too),
  `SendKeys`
  (named keys go to the core's `terminal.keys`, `keysPerCall` 32 a request;
  the protocol from herdr 0.9.5 refused `home`, `end`, `pageup`, `pagedown`
  and `delete` as `invalid_key`),
  `SubmitToAgent` (`AgentPrompt` alone: a pane whose agent left is
  `ErrNoAgent`, never typed into its shell — the schedules, a booked
  continue, a tidy's `/compact`: on remuda-core never into a turn), `SubmitToFolder` (the
  scheduler's door, through it; answers a `FolderPane{Pane, Title, Agent}` of the pane it went to or would
  have); `WorkspaceIn(snap, dir)` the first
  workspace on a folder; `StartIn(client, snap, dir, workspace,
  tab, kind, start)` (place.go, tested) starts an agent in a folder —
  a new tab of the folder's workspace when the snapshot has one, else a
  new workspace on the folder, named `workspace` ("" names it after the
  folder) — and answers a `Place` (pane, tab,
  workspace, whether the workspace was made), and `Launcher` (`Machines`,
  `Watch`, `Input`, `Notify`) does that on a machine (`StartInFolder`,
  the folder first named as the machine names it — `Machine.Canonical`, so a
  workspace already open on it under a symlink is found — the first prompt
  handed over in the background, a push when it was not delivered) and takes the place down again (`Close`: the workspace
  it made, else the tab, by the last snapshot — `closePlace`, tested: the
  tab alone once the person added another to the workspace, nothing for a
  pane gone, a refusal when the tab no longer holds the pane) — the agent schedules' door; and `FirstPrompt` (the text a
  person wrote in the New workspace / tab / worktree dialog for the agent
  they started: a `Deliver` — `AgentPrompt` under the pane's lock, on
  remuda-core the look alone under it, bound to the pid of the agent it
  first sees — tried every
  `FirstPromptRetry` while the agent is still coming up, until it takes
  the text or `FirstPromptTimeout` passes; a dialog on the agent's screen
  — Claude Code's trust question for the folder — is waited through and
  never answered, the folder being theirs to trust; the error says why).
  **`Handoff`** is the loop a task's run and an arena lane share: the same
  `Deliver`, retried every `Retry` (2 s) until `Timeout` (5 min), with
  `TrustPrompt` answered yes once for the folder, one `Notify` on any other
  question, and its ending as the last error and whether the timeout ran
  out.
  **The launch a resume carries** (`relaunch.go`, tested hard): `Launch{Model, Args, Dropped,
  StartedOn, LeftOut}` and `Relaunch(kind, args)` for `claude` and `codex` only (nil for any other
  kind); `Launch.Start(session)` feeds `sessions.StartArgs`, and `ModelOK` (a bounded id, no secret
  `internal/secrets` flags) checks argv's model and the meter's alike. The allowlist tables hold
  each safe flag with its arity and value schema (`token`, `models`, `path`, `rule`, `settings`,
  `config`): a value passes only its schema (token, model list, absolute path only, tool rule in
  its strict grammar, codex `-c` keys listed, remuda's own `denySettings` verbatim), has no `%` or
  `!`, does not end in `\`, has no control character and nothing `internal/secrets` flags.
  Session flags and positional words are dropped silently; an unknown flag is dropped and named
  (option-shaped names only, `DroppedRest` for the words after a stop, `DroppedUnnamed`
  otherwise), and an unknown flag followed by a dash word stops the pass — a required value is
  consumed as the agent's own parser consumes it, so a value never becomes a flag. By D10 one
  dropped flag leaves `Args` nil (`LeftOut`): all of a launch's arguments or only the model. The
  page's side is `features/roster/startOptions.ts` (pure, tested:
  `modelChoices`, `optionsFor`, `choiceFor`, pref `start.model:<kind>`
  for the model last used) under the dialogs' folded **Options**
  (`StartOptionsFields` in `dialogs.tsx`: the model — Opus / Sonnet /
  Haiku or a typed id for Claude Code, an id for the others — extra
  arguments, a first prompt; a Recipe pick above the fold fills them
  all with a saved recipe, and the fold ends with "Save as recipe…" and
  "Manage recipes…", see `internal/recipes/CLAUDE.md`).
  **A tracked send's receipt** (`receipt.go`, tested): `Input.Receipts` (`NewReceipts` in `NewInput`) keeps what
  became of each send the chat gave an id to, in memory alone — `ReceiptFor` 15 min after it settled, a claim
  `ClaimFor` 24 h, `maxReceipts` 16384, a random boot id, one mutex. `SubmitTracked` (`""` is `Submit`) runs
  `Begin` before `Submit`'s lock waits and `Settle` after: a known id is `ErrReceiptTaken` and a full book
  `ErrReceiptsFull`, neither typing anything. `Check` sweeps settled receipts past `ReceiptFor` and claims past
  `ClaimFor` — a pending receipt is never swept — answers `{state, error?, uptime, kept, boot}`, and claims an id it
  never saw as given up on (`unknown`), so no request arriving under it later is admitted. `ReceiptOf` reads the
  outcome off `Submit`'s error: nil is delivered; `ErrNotSubmitted` (the core says the paste went in without an
  Enter) is pasted; `ErrAskedMeanwhile`, `ErrLeftMeanwhile`, `ErrNotEntered` and `*UnconfirmedError` are
  unconfirmed; anything else is refused. `Delivery.Try` (`sendFailed`, `settleFailed`, tested) wraps in
  `UnconfirmedError` — its words the inner error's, `Unwrap` kept — a `send()`/`AgentPrompt` failure that is
  neither a known untyped core refusal (`agent_not_ready`, `agent_blocked`, `agent_left`, `agent_working`,
  `agent_not_found`, `pane_not_found`, `invalid_request`, `not_submitted`) nor `not_submitted`, and any `then`
  failure but the three settle sentinels; a `StagePrompt` look's failure is unchanged.
  `Launcher.StartInFolder` takes a `delivered func(error)` the first prompt's goroutine calls with `FirstPrompt`'s
  outcome (nil when the agent took it; never when there is no prompt or the place failed) — the schedules' run
  book hears whether a run's prompt was delivered.
