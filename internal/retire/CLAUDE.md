# internal/retire

- `internal/retire/` — **models and modes being retired** (tested): `Table`
  is every `Retirement{Agent, Model, Name, Mode, On, Replacement,
  ReplacementName, Source}` remuda knows — fast mode on Opus 4.8, removed
  on 2026-11-30 (Claude Code 2.1.316: its requests then error and do not
  fall back; Opus 5.5 keeps the speedup); `Failing` from the start of its
  day in UTC; `Applies(agent, model, fast)` over `Canonical` (a provider's
  prefix, `[1m]`, a Vertex `@date`, Bedrock's `-v1:0` and a date dropped;
  an alias such as `opus` names the newest and never matches). `Find`
  weighs every `Setting` — `Recipes`, the agent `Schedules` switched on,
  `Projects` (the agents of every project not archived that set one up,
  and each pipeline stage, with no arguments of its own) — by its model (a
  `--model` in its arguments, its own, else the machine's `Defaults.Model`,
  `health.Report.ClaudeModel`) and fast mode (`FastIn`: a `--settings`
  JSON's `"fastMode"` in its arguments, the last word winning, a `\"`
  read as the quote a shell leaves of it, else the
  machine's `Defaults.Fast`), a setting for any machine on each machine
  with Claude Code, and every live agent `Pane` by its meter's model and
  `speed`; a `Hit` carries no names (kind, id, machine, failing), so a
  viewer link reads no recipe's or project's, and names its retirement by
  its key alone (agent, model, mode), the roster's table saying the rest
  once. `Service.On(machine)` (the
  hits looked for at most every `Every` 30 s, and at the next look after
  a recipe, a schedule or a project's agents changed — `Moved`, which
  those routes call through `modelsMoved`; its inputs closures set in
  `internal/app/retire.go`) is the roster's `machine.retiring`, and the
  roster carries `retirements` (the table). The page:
  `features/usage/retired.ts` (tested, the server's rule again:
  `canonical`, `fastIn`, `modelIn`, `applies`, `failingOn`, `retiredFor`
  with which field set it and the machines it would fail on,
  `defaultsOf`, `noticeWords`, `retiringConcerns` — one ⓘ concern per
  retirement counting by kind what is set to it there, bad once its day
  came) and `RetiredNotice.tsx`, a shared piece: the notice (warn, error
  past the day) with *Use Opus 5.5* in the recipes dialog, the start
  dialogs' Options (above the fold; a new tab's and a new worktree's
  weighed on their workspace's machine), the agent schedule editor, a
  project's Agents, each pipeline stage, the handover, the second
  opinion, the model switch and each arena lane, and without the button
  in New agent from recipe. `internal/usage/prices.go` is
  not where it lives: the price catalog says nothing of retirements.
