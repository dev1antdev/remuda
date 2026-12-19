# internal/gitstage

- `internal/gitstage/` — **the Changes lens's git writes, each at the
  person's press** (the person's decision of 2026-11-13; tested on real
  temp repositories with git told nothing of the person's config, hooks
  or signing — `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM`). `Service.
  Stage(host, dir, paths, bulk)` is `git --literal-pathspecs add --`
  (a deletion staged as one, a name such as `[a].txt` that file alone),
  `Unstage` `reset -q HEAD --`, or `rm -q --cached -r -f --` before the
  first commit — the working tree left as it is — both in chunks of
  `chunk` 200 paths; `Discard(path, kind)`: `unstaged` checks out the
  index's copy, `all` checks out HEAD's (a file HEAD lacks is `git rm
  -f`'d), `untracked` deletes the one file with `git clean -f -q --`
  after checking git tracks it not and it is a file; `Commit(CommitRequest
  {message, stage, amend, head, no_verify})` stages `stage` first (Commit all),
  refuses nothing staged, writes the message to a temp file (`MaxMessage`
  16 KB, it travels inside the script) and runs `git commit -q -F`, the
  repository's hooks and signing as they are — `no_verify` (the commit
  box's Skip hooks, for that one commit) adds `--no-verify`, so its
  pre-commit and commit-msg hooks do not run; signing stays git's and the
  secret check, the page's own, stands — 2 minutes at most (tested: a
  commit and an amend past a refusing pre-commit and commit-msg hook); an amend
  goes only while HEAD is the `head` it was chosen on ("choose Amend
  again"); `LastCommit` is HEAD and its message. Every write first reads
  the checkout (`probeScript`: its top, whether there is a commit, the
  unmerged files) and is refused (`Refusal{error, paths}`, a 409): while
  `Busy(machine, dir, top)` names an agent — `internal/app/changes.go`:
  a pane the watcher's snapshot has working or blocked whose workspace
  folder or cwd is inside the checkout's top or the lens's folder, else a
  turn `undo.Tracker.Going` in one of them — while another write runs in
  the checkout (a lock per machine and top), for a path that is absolute,
  climbs out or reads as an option, and around a conflict: a bulk action
  passes over a conflicted file (`Done.skipped`), staging one alone needs
  no `<<<<<<<` or `>>>>>>>` left in it, it is never unstaged nor
  discarded, and no commit runs while one is in the folder. git's own
  refusal is `GitError` with its words (a 502). Never a force, a reset of
  a branch, a stash or a clean past the one file. Routes
  (`internal/server/changes.go`, the person's only — neither a viewer
  link nor an agent key reaches them, tested): `POST /api/review/stage`
  and `/unstage {machine, dir, paths, bulk}`, `POST /api/review/discard
  {machine, dir, path, kind}`, `POST /api/review/commit {machine, dir,
  message, stage?, amend?, head?, no_verify?}`, `GET /api/review/last-commit`; after
  each write the folder's badge is read again and the roster moves.
