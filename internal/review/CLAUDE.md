# internal/review

- `internal/review/` — the **Changes lens**: a workspace folder's
  uncommitted work, what `git diff HEAD` shows — files changed against
  HEAD, staged or not, plus untracked ones — with the ones that moved
  since the reviewer last looked marked fresh, and the commits made since
  that look. Never what a merge, a pull or a rebase brought into HEAD: a
  diff against the commit reviewed last once listed the five hundred
  files a merge of staging carried in. A baseline per `machine|folder`
  (`review.json`: HEAD then, blob hashes of the files dirty then, and the
  verdict the agent was told, if any) is set by `POST /api/review/seen
  {dir, verdict?}` — and since the baseline keeps only the last word, every
  verdict (approved or changes, never a silent look) is also appended to
  `review-verdicts.json` (`history.go`, tested: `Verdict{machine, dir,
  verdict, at}`, the newest `HistoryKeep` 1000, a store from before
  starting it with each baseline's verdict, written at once so a later
  silent look takes nothing away; `Store.Verdicts(since)`); `GET /api/review?dir=` runs one shell (`shell.Text` on
  the machine: local `sh -c` or over ssh) for branch, HEAD, the commits
  `baseline..HEAD` along the first parent (a merge is one line, not the
  history it brought; the newest `maxCommits` 300 listed and the rest
  counted as `commits_total`, the head saying "the newest 300 of 1,204
  commits"), `git diff --numstat HEAD`, untracked files, the
  current blob hashes and each listed commit's resulting blobs (one `git log --raw`, never a
  process per commit: a repository pulled after weeks has hundreds, and
  the loop outran the shell's minute; the uncommitted files' sizes come
  from one `wc -c` and their blobs from one `git hash-object
  --stdin-paths`, both batched, the hashes over repository-top-relative
  paths since git reads stdin from the top; when git stops on a file it
  cannot read that file prints nothing and the batch goes on from the
  next, so no other file's blob moves (#378)) — a file
  is *fresh* when its blob moved since the baseline (or there is none); a
  commit is *seen* when every blob it brought is the one reviewed (a
  commit of reviewed work, an amend, a rebase). A look records the blob
  of every file the review showed — changed against HEAD or untracked —
  so that a commit of that very content brings nothing new and a file
  committed as reviewed leaves the list. `GET /api/review/diff?dir=&path=`
  is one file's diff from the blob the baseline recorded for it (only the
  edits since the look; a file deleted since diffs as its removal), else
  against HEAD (an untracked file whole) — always `--no-ext-diff`, so a
  difftastic set as the external driver stays out of it.
  **What git sees of the work** (`status.go`, `outgoing.go`, `sides.go`,
  `base.go`, tested on real temp repositories in `status_test.go`): the
  summary's script also prints `git status --porcelain=v2 -z
  --no-renames --untracked-files=no -- .` (its paths from the repository's
  top, the folder's `--show-prefix` cut off) and the staged and unstaged
  `--numstat -z --relative` (`statusScript`, every read through `readGit`:
  `--no-optional-locks -c core.fsmonitor=false -c
  diff.autoRefreshIndex=false`, so a read never writes the index — without
  the last, git's diff refreshes the stat of a file only touched and
  writes the index back under the `index.lock` an agent's own git add or
  commit may want; the summary's numstat, the uncommitted files' list for
  their blobs (numstat's paths, which leave such a file out as
  `--name-only` would not), the sidebar sweep's numstat and the file
  viewer's diff read the same way, `readlock_test.go`) — each `File` carries `index` / `work` (git's letters, M A D
  T), `conflict` (an unmerged file's two letters, UU both edited, AA, DD,
  AU, UA, DU, UD) and `staged` / `unstaged` (`Stat{added, removed,
  binary}`, a file partly staged holding both), and a file the diff
  against HEAD does not show (staged and changed back, any file of a
  repository with no commit yet) is added (`withStatus`); and the commits
  not on the remote (`outgoingScript` → `Summary.outgoing {against,
  upstream, commits [{sha, short, author, when, subject}], total,
  behind}`: `@{u}..HEAD`, else from the merge base with `origin/HEAD`,
  origin/main or origin/master for a branch never pushed, the newest
  `maxOutgoing` 100, `behind` the upstream's commits HEAD lacks as of the
  last fetch — nothing fetches); `Summary.busy` is the route's, the agent
  at work in the checkout (`gitstage.Service.Busy`). `GET
  /api/review/diff` also takes `side=staged|unstaged` (`DiffSide`: `diff
  --cached`, or the index against the working tree), `commit=<sha>`
  (`CommitDiff`, the change against the first parent) and `base=<merge
  base>` (`BaseDiff`, the merge base to the working tree, an untracked file
  whole); `GET /api/review/commit?sha` is `ReadCommit` (author, time,
  subject, body and the files with their counts and letters), `GET
  /api/review/conflict?path` is `Conflict` (the index's stages present —
  1 base, 2 yours, 3 incoming — and the file's text with its markers, cut
  at 512 KB, `binary`, `missing`), and `GET /api/review/base?base=` is
  `Store.Base`, **the branch's whole work against the branch it was cut
  from**, after gitview's ancestry ranking (`detectScript`, `forkBase`,
  tested): the branches merged into HEAD (the newest 12, the first
  `ancestors` 4 that are not the branch's own, `origin/x` for `x` among
  them) and the trunks (`origin/HEAD`'s, origin/main, origin/master,
  origin/next, origin/develop, main, master, next, develop that exist)
  each with `rev-list --count --max-count=500` from where HEAD left it,
  the fewest commits winning, ties to the conventional trunk, then the
  shorter name; a trunk itself is cut from nothing and compares with
  origin's default branch, else the first of origin/main, origin/master,
  main, master that is not itself; kept per folder while HEAD stays
  (`Store.bases`, the files script guarded by that HEAD and read again
  once it moved), a base the person pinned (`RefOK`) used instead —
  `BaseView{base, detected, merge_base, ahead, refs, files}`, the newest
  40 branches as `refs` to pin. The routes are in `server/changes.go`;
  none is a viewer's or a key's.
  The lens shows fresh files first and folds the rest behind "N files
  unchanged since you looked"; seen commits are dimmed. Every
  `events.Snapshot` goes to `review.RefreshBadges`, which runs `Badges` a
  minute apart and never two at once per machine, one shell over
  `Snapshot.WorkspaceDirs()` that also reads each folder's branch
  (`git symbolic-ref`, a short hash when detached; `Store.Branch`, set
  by a summary too unless detached, dropped with the badge for a folder
  that stopped being a repository) and its repository's main folder (`Store.Root`: for a
  linked worktree the parent of `git rev-parse --git-common-dir`, so a
  worktree made outside the core still joins its repository's folder in the
  sidebar — git names a linked worktree's repository by its real path —
  else the checkout's own top folder, since a submodule's git dir sits
  under its parent's `.git/modules`), the address of its origin, else its
  first remote (`Store.Remote`, what every checkout of one repository
  shares, for `internal/collisions`), its branch against its upstream
  (`sync.go`, tested on temp repositories: `git rev-list --left-right
  --count 'HEAD...@{u}'` when there is one, as of the last fetch — never
  a fetch — `Store.Sync`, the roster's `session.sync {ahead, behind}`,
  none for a detached HEAD or a branch without an upstream), and for the review queue's risk the
  work's **profile** (`work.go`, `profile.go`: git's `--numstat HEAD`, the
  untracked files' size through `wc -c` — read off the inode, never the
  file — and every uncommitted path classified: `Store.Profile`); and the roster carries `session.dir`, `session.branch`
  and `session.review {changed, fresh, ready, risk}` for the sidebar's card, beside
  `session.folder` and `session.icon` (`internal/icons`). **The risk**
  (`risk.go`, `profile.go`, tested on real checkouts): `RiskOf(profile,
  signals)` sums points for what makes a review risky and caps them at
  100 — the size (`profile.Lines()`: git's lines and the new files' bytes
  as forty a line; big from 500 lines or 25 files 25, sizeable from 150 or
  10 10), source files changed with no test changed beside them (in their
  folder, or a test carrying their name: `testedBy`; 5 each, 20 at most),
  a migration or schema 15, sign-in / permissions / secrets / crypto
  paths by their words 15 (`sensitiveKind`, `pathWords`), CI config 10, a
  lockfile 5, the secret check's findings 40, an open pull request's
  failed checks 20, conflicts 15, changes requested 10 (off the roster's
  `pane.pr.status`), another checkout changing the same lines 20 or the
  same files 8 (`internal/collisions`) — high from 50, medium from 20,
  each `Reason{kind, points, count, lines, paths, same, with}` the
  weightiest first; `server.riskSignals` gathers the signals. **The secret
  check's answer is kept** (`NoteScan`, by the route) and counts while the
  work is the one it read: `Secrets` drops it once a sweep sees the
  uncommitted blobs move after it (the work's fingerprint, `movedAfter`:
  the start of the sweep before the one that saw the change) — no scan
  ever runs for the queue.
  **The page remembers the lens's last read** per folder (`useQuery`'s
  `remember`, the key `machine|folder`, 16 folders kept): a pane or a tab
  switched back to draws the list at once, and until the fresh answer lands
  (`stale`) every write is held — on the buttons, and again at the moment it
  would send, where a confirm or a dialog accepted meanwhile sends nothing
  and says so (`writeRefusal`, `summaryMark`: the mark of what a write acts
  on — HEAD, each file's letters, conflicts, two sides and blob — captured
  at the press, so a read that changed nothing a write acts on holds
  nothing; `Reading the folder again: a moment.`,
  `The list changed since you pressed it: look at it and press again.`;
  reading a diff, the second opinion, Undo a turn…, Look again and the base
  scope stay open).
  `features/review/Review.tsx` draws it (`Diff.tsx` the file rows,
  `Hunk.tsx` a hunk's rows in one column or two with a comment box under
  the tapped row, `hunks.ts` the parsing — `splitHunks`, `rowsOf`,
  `pairRows` lays a removed run beside the added run that follows it, a
  "\ No newline at end of file" note staying with its side,
  `partners`, `changedSpan` the words that differ between a removed line
  and its replacement, out to word boundaries and never between the
  halves of a surrogate pair, drawn as `.fv-mark`, `rowTokens` the rows
  coloured in the file's language (`lib/highlight.ts` `langOf(path)`),
  each side tokenized once as one text so a comment or a string spanning
  rows keeps its kind, the mark cutting the tokens through `splitTokens`
  so both hold; `Hunk` is memoised and
  the comment box holds its own text, so a keystroke or a roster poll
  redraws no cells, and the focus returns to the row when the box closes;
  **the lines around a hunk unfold** from the working-tree file — its
  `@@` row carries a ↑ for ten more lines above and "all N lines" for
  the whole gap to the previous hunk or the file's start, the last hunk's
  foot the same downward to the file's end; `context.ts` the pure part,
  tested: `gapAbove` / `gapBelow` (new-side lines, the old side at a
  fixed offset: added less removed above), `unfolded` the rows nearest
  the hunk, `surround` what a hunk shows beyond its own rows,
  `fileLines`, `whyNotUnfold`; the file's text comes through
  `/api/fs/file` once per diff at the first unfold (`Diff` holds it, keyed
  on the diff text, so a re-read diff starts folded against the file as
  it is), a file past the 512 KB cap or gone from the tree leaves the
  controls in place but disabled with the reason as their tip; unfolded
  rows are context rows like any other — walked by ↑ ↓, commentable,
  numbered on both sides — and an unfold redraws that hunk alone;
  `keys.ts` the keys — `useReviewKeys`, by key position so a Cyrillic
  layout works: j k walk the files, ↑ ↓ the lines of the open one, n p
  its hunks, c comments on the focused line, o opens the file there, s
  flips the two columns (pref `review.split`, on by default with a mouse,
  the toggle in the lens head) and keeps the line focused; the rows walk
  with or without an agent to comment to, and are collected only for a
  key that needs them; the legend in the head, hidden while the head
  itself is under 1100 px wide (a container query, so the sidebar and the
  files rail count) and on touch, the line under the branch wrapping
  rather than cut; the hook listens only while the lens is on screen
  (`active`) and never over a field, an open menu, a dialog or the file
  viewer; `firstChange.ts` the geometry behind a picked file's first
  change (`firstPair` the first removed row with the added row after it in
  its hunk, `scrollShowing` the least scroll, `EDGE` 8 px, tested) and
  `useFirstChange.ts` the detail's own scroll once its diff is drawn —
  again on a resize until the person touches the detail, never the page,
  never the focus, never on a short lens; `useNarrow.ts` measures the
  height as well: a short lens, under `SHORT_BELOW` (340 px), is forced
  narrow and scrolls as one, its height held while a field in it is typed
  in;
  `VerdictDialog.tsx`, `draft.ts` the comments and the messages they
  become): commits, files (fresh first), hunks with a comment box whose
  text goes to the pane's agent through `/api/submit` as
  "Review feedback on path:line". **The files in git's groups**, after
  better-changes (`groups.ts`, `layout.ts`, `tree.ts`, tested;
  `ChangeGroups.tsx`): Conflicts (its title red), Staged, Unstaged,
  Untracked, each a `.review-group` with its count and one bulk button —
  Stage all, Unstage all — the empty ones left out; `rowsOf` puts a file
  partly staged in both, each side its own `ChangeRow{key "group:path",
  stat, letter, from}` opening on its own diff (`side`), any other file on
  the lens's usual diff since the look; the files unchanged since the look
  fold at their group's foot (`.review-fold` per group); `review.tree`
  (pref, the `list-tree` toggle beside the columns') draws each group as a
  tree of folders, folders first, a folder holding one folder folded into
  one row ("src/app/"), each with how many files it holds, a closed
  folder's files left out of the keys' walk (`visibleKeys`). A row
  (`Diff.tsx`'s `FileRow` with its `RowLook`) keeps its fresh dot, tags
  and git's letter, and its counts and its buttons share one place
  (`.review-slot`): under the pointer or in the focus, always on a touch
  screen, `+` stage, `−` unstage, `↺` discard take it (`rowActions`: a
  conflict's only `+`, its resolution; a staged row's `−` and `↺`);
  discard asks first through `actions.ask` naming the file and what cannot
  come back (`discardAsk`: an unstaged row's edits back to the index, a
  staged row's every change back to HEAD, a new file and an untracked one
  deleted, said so); `useLensWrites.ts` runs one write at a time and puts
  git's words in the lens's error notice. Every write is held while the
  roster has an agent working or asking in a workspace inside the checkout
  or the folder (`busyAgent` in `scope.ts`), else the server's
  `Summary.busy`, the reason in each button's tip. **The commit box**
  (`CommitBox.tsx`, `commit.ts` tested) at the foot of the files, before
  the commits not on the remote — the draft bar keeps the lens's foot, so
  a phone reads both: the message (pref `review.commit:<machine>|<dir>`,
  growing to `MAX_ROWS` 8), the split button Commit | ▾ (`commitLabel`:
  Commit staged, else Commit all, which stages every unstaged and
  untracked file listed first, `commitAllPaths`; Amend, which loads the
  last message into an empty box through `GET /api/review/last-commit`,
  takes it back on Commit unless it was edited, and sends the HEAD it was
  chosen on; under a separator **Skip hooks (--no-verify)**, a checked row
  that sends `no_verify` with the next commit alone — off again once it
  lands, the toast ending "· hooks skipped"), `whyNotCommit` (the agent at work, conflicts, the amend's
  read, nothing to commit, no message) under it, else `commitHint` (what
  Commit all stages, what Amend rewrites, a pushed HEAD's force push, a
  subfolder's whole index — said for Commit all too, which also carries
  what is staged outside the folder — then, while Skip hooks is on, that
  the pre-commit and commit-msg hooks will not run); its own `useSecretCheck` stands before it as
  before Approve & commit — asked once the button would be on, renewed
  after every look (`ask(…, renew)`), its findings or unread text holding the button
  with Commit anyway… behind `commitAnywayAsk`'s confirm, `SecretsCheck`
  under the box, a finding opening its row; a failure keeps the message
  and shows git's words. The split wears `.primary` only while it can commit
  (`commitFilled`: commit mode, no `whyNotCommit` reason, not held by the secret check's findings — an agent at work
  holds it as a quiet `.btn` with its reason in the hint). `SinceCommits.tsx` heads the commits since the
  look: each row its short hash, subject and `.review-commit-meta` (the reviewed tag and the time), the meta
  wrapping under the subject as one when the subject would get under 12ch; `OutgoingCommits.tsx` is
  "Committed — not on origin/feature", each
  commit's subject, "author · 3h ago", short hash, a click opening its
  files (`ReadCommit`) and each file its diff in the commit; the head's
  sub line says "N to pull" (`pullWords`). **The selected file's notes** (`OpinionNote.tsx`,
  `Detail.tsx`): each second-opinion comment is one line — the severity chip, the address when listed apart, the
  text as a `<details>` (`.review-opinion-text`: ellipsized closed, wrapped whole open; a `high` comment starts
  open), Add to my review and Dismiss on that row, the reviewer's name read by a screen reader only — and each
  collision on the file is a `Notice.review-file-collision` above the diff: one line from `fileCollisionLine`
  (`risks.ts`, tested) and a *Who lands first* `.linkish` disclosure (`aria-expanded`) opening `orderWords` in
  `.review-file-collision-order` under it. **The scope** (`ReviewHead.tsx`
  `.review-scope`: Uncommitted | vs base, `scope.ts` tested): vs base is
  `BaseFiles.tsx` over `GET /api/review/base`, read only — no fresh dot,
  no button, no commit box — comments still going to the agent, the head
  saying "vs origin/main · 3 commits ahead · since 1a2b3c4" (`baseWords`)
  with a `Select` to pin a base (pref `review.base:<machine>|<dir>`,
  `baseChoices`). **A conflict** opens on `ConflictView.tsx` over
  `conflicts.ts` (tested, better-changes' rows): its blocks alone with
  `CONTEXT_LINES` 3 around each, two close blocks sharing them, every line
  at its number in the file, the markers on a raised band, yours (blue)
  and incoming (green) beside each other in two columns, the base dim;
  `conflictSentence` instead when there is nothing to draw ("Conflict:
  deleted on your side, changed on the incoming side.", "No conflict
  markers left. Stage the file to mark it resolved."). The writes are
  `internal/gitstage`'s; the rest is read.
  **The Review mode** (`features/review/ReviewQueue.tsx`, the fifth mode,
  `?mode=review`): every workspace with uncommitted work in one list —
  `queue.ts` (`reviewQueue`, tested) reads the roster's `session.dir` and
  `session.review`, the ones ready again first, then the ones with
  changes since the last look, the riskiest first within each (`scoreOf`)
  — each row with a `risk-chip` ("risk 45", amber medium, red high, the
  reasons in its tooltip: `features/review/risk.ts`, tested — `reasonWords`,
  `riskTip`, `riskChip`, `levelWords`, `pathsWords`) and the collision mark
  under its name — and
  the Changes lens of the picked one beside it, its pane the workspace's
  first agent pane (a shell when none runs there, comments then go to any
  agent), `onSeen` the roster's refresh; under 920 px the list and the
  lens take turns, a Queue button leads back. `actions.openReview(machine,
  dir)` (a task's run has a **Review** link beside Open) switches to the
  mode with store field `reviewAsked`, which the queue picks once the
  roster lists that folder and clears; a folder without changes is a toast.
  **Review comments**: in the lens a tap on a diff row opens a comment box
  under it; comments gather in a draft (`usePref("review.draft:<machine>|
  <dir>")`, this device, per folder), sit under their rows (`.review-note`,
  matched by new-line number, or old-line number for a removed row) and a
  bar at the foot sends them as one numbered message (`commentsMessage`:
  `file:line`, the row quoted, the text) to the pane's agent, or through
  `SendToAgent` to any agent. **Verdicts** end a review with a word to the
  agent: Approve and Reject (`VerdictDialog`) each take a note and send
  `verdictMessage` — the verdict, the note, the draft's comments, and
  what it means (approved: reviewed, carry on, a task can move on;
  rejected: work on it and say when it is ready for another look, ending
  that answer with the line `READY FOR REVIEW` (`READY_MARKER`); an
  approval's "Afterwards" choice (`VerdictAsk`: none, commit, pr) adds
  `COMMIT_ASK` — the button reads **Approve & commit** — or `PR_ASK` —
  **Approve & open PR**: commit, push the branch, open a pull request
  with `gh pr create` against the usual base unless the note names one,
  and name its link in the answer; the agent does it, a verdict writes
  nothing into the repository) —
  through `/api/submit` first, then `markReviewed(verdict)`, so an
  agent's refusal leaves the baseline alone; a rejection needs a comment
  or a note. "Mark reviewed" is the silent one: the baseline moves, the
  agent hears nothing. The subtitle says "approved" / "rejected" / "since
  you looked" from the baseline's verdict, "rejected · ready again" once
  the agent has said so. Nothing goes until one of those buttons.
  **An approval that asks for the commit or the pull request waits for
  the secret check** (below): picking either choice runs it
  (`useSecretCheck.ts`: a `useQuery` keyed by a round — a new one at
  every open and every change of the choice, read again each minute while
  the dialog stays, kept once it closes so the rows stay marked, dropped
  once the approval went; each answer — a scan or why there is none —
  carries its round, and `stateFor` reads "checking" until the round of
  the choice on screen answers, so no render shows the last round's
  findings as this one's); `SecretsCheck.tsx` under the choices says where
  it stands — looking, "No secrets in the 4 files the commit would
  carry" (and in the commits not pushed yet, for a pull request), the
  findings, or that it could not run with Check again — each finding
  `file:line`, its rule in words and the masked excerpt, a click closing
  the dialog onto its row (`keys.reveal`: the file opened, folded files
  unfolded, the row in the middle and focused); what it did not read is
  said under them, with the files' names when that leaves it incomplete.
  With findings, a failed check or an incomplete one the primary button is
  disabled and **Send anyway…** (`btn danger`) asks first through the
  page's confirm, naming how many findings, that nothing is known or
  that not all was read (`sendAnywayAsk`); while it looks the button reads "Checking for
  secrets…", the server's 45 s bound ending that; Approve alone, Reject
  and Mark reviewed never wait. The finding's rows wear `.fv-line.secret`
  (amber, `onSecretRow`: the new side's line, never a removed one) and the
  file's row a count (`.review-tag-secret`). **The lens head**
  (`ReviewHead.tsx`, the draft bar now `DraftBar.tsx`) carries a notice
  per settings file worth a look (`settingsNotes`): a secret in either
  file (warn: where, and take it out and revoke it), a tracked
  `settings.local.json` (git rm --cached and .gitignore), one git does not
  ignore; Dismiss sets them aside until they say something else.
  `secrets.ts` is the pure part, tested: `checkState`,
  `heldBack`, `stateWords`, `sendAnywayAsk`, `ruleWords`, `whereWords`,
  `jumpable`, `skippedWords`, `onSecretRow`, `secretsByFile`,
  `settingsNotes`. The e2e display suite fakes `/api/review/secrets`
  (`fakeSecrets`) and checks the held dialog and the marked row; its
  repository commits a `settings.local.json` carrying a made-up token, so
  the head's warning is the real audit's.
  **Ready again** (`ready.go`, tested): the baseline of a rejected folder
  notes `ready` when the agent's finish answer says the work is ready —
  `ReadyWords`: the `Marker` line `READY FOR REVIEW` on a line of its own
  or ending the answer, or a few plain phrases case-folded ("ready for
  another look", "готово к ревью"), never in a fence and never beside a
  "not" or a promise for later — `Store.OnAnswer(machine, dir, text,
  now)`, true once per rejection, heard through `said.Tracker.OnAnswer`
  (wired in `internal/app`: the pane's workspace folder from the
  watcher's snapshot, `Snapshot.Workspace`) and answered with one push,
  `ReadyNotice` (`Kind: "review"`, "<workspace> is ready for another
  look", the answer's first line, the pane to open) through
  `push.Notify`, so the feed has it too; the next look (`MarkSeen`, any
  verdict) clears it. The roster's `session.review` carries `ready` (and
  lists the workspace even with nothing uncommitted, since the agent may
  have committed its fixes); the queue sorts such a workspace first with
  a green "ready again" badge and "says it is ready again" under its name.
  **The secret check** (`secrets.go`, tested on `shell.Fake` and on real
  checkouts, which it leaves byte for byte as they were, the index too):
  no secret leaves the machine through an Approve & commit or an Approve
  & open PR. `ScanWork(host, dir, push)` is one script on the folder's
  machine; a push names the commit the probe saw and the remote it goes to
  (`ScanWorkAt(host, dir, head, remote)`: the commits are read from that
  commit, and only what that remote already holds is left out, never what
  another remote holds; a pinned commit that cannot be read fails the
  check) (`secretscript.go`: `secretScript`, through `capScript`'s awk; every
  patch in one form whatever git's settings say, `script.PatchForm`, which
  the Git lens's patches and the collisions share, and a line no
  diff holds fails the check):
  `git diff -U0 --no-ext-diff --no-textconv --no-renames --relative`
  against HEAD (the empty tree before the first commit), staged or not,
  then the untracked files git does not ignore (`untrackedScript`) —
  exactly what the lens lists — **all in one `git grep --untracked -n -z
  -e ''`**, never a process per file (two thousand took twenty seconds on
  a Mac, past the bound on a Pi): the names from `ls-files -z`, NUL-
  separated through `find` and `xargs -0 -r` (a blank, a quote, a tab or
  a leading dash in a name is no trouble, `--literal-pathspecs`; only a
  line break is lost), links and folders passed over (`find -type f`),
  files over `scanPerFile` 1 MB named and left out (`\036large`), past
  `scanUntracked` 2000 counted (`\036many N`), git grep's "Binary file x
  matches" turned into `\036binary`, its lines into `\036file <path>`
  and added lines — then, after `\036staged`, the index's own diff against
  HEAD (`--cached`: what `git commit` carries, though a staged file may
  have changed or gone since; a line the work already showed is said
  once, the rest with `commit: "staged"`, "staged · .env:2" on the page,
  never a row to jump to; from a folder inside the repository what is
  staged outside it too, named from the top — `':(top)'
  ':(top,literal,exclude)<prefix>'` — since a commit from the folder
  carries the whole index, once committed unread, the fourth audit) — and, for a pull request (`push`), the whole patches of
  the commits on no remote-tracking branch (`git log -p --no-merges -n 200
  HEAD --not --remotes`, each after `\036commit <sha>`, outside the folder
  too, paths the repository's: a push sends whole commits; the ones past
  200 of each kind, plain and merge, counted, `\036older N`; the merges by `--cc`, `mergeLines` keeping as
  added only the lines no parent had — a conflict's resolution among them,
  nothing for a merge that only merged, a file some parent holds as binary
  named unread — with no merge run again, no driver, and no partial clone's
  fetch (`GIT_NO_LAZY_FETCH`; a partial clone on a git before 2.45, which
  would fetch regardless, leaves its merges unread), so no object written):
  what the push would send. An attribute (`*.env -diff`) cannot hide a text
  file from it: git is told to judge files by their bytes (`--attr-source` on
  the empty tree, git 2.41, and no `core.attributesFile`). Where that cannot
  reach, the repository's `info/attributes` and on an older git any
  `.gitattributes` marking a file binary (a comment aside, a diff driver the
  configuration calls binary included), every file git calls binary counts
  as unread (`\036attrs`, skip `marked`). The work is read with the
  repository's attributes, which decode a `working-tree-encoding` file, and
  what they leave binary once more without them, names kept whole (`-z`); a
  file an attribute converts there (`working-tree-encoding`, `filter`, said
  as `\036converts <hex of the path>`, any value but `unspecified`, the
  values kept on the machine; a filter named so marks every binary file) stays `marked` whatever its bytes say. The new
  side of a file git calls binary is read when it is text (`\036text <path>` … `\036endtext`, `binaryText` and
  `stagedText`): from the working tree for the work, from the index blob for the staged part, so a file turned from
  UTF-16 (a NUL) into UTF-8 no longer hides its secret behind "Binary files … differ"; one still binary is left as it
  was. The machine's own
  attributes file is never read (`GIT_ATTR_NOSYSTEM`). The awk drops a diff's removed lines, cuts each
  file at 1 MB (`\036partly`) and the stream at `scanTotal` 8 MB, the commits' own 8 MB after the work's
  (`\036budget <path>` / `\036unread <path>` for the rest), so a remote
  sends megabytes at most; `readScan` feeds the added lines, with their
  numbers in the new file, to `secrets.Collector` (a path git ends with a
  tab for its blank read without it, `pathOf`; a binary pair's new side by
  halves, `binaryPath`); a binary file (an untracked one over 1 MB told by a NUL in its first
  8000 bytes) is skipped (`binary`), or is a
  finding of its own when its name says keystore (`key-file`, line 0).
  **A check that did not finish is no clean one**: the stream ends with
  `\036end`, and `\036failed folder|repository|work|commits` says git
  could not read it — either is an error (a 502, the dialog's failed state
  and Send anyway), never "nothing found" (a folder outside git, a git
  that failed and a cut-off script once all read as clean); 45 s at most
  (`scanTimeout`, said as "it took longer than 45s", never ssh's quoting
  of the script). **A check that left text unread is no clean one either**: any skip
  but `binary` sets `incomplete` (`marked`, a file git calls binary where an
  attribute the check cannot set aside may hide text, does too), and a commit, a pull request's approval
  and a push (`check-incomplete`) wait for a confirm that says so, the
  skips listed. `SecretScan{findings, more, skipped [{path, why,
  count}], incomplete, files, commits, push, at}`. Route: `GET
  /api/review/secrets?machine&dir&push=1` (`internal/server/review.go`;
  a 502 carries the reason alone), the person's only — in neither
  `viewerRoutes` nor `readRoutes`, so a viewer link and an agent key get a
  403 (tested). **The settings audit** (`settings.go`, tested): the
  summary's last section (`settingsScript`) reads `.claude/settings.local.json`
  and `.claude/settings.json` in the folder and, when the folder is
  inside the repository, at its root (an absolute path then): whether git
  tracks it (`ls-files --error-unmatch`), whether it ignores it
  (`check-ignore`, the person's excludes file too — Claude Code puts
  `**/.claude/settings.local.json` in it), and its first 64 KB through
  `secrets.Scan`: `Summary.Settings [{path, local, tracked, ignored,
  findings}]`. Nothing is written into the repository or `.claude`.
