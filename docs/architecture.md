# How remuda is put together

remuda is one Go binary with the React page inside. This is the map of
both: what the pieces are, how they may depend on each other, and where a
change goes. `CLAUDE.md` at the root is the map and the invariants; each
package's `CLAUDE.md` says what lives there and why. `AGENTS.md` says how
to work here.

## The shape

Three rings, and a dependency may only point inwards.

```
┌─ adapters ───────────────────────────────────────────────────────────┐
│  internal/server    HTTP + WebSocket, one file per context, thin     │
│  internal/sshx      OpenSSH as a shell.Shell and a transport         │
│  shell.Local        sh -c on this machine                            │
│  internal/tsnetx    the tailnet listener                             │
├─ contexts (the use cases) ───────────────────────────────────────────┤
│  sessions   what people type into panes, the agents remuda starts    │
│  chat       the conversation behind a pane                           │
│  review     the Changes lens                                         │
│  updates    what a machine can update, and running it as a job       │
│  jira       the person's issues (read only), and an agent on one     │
│  health · jobs · restart · watch · radar · watchdog · push ·         │
│  schedule · search · usage · quick · recipes · scenes · code         │
├─ the floor ──────────────────────────────────────────────────────────┤
│  machines   the registry; a Machine is a shell.Host with a core on it │
│  coreapi    the vocabulary of a machine: model, API / Terminals      │
│  herdrollback  the herdr a machine came from, for the rollback       │
│  core       remuda-core's client, its adapter, its terminals         │
│  transcript the session file parser and the per-machine Reader       │
│  shell      the port: Run / Stream, Host, Fake                       │
│  script     building POSIX scripts, reading their answers            │
│  events     the bus                                                  │
│  state · auth · text · version                                       │
└──────────────────────────────────────────────────────────────────────┘
        internal/app wires it all and lists who hears which event
```

The contexts are the bounded contexts of the product, in its own words:

| Context | Owns | Package(s) |
|---|---|---|
| Fleet | the machines, their vitals, the newest versions out there | `machines`, `health` |
| Sessions | workspaces, tabs, panes; what reaches an agent, and the notes queued for one | `sessions`, `watch`, `radar`, `watchdog`, `handover`, `notequeue` |
| Roster | the model the sidebar draws: the machines laid out as workspaces, tabs and panes, with their badges | `roster` |
| Live | the page's one event stream: the roster moved, a transcript grew | `live` |
| Transcripts | what an agent said, read-only | `transcript`, `chat`, `search`, `usage` |
| Review | a folder's uncommitted work since the last look, its risk, the secret check before its commit, and the checkouts of one repository changing the same files | `review`, `secrets`, `collisions` |
| Updates | updating remuda-core, the agents, remuda; the restarts after | `updates`, `jobs`, `restart` |
| Jira | the person's issues, read only, and an agent started on one | `jira` |
| Alerts | pushes to the phone | `push` |
| Schedules | prompts on a timetable | `schedule` |
| Recipes | the saved ways to start an agent | `recipes` |
| Scenes | the morning set-up in one press, the evening tidy in another | `scenes` |
| Repositories | every repository at a glance, and fetch, pull and push on one at the person's press | `gitsync` |

## The rules

1. **`internal/server` holds no logic.** A handler reads the request,
   asks one service, writes the answer. If a handler grows a decision
   that is not about HTTP, the decision moves to its context package.
   Every context has one file in `server` with its routes, registered by
   a `…Routes(mux)` that `Handler()` calls.
2. **Scripts go through the port.** A package that runs scripts on a
   machine takes a `shell.Host` (`Run`, `Stream`, `ID`, `Label`, `Home`,
   `Local`) and never a `*machines.Machine`. The scripts themselves are
   built with `internal/script`: quoting, the `PATH` line, the `cd ||
   exit 0` preludes, the portable `stat`, the separators an answer is
   cut by. `review`, `jobs`, `search` and `usage` are written this way;
   their tests run on a `shell.Fake` with a recorded answer. A package
   that asks a machine takes `coreapi.API` and `coreapi.Terminals` from
   `Machine.Ready()`, never a client: remuda-core's adapter
   (`core.Adapter`) is their one implementation, its terminals
   (`core.Terminals`) behind `coreapi.Terminals`.
3. **Packages hear each other through the bus.** `watch` publishes
   `events.Snapshot`, `events.PaneStatus` and, off the machine's event
   stream, `events.OutputMatched`; `jobs` publishes
   `events.JobDone`; the rest subscribe. Nothing holds a reference to
   its listeners, and the full list of subscriptions is in
   `internal/app/app.go`, so "who reacts to a pane going done" is one
   screen.
4. **The transcript is read through one reader.** `transcript.Reader`,
   one per machine, is the only code that stats, tails and parses
   session files, locally or over ssh; it follows compactions and
   resolves the machine's session ids. `chat.Service` answers the questions
   the other contexts have of a pane's conversation.
5. **remuda-core owns every process and status; remuda keeps no session
   state.** The hard rules in `AGENTS.md` stand above all of this.

## What goes where

