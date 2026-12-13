# internal/arena

- `internal/arena/` — **one prompt to several agents side by side**
  (tested): an arena is a prompt — written in its dialog — and 2–6 lanes, each an agent kind and its model on a
  repository workspace of a machine (`Check` refuses a shell, an unknown
  agent, a model the kind takes no flag for); `arenas.json` in the
  state dir, the newest `Keep` 30. `Service.Start` answers at once with
  every lane starting and makes them one after another in the
  background: `WorktreeCreate` (the core adapter's git script, `internal/core/worktree.go`, which with the lane's
  base `HEAD` refuses a branch of that name already there rather than take
  it over and delete it on Keep) off the lane's workspace on
  branch `arena-<arena>-<lane>`, the commit it stands on noted as the
  lane's `Base`, the agent through `sessions.StartAgentWith` with the
  model, then `sessions.Handoff` hands the prompt over as a start
  does (Claude Code's trust question for that very worktree answered yes
  through `sessions.TrustPrompt`, any other question pushed once); a lane
  refused on the way keeps its reason. `Service.Stats` reads each lane's
  work against its base — commits, staged, unstaged and new files,
  `.gitignore` kept — through a throwaway index (`GIT_INDEX_FILE`, so
  the lane's own index never moves), one script per machine, at most
  every 15 s. `Service.Keep(arena, lane)` keeps one and closes the
  others: each one's whole work saved by `PatchScript` (a binary patch
  `git apply` takes back on the base, through the plumbing `diff-index`, which no diff setting of the person's changes; a lane whose base was never read is kept) to
  `<state>/arenas/arena-<id>-lane-<n>-<agent>.patch`, 0600, then its
  workspace closed and its worktree and the lane's own branch removed
  with `worktrees.Discard` (`ownBranch`: never a branch the lane's agent
  checked out there since); a lane whose work could not be saved, or whose
  machine is away, stays as it is with the reason in its note, and
  keeping the same lane again tries it once more, while another lane is
  refused once one was kept; the arena's own lock (`arenaLock`) makes a
  lane and a Keep one at a time, so a lane being made is waited for and
  one not made yet never is (`stillStarting`); the throwaway index's
  folder is removed only when `mktemp` made one; a task's
  arena gets a comment saying what was kept and where the patches are.
  **What was decided outlives the arena** (`outcomes.go`, tested): the
  first Keep notes every lane that ran an agent as an `Outcome{arena,
  lane, agent, model, kept, run_id, at}` in the file's `history`
  (the newest `HistoryKeep` 300, kept when the arena is forgotten;
  arenas decided before it are read in at `Open` with the models they
  asked for), the model the meter read off each lane's pane just before
  the others close (`Service.ModelOf`, the app's `usage.Tracker.Display`
  name), else the one asked for. `repositoryOf` in `arena.ts` (tested)
  finds the repository a past run's worktree branched off (its workspace's
  `folder` while it is open, else the `<repository>` of the core's
  `~/.herdr/worktrees/<repository>/<name>`).
  Routes (`internal/server/arena.go`): `GET /api/arenas` (the newest
  five with each lane's `stats`), `POST /api/arenas`, `POST
  /api/arenas/{id}/keep {lane}`, `DELETE /api/arenas/{id}` (forgets the
  arena, the lanes stay). The page: `features/arena/` — `ArenaDialog.tsx`
  (dialog kind `arena`: the prompt, the lanes — agent, model as the
  start dialogs offer it, machine, repository — two to six; "Arena…" in
  a task's Start dialog with the task's prompt, the palette's "Arena:
  one prompt to several agents…"), `ArenaPanel.tsx` (panel `arena`, the
  palette's "Arenas", opened after a start: a card per lane — the agent
  and its model, the machine, its state off the roster's radar, the
  first line of what it answered or the lane's note, +ins −del · files,
  how long it ran, its cost off the meter, its branch, Open and "Keep
  this one" behind a confirm that says what happens to the rest; Forget
  once decided; polled every 5 s while open), `arena.ts` the pure part,
  tested: `repositories`, `defaultLanes` (two different agents on the
  repository on screen), `whyNot`, `requestOf`, `statWords`, `paneOf`,
  `runSeconds`, `keepWords`.
