# internal/teleport

- `internal/teleport/` — **the work moved to another machine** (tested on
  real temp repos through `shell.Local` and on `shell.Fake`): the
  laptop closes, GOG carries on. `Inspect(host, dir)` reads the checkout
  in one script (`Source`: root, branch, HEAD, origin's address, a root
  commit, commits on no remote-tracking branch, staged / unstaged / new
  file counts) and refuses what cannot travel — outside git, a detached
  HEAD, a merge, rebase or cherry-pick in progress, conflicts.
  `Checkouts(host, dirs, src)` lists a machine's checkouts among its
  workspaces' folders, the same repository's first (`SameRepository`
  over `RemoteKey`: the ssh and https spellings of one remote agree;
  `RemoteScript`, the remote's reader).
  `Move{Source, SourceDir, Target, TargetDir, Start}.Run(say)` is the
  whole way, every step told to the job's log: `Fits` (the target folder
  holds the same remote, or, where either has none, the source's root
  commit), `Pack` (one tar on the source's stdout — `meta`, a git bundle
  of the branch's commits on no remote-tracking branch, none when all
  are on a remote, the whole branch when there is no remote; the staged
  and the unstaged changes as two binary patches; the new files git does
  not ignore as a tar; at most `MaxPack` 256 MB; nothing in the checkout
  changes), the archive put on the target through `Host.PutFile`
  (`Machine.PutFile`: written here, or `cat` over the ssh master), `Land`
  (the archive removed on its way out whatever happened, its path held in
  a variable so a temp folder with a space in it is no trouble; the bundle verified, the target's remotes fetched when it lacks the
  base, `needFull` when it still does — then the whole branch is sent
  again; the branch under its own name or `<branch>-from-<source>` when
  the target has one so named; a worktree under
  `~/.herdr/worktrees/<repo>/`; the staged patch applied with `--index`,
  the unstaged one to the files, the new files unpacked; a failure after
  the worktree was made names it and leaves it for the person), then
  `Start` with the worktree. Nothing goes through a remote — no push, so
  no CI and no branch on a shared server — and `~/.claude` is never
  written on either machine: the conversation travels as the handover's
  text. The flow itself is `internal/teleport/service.go`'s `Service`:
  `Targets(source, pane)` (the source's words and every connected
  machine's checkouts, read in parallel), `Move(source, Request)` (the
  agent label through `sessions.AgentLabel`, the source pane and folder,
  the gist, the job on the target, `sessions.StartIn` in the new
  worktree, the first prompt `Preamble` — where the work came from, how
  it arrived — plus `handover.Text`, the feed row kind `teleport`) and
  `Result(job)`, kept `Keep` 10 minutes after the move ends and swept.
  Refusals are tagged without changing their words: `ErrInvalid` (400),
  `ErrNotFound` (404), `*HeldError` (409, herdr on either machine),
  `ErrUnreachable` (502), `ErrNoRunner` (503).
  `internal/server/teleport.go` is the three thin handlers over it (`GET
  /api/teleport/targets?machine&pane`, `POST /api/teleport {machine,
  pane, target, folder, agent, model?, args?, turns?}` → a job followed
  through `GET /api/jobs/{id}`, `GET /api/teleport/{job}`), the service
  built once per `Server` so both mounts of `Handler` share the results;
  `service_test.go` moves real work between two clones of one repository
  with `HOME` in a temp folder and checks the worktree, the started agent
  and the Preamble. The source pane, its agent and its checkout are left
  as they are. The page:
  `features/teleport/TeleportDialog.tsx` (dialog kind `teleport`: "Move
  the work to another machine…" in the workspace's ⋯ menu and the
  palette, never for a viewer — the machine, a clone of the repository
  there or a folder typed, the agent, how much of the conversation in
  full; then the job's log, Open it there and Close the agent here…;
  `teleport.ts` the pure part, tested: `firstTarget`, `folderChoices`,
  `firstFolder`, `folderOf`, `whyNot`, `targetHint`).
