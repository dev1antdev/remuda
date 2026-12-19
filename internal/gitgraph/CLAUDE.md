# internal/gitgraph

- `internal/gitgraph/` + `internal/gitops/` + `web/src/features/git/` —
  **the Git lens**, after git-graph (rabeeh-ta/herdr-git-graph, read for
  its rows, labels, menus and dialogs; gitview's "N commits" head): a
  fourth lens of an agent's pane, `?lens=git`, its button beside Changes
  (disabled, not removed, with the reason when the folder is no checkout),
  the palette's "Show the Git history" (`lens:git`, a viewer's too); a
  shell keeps its terminal alone and the split gives way to it as to
  Changes. **The reads** (`gitgraph`, tested on temp repositories: every
  label kind, Current, the pages, a fingerprint an edit does not move and
  a tag or a branch does, the index untouched, a folder outside git, a
  repository with no commit, a detached HEAD, a merge stopped on a
  conflict, a commit's files with a rename, the root commit, a patch):
  one script per request, every git call through the shell function `g`
  (`Read`: `--no-pager --no-optional-locks --literal-pathspecs -c
  core.fsmonitor=false -c diff.autoRefreshIndex=false -c core.quotepath=off
  -c color.ui=never`). `ReadState` is where the checkout stands — its top,
  HEAD, the branch, a merge / rebase / cherry-pick / revert stopped in
  progress (the per-worktree git dir's markers), that stop's own identity
  (`OperationID`: `cksum` of HEAD and the markers git left, so two stops of
  one kind differ), the refs' fingerprint
  (`cksum` of HEAD, the branch, the op and `for-each-ref` over heads,
  tags and remotes), `git status --porcelain -z` counted (untracked
  files too, `Dirty`; `Conflicts`; `Tracked`, every tracked entry), its
  tracked entries named, at most `MaxChanges` 200, and a `Tree` checksum of
  all of them — for a hard reset's confirm, which counts every file and
  refuses a tree whose tracked changes moved since the dialog opened.
  `ReadLog` is the state and
  a page: `git log -z --date-order --decorate=full --skip -n<limit+1>` over
  `--branches --tags [--remotes] --ignore-missing HEAD` (All branches) or
  `HEAD` (Current) — never `--all`, other tools' private refs — seven
  NUL-ended fields a commit, `%D` read into `Ref{kind branch | remote |
  tag | head, head}` (a remote's label dropped when Remotes is off: git
  decorates every ref), `More` from the commit past the page, git's own
  words when the log fails, the local branches and the remotes; no log at
  all before a first commit. `ReadCommit` is the body, committer and files
  against the first parent (`diff-tree -r -M -z --numstat` and
  `--name-status` joined by path, a rename's old path kept, at most
  `MaxFiles` 500, the rest counted); `ReadPatch` one file's patch
  (`--no-ext-diff --no-textconv -M` against the first parent, `show
  --format=` for a root commit, the old path beside a rename's,
  `MaxPatch` 600 KB), read from the checkout's top since the commit names
  its files from there — a workspace in a folder of the repository once
  got every patch empty (the fourth audit) — and, for a viewer
  (`inFolder`), only a file under the folder (`ErrOutside`, a 403). `HashOK` / `PathOK` guard every input. **The
  writes** (`gitops`, tested on temp repositories: each op, a branch -d
  refused as unmerged then -D, a merge stopped on a conflict and aborted,
  an abort of another op refused, an abort of another stop of one kind
  refused (two merge stops at one HEAD, a rebase gone on to its next step),
  a reset drawn before a commit landed
  refused, an op refused under an agent, the names and hashes git would
  read otherwise): `Request{op, ref, name, sha, mode, message, checkout,
  no_ff, force, head, branch, operation, operation_id}` — `checkout` (`checkout <ref>
  --`), `checkout-remote` (`checkout -b <name> --track refs/remotes/<ref>`),
  `checkout-commit` (`--detach`), `branch-create` (optionally checked
  out), `branch-rename`, `branch-delete` (`-d`, `-D` only with `force`),
  `merge` (`--no-edit`, `--no-ff` when asked; a branch or a hash),
  `rebase`, `cherry-pick` and `revert` (`-m 1` for a merge commit, the
  script's own look), `reset --soft|mixed|hard`, `tag-add` (annotated
  with a message), `tag-delete`, `abort` (`git <op> --abort` of the one
  stopped — and only that stop: `gitgraph.State.OperationID` is HEAD and
  the records git left of what is merged, picked, reverted or rebased,
  through cksum (`gitgraph.OpID`), read by `Inspect` and by the script
  right before the abort, so a second stop of the same kind that began
  while the confirm was open is refused as stale); nothing fetches, pulls
  or pushes — that is
  `internal/gitsync`'s — and nothing forces. `Validate` refuses before any
  script (`nameOK`: `sessions.RefOK` and git's own ref rules; a hash by
  `HashOK`; a known mode and op); `Inspect` reads the checkout's top,
  HEAD, branch, stopped op and its identity, and every worktree's top
  (`git worktree list`); the state carries that identity as
  `operation_id`;
  `Service.Busy` (`gitWrites` in `internal/app/gitops.go`, wired to the shared
  `checkout.HolderIn` through `holderOf`; its table test is in
  `internal/checkout`: an agent pane working or asking whose workspace folder,
  or its own pane's folder (a tab whose shell went elsewhere and started it
  there), lies in the checkout and in no worktree nested inside it, a local
  folder's links resolved as git names the top, else a turn still ending on
  such a folder) refuses with who; HEAD and the branch must be what the page
  saw (`ErrStale`), checked again inside the script right before the
  write; `w` runs it with `GIT_TERMINAL_PROMPT=0`, no editor and
  `LC_ALL=C`; `Result{ok, output (git's last lines, no hints), operation,
  conflicts, not_merged}`. Routes (`internal/server/gitgraph.go`, tested):
  `GET /api/git/log?machine&dir&all&remotes&skip&limit`, `GET
  /api/git/state`, `GET /api/git/commit?sha`, `GET /api/git/diff?sha&path&from`
  — a viewer's in a folder of its reach, on a checkout whose top holds no
  home, no closed place and no `serve.lock` (`gitTarget` over
  `viewerReachOn`, `gitgraph.Toplevel`, `Reach.AllowsCheckout`,
  `Machine.HoldsStateDir`; `viewerRoutes`), an agent key's never — and `POST
  /api/git/op {machine, dir, …Request}`, the person's alone (400 refused,
  409 busy or stale, 404 no repository, 200 with git's refusal as
  `{ok: false, output}`; then the folder's badge read again and the roster
  moved). **The page** (`features/git/`): the lens remembers its last reads
  per checkout and scope (`useQuery`'s `remember`, 16 each): the graph and
  where the checkout stands draw at once, and while either is a remembered
  one the server has not confirmed (`stale`) no menu opens, the sync rows
  say `Reading the checkout again: a moment.`, and every write — a row's
  op, a dialog's, the abort, fetch / pull / push — sends nothing (checked
  at send time, `useSync`'s own too); **every write carries the context
  (`head`, `branch`, `tree`) captured when its menu was opened**, never the
  latest, so one on a checkout that moved meanwhile is refused as stale
  (409) by the server. `GitLens.tsx` composes
  `GitHeader.tsx` (All branches | Current and Remotes, pref `git.scope`
  per device; the current-branch chip after them, accent tint, "detached
  at <8>", "…" until read, so a checkout moves nothing beside it; "N
  commits", "300+ commits" while more follow; a spinner's place kept;
  **Fetch, pull or push** — one `Menu` behind a cloud `icon-btn`, the
  person's alone, `syncMenu.ts` tested: the Repositories place's own calls
  and words (`features/repos/syncApi.ts`, `outcome.ts`) on the lens's
  checkout through `useSync.ts`, one at a time, Fetch, Pull, Push and Push
  without hooks (`--no-verify`, the pre-push hook not run), pull and push off while
  HEAD is detached, a push the secret check holds opening the place's
  `PushHeldDialog`, the history read again after each; Read the history
  again), `GitStopped` (`GitStates.tsx`: "A merge
  stopped on conflicts in 3 files." with Open Changes to resolve and
  Abort behind a confirm), `GraphTable.tsx` (`role=grid`, `aria-readonly`;
  the columns' heads, the rows, Load 300 more; one set of handlers: a
  click picks a commit, the uncommitted row opens Changes, a double-click
  on a branch's label checks it out, a right-click — or a ⋯ at a touch
  screen's row end, or a label tapped there — opens `MenuAt` (`ui/Menu.tsx`,
  a menu at a point, its anchor portalled into the body) for what is under
  it; the keyboard: one Tab stop on the picked commit or else the first,
  ↑ ↓ Home End move the selection through `stepRow` (never onto the
  uncommitted row), ↵ and Space a click on the focused row, the focus
  following the selection without scrolling by the focus itself — the
  picked row is scrolled into the scroller's view whenever the selection
  changes; a viewer gets no menus and no checkouts), `GraphRow.tsx`
  (memoised; rows 24 px; the lanes an SVG, 12 px apart, a fork or merge a
  cubic curve, the dot 8 px, HEAD and the uncommitted row a ring; the
  column `min(lanes, 40%)`; `gridcell`s, the one Tab-stop row `tabIndex`
  0; labels after `labels.ts` in `.git-refs` — the checked-out branch
  first, filled, ✓; a same-named remote riding on its branch; a remote
  alone with its cloud; tags amber; a detached HEAD filled accent; names
  cut at 22; the description a grid of `fit-content(50%)` and the
  subject, so the labels take at most half the width and a chip's
  `.git-label-text` shrinks to an ellipsis past that; under 600 px of the
  lens only the first label shows, with a `.badge.quiet.git-refs-more`
  `+N` count of the rest; merge commits dim, HEAD's row tinted in its
  lane's colour; the selected row `.on` `--bg-active` with a 3 px
  `--accent-ink` edge, its focus ring 2 px inside; Date
  `now`/`12m`/`3h`/`6d`/`Oct 3`, Author and Commit from 600 px of the
  lens, a container query), `CommitDetails.tsx` (the log's hash, the refs
  by their full names in `.git-meta-refs` — `.linkish` buttons for the
  person, opening the same `menuFor` menu as the row's label, plain text
  for a viewer and for HEAD, and left out with the remotes off — the
  parents, author and date at once, the body, committer and files with
  `+a −d` as they come, a loading state shaped like rows; a file opens
  `CommitDiff.tsx`, the review's own `hunks.ts` rows and its `Source`
  from `Hunk.tsx`, words marked and the code coloured) and `OpDialog.tsx`
  (420 px, after git-graph's dialogs:
  inputs, a mode as radio cards, a box to tick, the button `btn danger`
  where it loses something, git's words kept in it when git refuses; a
  branch -d refused as unmerged asks again in red; a merge left on
  conflicts closes it with a toast). Pure and tested: `lanes.ts`
  (`foldLanes`, after git-graph's `lanes.js`, carrying its state so the
  next page goes on where the last ended), `history.ts` (`historyOf`,
  `withPage` — null once the refs moved, the history read again —
  `withUncommitted`, `rowCommit`, `stepRow` — the row a key moves the
  selection to, never the uncommitted row), `labels.ts`, `menus.ts` (`menuFor`:
  git-graph's rows minus push, pull, fetch, stash and a remote delete),
  `ops.ts` (`specFor`, `asksFirst` — only a local checkout of a clean tree
  runs at once — `requestOf`, `problemOf`, `dangerous`, `loseWords`,
  `doneWords`), `words.ts` (`dateWords`, `stampWords`, `whereWords`,
  `laneColors` — the theme's terminal sixteen as `ansiPalette` gives them,
  blue, green, magenta, yellow, cyan, red, then the bright ones —
  `commitsWords`, `stoppedWords`), `checkout.ts`. `useHistory.ts` reads
  the pages shown in one request (at most 30 pages on a reread) and the
  state every 4 s while the lens is on screen; a fingerprint that moved
  reads the history again, once for each fingerprint, and the uncommitted
  row follows the state at once. Russian in `lib/i18n/ru/gitgraph.ts`
  (words other lenses may say otherwise go through `tc("git", …)`). The
  e2e display suite opens the lens on the repository (two commits, a tag,
  the linked worktree's branch, the work uncommitted) in every pass, a
  commit's details, a file's diff with its words marked, a branch's menu
  and its delete asked and cancelled, the branches checked to be as they
  were; then, with an orphan branch of 320 commits and on HEAD a remote,
  a long branch and a tag made in the fixture and taken away after, the
  labels of one commit at a phone's and a desk's width, every ref whole in
  the details with the tag's menu opened from there and closed, the
  history scrolled past one page and Load 300 more, the keys of the grid
  at a desk — and the rows held to 24 px, their lanes to the row's top
  and the graph column to one place, the labels to half the description,
  and the picked row to the scroller's view, on every screen.