| You are adding… | It goes in |
|---|---|
| a route | `internal/server/<context>.go`, a thin handler calling the context |
| a decision about a pane, an agent, a folder | the context package, as a method on its service |
| a script a machine runs | the context package, built with `internal/script`, tested on `shell.Fake` |
| something one part must tell another | an event type in `internal/events`, a `Subscribe` line in `app.go` |
| a new feature | a package with its use cases, a file in `server` with its routes, a line in `app.go`, a `CLAUDE.md` in the package and a line in the root map |

## The page

The same idea on the browser side: layers a dependency may only point
down through, and one folder per lens.

```
┌─ app ────────────────────────────────────────────────────────────────┐
│  app/   the shell: the store (what is selected, the lens, the mode,  │
│         the overlays), the URL that follows it, Header, PaneArea,    │
│         Overlays — the only place features compose                   │
├─ features ───────────────────────────────────────────────────────────┤
│  roster · chat · terminal · review · jira · updates · usage ·        │
│  search · schedules · alerts · files · code · agents · quick ·       │
│  recipes · scenes                                                    │
│  one folder each: api.ts (its routes), pure modules with their       │
│  tests, the screen in pieces                                         │
├─ ui ─────────────────────────────────────────────────────────────────┤
│  ui/    Dialog, Notice, Toasts, Select, Icon, Logo, Markdown, hooks  │
├─ lib ────────────────────────────────────────────────────────────────┤
│  lib/   http · query · store · prefs · text · time · paths · host ·  │
│         transfer · version                                           │
└──────────────────────────────────────────────────────────────────────┘
```

1. **A screen reads the server through `useQuery`** (`lib/query.ts`): a
   fetch that follows its inputs, polls while on screen, drops an answer
   that arrived too late, says "unchanged" on a 304, and takes a
   `mutate` for what the screen already shows ahead of the server. A
   screen whose last answer is worth keeping when it comes back — the
   chat, Changes, the Git log and state — also passes `remember`, a small
   in-memory LRU under a key (never written down): the answer draws at
   once and `stale` says it has not been read again yet, which is when
   the Changes lens and the Git lens hold their writes. The
   roster is read once for the page (`features/roster/useRoster.tsx`)
   and handed out.
2. **The page's own state is one store** (`app/store.ts`): the requested
   pane, the lens, the mode, the open dialog, the menu, the panel, the
   notice, the confirm, the viewers. `actions` are the only writes, the
   URL follows it (`app/url.ts`), and nothing fixes selection up in
   effects — `current.ts` derives the shown pane every render.
3. **The layers point one way, and a test holds the line**
   (`app/layers.test.ts`): `lib/` takes nothing from above itself; `ui/`
   takes `lib/`, `ui/` and the one shared `features/files/target`; a
   feature takes `lib/`, `ui/`, its own files, other features' pure
   modules (their `api.ts` and other lowercase modules), the page state
   and actions from `app/` — `store`, `act`, `current`, `theme`, `lang`,
   `openLens`, `nextKey`, `escape`, nothing else there — and the few
   feature components listed in the test with the reason each is shared
   (`agents/SendToAgent`, `agents/DenySwitch`, `usage/RetiredNotice`,
   `roster/CollisionMark`, `recipes/RecipeMark`, `recipes/RecipesDialog`,
   `review/Hunk`, `repos/PushHeldDialog`, `updates/Updates`). `app/` and
   `features/settings/` compose screens: settings may draw any feature's
   component, and the updates dialog is shared because it opens on top of
   Settings. An import outside the rule fails the test and names the file
   and the import; a listed piece no longer used fails it too, so the list
   does not rot.
4. **The terminal is an engine outside React.** `features/terminal/
   engine/` is plain TypeScript — the transport, the intercepted modes,
   the mouse reports, the selection that stays with the text, the layer,
   copy, links, paste, the geometry — wired by `engine.ts`; `Terminal.tsx`
   is the mount that owns one engine per pane and re-applies props.
5. **Pure logic gets a test beside it** (`*.test.ts`, Vitest, node, no
   DOM): what a label says, how a diff is cut, where the screen is in the
   selection's memory. A piece that would need the DOM is split until the
   logic does not.
6. **The roster's shape is checked against the Go answer**
   (`features/roster/contract.test.ts`): the golden JSON written by
   `internal/server/roster_golden_test.go` is walked level by level and
   must declare every key the server sends and carry every field `api.ts`
   requires; a key Go sends that the page ignores is listed with its
   reason. Changing the roster JSON means changing the type, the test's
   list and the golden together.

## Why it is cut this way

The product is a set of lenses on remuda-core and the transcripts: the roster,
the chat, the terminal, the Changes lens, the updates, the Jira issues. Each
lens is a context with a vocabulary of its own, and the code uses that
vocabulary (`Input.Submit`, `Conversation`, `Baseline`, `Update`,
`Issue`). The domain is thin — the state lives in remuda-core, git and the
session files — so there are no aggregates, repositories or command
buses: a service with methods, ports for the two things every context
needs (a shell on a machine, and its core), and a bus for the few things they tell
each other. Hexagonal in shape, light in weight. The page mirrors it:
no global state manager, no router library — one small store, one
query hook, folders named after the lenses.
