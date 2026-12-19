# internal/collisions

- `internal/collisions/` — **the collision radar** (tested on real clones
  and worktrees through `shell.Local`): agents in different checkouts of
  one repository — worktrees of a machine, clones on several — told they
  change the same files before the merge says so. `Groups` takes every
  connected machine's workspaces (`WorkspacesOf` off the watcher's
  snapshot; `internal/app/collisions.go` wires the lookups) by `RepoKey` —
  the origin's address through `teleport.RemoteKey`, so ssh and https
  agree, else the main folder on its machine (`review.Store.Root` /
  `Remote`, read by the badge sweep) — and keeps a repository only while
  two or more *active* folders share it (an agent pane runs there, or
  work waits uncommitted); a folder two workspaces share is one checkout,
  and two folders inside one checkout one work (`membersOf`, by the
  checkout's top). Only those folders are read: **one script per
  machine** (`Script`, side by side across machines, 60 s each) a minute
  apart (`Every`, `Service.Loop`, never two sweeps at once). The base is
  **the merge base with the repository's main branch**: origin's default
  branch (`refs/remotes/origin/HEAD`), else origin/main, origin/master,
  main or master — and the local branch of that name when it holds the
  remote's (`mainScript`: a main ahead of origin, with commits every
  branch off it shares, would make every worktree collide with every
  other); the work is `git diff -U0 --no-ext-diff --no-textconv
  --no-renames --full-index <merge base>` from the checkout's top — the
  branch's own commits and the uncommitted work alike — summed up by an
  awk (`diffAwk`: a file's new blob, binaries, each hunk's old and new
  range, at most `maxLines` 6000 lines, a header's `---` told from a
  removed `-- comment` by where it stands) plus the untracked files
  (`maxUntracked` 2000, each a change of the whole file). `Compare` is
  what two works both change: nothing for a file both left as the same
  blob or both deleted (`Gone`), the same lines when two hunks touch —
  the same lines or lines side by side, which a merge counts as one
  conflict, in half-lines so an insertion sits between two lines
  (`halves`) — or either changed it whole (binary, new), with the region
  in the base's lines; else the file only. **Which lands first**
  (`Order`): the one with a pull request still open (named and read OPEN
  or not read yet), else the one whose agents have finished, else the
  smaller change, else by name — the other rebases on it. Each side's
  `Collision{with {machine, workspace, name, dir, branch}, files (the
  same lines first, at most `MaxFiles` 20, `more`), lines, first, why,
  main}` is kept by folder (`Service.For`, the roster's
  `session.collisions`; `Changed` wakes the live hub when it moved); a
  machine that did not answer, or a removed one (`Forget`), takes its
  collisions out. **One push per new overlap of the same lines**
  (`Words`; `Notify`, kind `collision` — the webhooks' and the
  activity's review family — to the workspace that lands second, so the
  quiet hours hold, and none while either folder is muted): an episode
  per pair of checkouts, kept in `collisions.json` so a restart tells no
  standing overlap again, ended only when both were read and no longer
  touch (a machine away keeps it, so its return is no news). The page:
  `features/roster/collide.ts` (tested: `whereWords`, `markWords`,
  `orderWords`, `collisionWords`, `gravest`), `CollisionMark.tsx` (the
  `zap` alone on the sidebar card's first line beside its badges
  (`compact`; `markWords` joins the card's tooltip, its second line left
  to the branch, the issue and the agent's words), and the `zap` and the
  other's name under the review row's name, amber for the
  same lines, the story in its title; `usePeerName` the neutral names while screen sharing hides
  the other, and nothing on a hidden folder's own card),
  `features/review/CollisionNotice.tsx` (what the Changes lens reads: a
  notice per collision under the risk strip's collisions disclosure, warn
  for the same lines, opened on request beside the second opinion, and
  `useCollisions` what the strip, the panel and the note read),
  `features/review/risks.ts` (tested: the selected file's note above its
  diff says which base lines of `main` touch, with which workspace and
  which lands first — this file's own overlap's lines, never the
  collision's other files' — or that only the file is shared on other
  lines or the bases differ). The e2e display suite
  dresses the roster with a collision between the repository and its
  worktree, one with a clone on a machine not on the sidebar, and their
  risks, and expects every mark.
