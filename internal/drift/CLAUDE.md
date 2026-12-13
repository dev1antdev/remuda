# internal/drift

- `internal/drift/` — **Fleet setup: how every machine is set up, side
  by side, the odd one out marked** (tested: the script on this
  machine's sh, awk, sed and git in a temp HOME with anonymized config
  files and a repository with a linked worktree one
  commit behind; `Parse` on fixture lines; `Build` on a fleet of
  fixtures). `Script(dirs)` is one read-only POSIX script per machine,
  no agent run: remuda's MCP server in each agent's own config —
  `~/.claude.json`'s top-level `mcpServers` (`serversAwk`: the names one
  indent under the top level of a pretty-printed JSON file, so a
  project's own servers deeper in it never count), Codex's
  `${CODEX_HOME:-~/.codex}/config.toml` `[mcp_servers.remuda]`, Gemini
  CLI's `~/.gemini/settings.json`, Kimi's `~/.kimi/mcp.json` only when
  there is one (else unread, no cell); the global instruction files
  (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.gemini/GEMINI.md`)
  as sha256 and mtime (`sha256sum`, else `shasum -a 256`, else openssl);
  and for the watcher's workspace folders the main checkout of each
  (`script.MainFolder`, the folder `pwd -P`'d so a worktree and its
  repository count once): the origin without a user or token in it
  (`sed` strips `scheme://user:token@`), the root commit when there is no
  origin, the branch, the upstream and `rev-list --left-right --count
  HEAD...@{u}` as of the last fetch (no fetch: `FETCH_HEAD`'s mtime is
  when), and `RepoFiles` (CLAUDE.md, AGENTS.md, .claude/settings.json)
  hashed. Only names, versions, hashes, flags and times leave the
  machine. `Build(machines, at)` is the `Table`: `Column`s, `Section`s
  agents (`agent.version`, `agent.via` per agent of `health.Agents`), remuda (`remuda.version`,
  `code.version`, `core.version`, `mcp` per
  agent installed, `statusline`), claude (`claude.model`, `claude.fast`),
  instructions, and a `repo` section per repository on two machines or
  more (`repoKey`: `teleport.RemoteKey` of the origin, else `root:<first
  commit>`; named owner/repo, `folders` by machine for the sharing mode;
  `repo.branch`, `repo.behind`, `repo.file` per RepoFiles), the rest as
  `single`; a row holding nothing anywhere is left out, a machine away or
  whose read failed has no cell (the vitals' rows still stand for a failed
  script). `settle` is the rule: the norm is the value most cells share; a
  tie goes to the better value where the row ranks them (`newer` versions
  over older and installed over not, `yes` for a flag remuda installs,
  `present`, `fewer` behind),
  else the row is `split` and every cell marked so; a cell off the norm is
  `odd`; one cell is `single`. **Bring in line** only through updates
  remuda already has: on a row that differs, every cell below the row's
  best gets the machine's own offered `updates.Update` as its `Action`
  when it offers it (`agent.version` → the agent,
  `remuda.version` → remuda-release else remuda,
  `code.version` → code, `core.version` → core, `mcp` → mcp, `statusline` → statusline); the
  machines below the best with no such update, and every other marked
  cell not at the best value (each of them in a row that ranks nothing:
  a hash, a model, a branch), are the row's `hand`, the page's to say by
  hand — a machine ahead of the rest is never told to do anything. `Service.Table(fresh)` reads every
  connected machine of `Manager.List()` side by side (a `-server` host
  is no column), each read standing `FreshFor` a minute, one at a time per
  machine, `ReadTimeout` 30 s; fresh reads at once and `Health.Refresh`es
  the vitals too; `Forget` on `events.MachineRemoved`. Route `GET
  /api/fleet-setup[?fresh=1]` (`internal/server/drift.go`; not a viewer's
  nor an agent key's). The page: `features/updates/FleetDialog.tsx`
  (dialog kind `fleet-setup`: "Fleet setup…" in the Updates dialog's
  foot, the machine's ⋯ menu, the Server place and the palette; never
  for a viewer) over `FleetGrid.tsx` — a column per machine (away or not
  read said under its name, the error in its Tip), a `<tbody>` per
  section, the row's label a `Tip` with `rowExplain`, an `odd` cell amber
  (`.fleet-cell.is-odd`) and a `split` one edged, each marked cell's Tip
  saying the norm, a hash or a behind cell's the full hash and when it
  changed or the upstream and the last fetch; the table scrolls sideways
  inside `.fleet-scroll` with the labels sticky, the page never — and only
  the rows that differ until "Show every fact"; **Bring in line** lists
  each update once per machine with the rows it fixes and its command in
  a `<details>`, Run… swaps the dialog for that machine's `UpdatesDialog`
  opened on that `what` (the command again before Run, then the job's
  log; its close comes back, its finish reads the table afresh), Run…
  disabled for a machine the roster does not list; **By hand** says what
  to do on the row's `hand` machines (`handWords`: install
  the agent, `/model` or settings.json for
  the model, copy the instruction file — naming whose copy changed last
  — commit and pull a repository's file, pull a checkout behind; remuda
  never writes the agents' configs); `fleet.ts` the pure part, tested:
  `sectionTitle`, `rowLabel`, `rowExplain`, `valueWords`, `cellTip`,
  `differs`, `shownSections`, `summaryWords`, `bringInLine`, `byHand`,
  `handWords`. Under the screen-sharing mode the machines go by their
  neutral names and a repository with a hidden folder by its project's.
  The e2e display suite fakes the route (`fakeFleet`) and checks the
  marks, the filter, the two updates and Run… opening Updates.
  **skillshare** (`skillshareSection`, `skillshare.go`): its version and a
  Windows migration waiting (the vitals), and what one read of the machine
  finds (`ReadSkillshare`, `SkillshareScript`): `project list --json` and
  `mcp list -g --json` — the only two skillshare commands remuda runs for the
  table, from `$HOME` with `SKILLSHARE_AUTO_UPDATE_CHECK=false`, and neither
  where `script.SkillsharePending` holds — and the source repository read by
  remuda's own `ReadGitAll`: `script.SkillshareLocate` takes the git root from the config's
  plain top-level `git_root` / `source` / `sources.skills` (a quoted key, an
  anchor, alias or merge key, or a value it cannot read for certain leaves
  no source at all) and only when that folder is a repository of its own,
  not one nested in another checkout — then the commit and how far behind
  its upstream as of the last fetch. No uncommitted-changes cell: `status`
  and `diff` can run a tracked file's clean filter, as Git LFS's does,
  moving content into its object store — a write.
  Rows `skillshare.version` (the `skillshare` update for the older or
  missing one), `skillshare.migrate`, `skillshare.commit`,
  `skillshare.behind`, `skillshare.projects`, and one
  `skillshare.mcp` per server; no hook or plugin rows — reading hooks runs
  skillshare's persisting config load, and plugins every agent's own CLI.
  Nothing here writes; a read may still move skillshare's own legacy
  `backups`/`trash`/`logs` once (`--version` / `mcp list`), the accepted
  residual. The read-only proof in the PR: `--version`, `project list` and
  `mcp list` leave a symlinked legacy config and its checkout unchanged,
  while `status -g --json` changes it (why the table does not call it).
