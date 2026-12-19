# internal/signin

- `internal/signin/` — **warned before Claude Code's sign-in on a machine
  runs out** (tested): `Service.Observe(machine, label, expires)` hears
  every vitals reading (`health.Collector.OnRead` through
  `signinWarnings` in `internal/app/retire.go`; the `-server` host never)
  and pushes through `push.Notify` (kind `signin`, tag `signin|<machine>`,
  the webhooks' kind `signin`, the activity's Machines family, a warning
  toast on the page) once per `Level`, counted to the **earliest** end
  (`Earliest`: `EarlyBy` 3 days before the `loginExpiresAt` Claude Code
  names, since Claude Code itself says the sign-in "ends between" the two
  and that renewing it moves neither): `Soon` three days before it, `Day`
  a day before, `Ended` once it may end at any time — a machine first seen past two hears the graver
  alone, a later end (a new sign-in) starts afresh, a zero end says
  nothing; the warnings given are kept by machine in `<state>/signin.json`
  so a restart never warns twice (a damaged file reads as none given),
  `Forget` drops a removed machine. `Warning` / `Left` are the push's
  words: how long is left to the earliest end and to the latest, that it
  may end at any time, or that it ended, and to run `claude auth
  login` on the machine — remuda never signs in for the person. The page:
  `features/roster/signin.ts` (tested: `signinConcern` amber from
  `LOOK_DAYS` 10 before the end named (where Claude Code starts warning),
  bad from `BAD_DAYS` 2 before the earliest end (`EARLY_DAYS` 3 before
  it) and from then on, `loginWords` the ⓘ's "Claude sign-in" row: the
  days it ends between) — the ⓘ's first concern
  after the stopped chats, its button *Open a shell there*
  (`update: "signin"`: `actions.openFloat` on that machine), none in the
  Server place (`hostConcerns`).
