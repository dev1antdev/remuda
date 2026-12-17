# internal/ghpr

- `internal/ghpr/` + `features/pr/` — **the pull request panel**, after
  munza's branch-pr mod for Herdr Desktop (tested on `shell.Fake` with
  answers written from GitHub's documented shapes, `testdata/`): a
  checkout's pull requests and its repository's, one in full, and what
  the person writes on GitHub at a press — all through gh on the
  checkout's machine as the person, as `internal/prstatus` reads.
  `gh.go`: `ghScript` runs gh with its arguments quoted; what a write
  hands gh on its stdin — a comment's, a reply's JSON, any mutation's or
  REST body's (`runText`) — is put on the machine as a file first
  (`putInput`: `mktemp`, `PutFile`, removed by the script's trap), never
  inside the script, whose commands' arguments are command lines there (any user's `ps`;
  Linux refuses an argument past 128 KB, which a 64 KB comment of markup
  passes once JSON spells `<` as `<`), a read's query through a
  here-document (one line: json.Marshal never writes the
  delimiter on a line of its own), stdout, stderr and the exit status
  printed apart (`parseAnswer` reads them from the end) and, for a long
  answer, stdout cut on the machine through a file (`lastBytes` /
  `firstBytes`); `command -v gh` missing is a `Problem{kind: missing}`,
  "gh auth login" / "not logged in" in stderr `signed-out` — the panel
  shows either in place of everything, with the command to run there;
  any other refusal is `Failed`, gh's own words; `gql` is `gh api
  graphql --input -`, an answer carrying `errors` an error; `rest` is `gh
  api <path> --method`; `ParseRepo` keeps owner/name to `[A-Za-z0-9_.-]`
  (it reaches GraphQL literals), `FromURL` reads a pull request's
  address. `checkout.go`: `ReadCheckout` — one script, `git
  --no-optional-locks -c core.fsmonitor=false`, the branch, its tracking
  remote, every remote's address (`RepoOfRemote`: github.com's in https,
  scp-like or ssh form, an ssh alias such as `github-work` counted) —
  and the repository the Repo list reads: upstream, else the tracking
  remote, else origin, else the first GitHub one. `lists.go`:
  `BranchPRs` is one GraphQL query over every GitHub remote (aliased
  `r0`, `r1`…), `pullRequests(headRefName:)`, kept only when the head
  lives in one of the checkout's own remotes (a fork's branch of the same
  name is someone else's), open first, then by update; `SearchPRs` is
  GitHub's search, `repo:R is:pr <state> sort:updated-desc <text>` — the
  person's `author:` / `label:` passed through — Created as
  `author:@me`, Involved as three searches in one query (`involves:@me`,
  `review-requested:@me`, `reviewed-by:@me`, each its own cursor, the
  same card once, no total), `PageSize` 25 a page, a number (`#482`) that
  pull request whatever the filters; a `Card` carries the head commit's
  rollup. `detail.go`: `ReadDetail` is one query — the repository's
  merge methods and auto-merge, the pull request's fields, its
  conversation a hundred at a time per list (at most `MaxPages` 5 rounds,
  `cut` beyond; a review still PENDING left out), its threads with
  `viewerCanResolve` / `viewerCanReply`, the head commit's checks (a
  check run's `databaseId` is its Actions job, its workflow run off the
  check suite) — then the reviewers in a query of their own
  (`reviewRequests`, `latestOpinionatedReviews`; a team needs more access
  than the pull request, so its failure is `reviewers_error`, never the
  whole view): one row per reviewer, a request waiting over an opinion.
  `checks.go`: `ReadJob` (`repos/R/actions/jobs/{id}`, its steps),
  `ReadLog` (`gh run view --job <id> -R <repo> --log-failed`, the last
  `LogRead` 60 KB on the machine, `CleanLog` keeping the last `LogShown`
  8 KB from a line's start, gh's job / step / timestamp and the escapes
  stripped). `files.go`: `ReadFiles` (`gh api --paginate`, pages of
  arrays one after the other, the first `MaxFilesRead` 8 MB, decoded
  element by element so a cut list keeps the files read whole, patches
  past `MaxPatches` 2 MB in all left out as `no_patch`). `writes.go`:
  `PostComment` (`repos/R/issues/N/comments`), `Reply`
  (`addPullRequestReviewThreadReply`), `Resolve` (resolve /
  `unresolveReviewThread`), `AskAgain` (`requested_reviewers`, a team by
  org/slug as `team_reviewers`) — a text at most `MaxBody` 64 KB, a
  node id checked — and `ChangeState`: merge / squash / rebase as `gh pr
  merge N --repo R --<method> --match-head-commit <the head the person
  saw>` (a squash's `--subject` / `--body`), GitHub's "Head branch was
  modified" turned into `ErrNewerHead` (a 409: nothing merged, read it,
  try again); merge when ready as the `enablePullRequestAutoMerge`
  mutation with `expectedHeadOid`, never `gh pr merge --auto`, which
  merges at once when nothing is required; `--disable-auto`, `gh pr
  close` / `reopen`. No `--admin`, no `--delete-branch`; gh runs from the
  home folder with `--repo`, so it touches no checkout. Routes
  (`internal/server/ghpr.go`, every one the person's — neither in
  `viewerRoutes` nor an agent key's `readRoutes`, so both get a 403,
  tested in `internal/auth/prpanel_test.go`): `GET /api/pr/branch?machine
  &dir`, `/api/pr/search?machine&repo&q&scope&state[&more=1&cursors]`,
  `/api/pr/detail?machine&repo&number`, `/api/pr/job`, `/api/pr/log`
  (`&job`), `/api/pr/files` — a Problem answered 200 `{problem}` —
  and `POST /api/pr/comment`, `/reply`, `/resolve`, `/ask-again`,
  `/state` (gh's refusal a 502 with its words). The page: panel `pr`
  (`?panel=pr` for the pane on screen; store field `prAt {machineId,
  dir, paneId?, url?}`, `actions.openPRPanel`), opened from a PR chip's
  menu, the workspace's ⋯ "Pull requests…", the palette's
  `pull-requests` row and a GitHub pull request's link in an agent's
  answer (`FollowPRLinks.tsx` over `ui/Markdown`'s `FollowLinks`
  context, set in `PaneArea`: a plain click opens the panel, ⌘/Ctrl the
  browser; never for a viewer). `PRPanel.tsx`: Branch [n] | Repo [n] (a
  count still being read says "…"; pref `pr.view`), the branch's one
  pull request opened at once with no back button, Read GitHub again,
  the foot naming the branch and "Updated 2 min ago"; the branch read
  every minute while open, and at once when the roster says the workspace's branch moved
  (`branchOf` in `model.ts`, read off its pane, else its folder), the Repo list while it shows (and once for its
  count), 450 ms after the typing settles; `GhProblem.tsx`;
  `PRLists.tsx` (`PRRow`: state icon, title, checks' icon, "author · age
  · where", `#n`; the loading shape rows of grey; "+ N more" pages on);
  `PRDetail.tsx` (state icon, title, `#n`, Open on GitHub; "author · head
  → base" and Actions ▾, a merged one a Merged badge in its place; the
  stats strip, each figure a link to its tab, Unresolved opening the
  Comments on the unresolved alone; Overview | Comments [n] | Checks
  (the worst's icon) | Files [n]), `ConfirmCard.tsx` (the question, in
  red "Still in the way: …", a squash's message, the head on screen when
  the card opened sent with the merge — a newer one the panel's minute
  read or Read GitHub again brings while it is open is said in amber and
  holds the button back, `headMoved`), `Overview.tsx` (`Group`, folded per device in pref
  `pr.closed`: the agents on it — `agentsOn`: its head branch checked out
  in a checkout of the panel's repository on its machine (a workspace of
  the same `folder`: another repository's on a branch named the same,
  main say, is not on it), or the pull request named
  anywhere — a click opening one; the reviewers with Ask again; the
  description), `Comments.tsx` (the author filter, Unresolved, "Mark N
  read" — pref `pr.seen`, a fingerprint per comment, `MAX_SEEN` 2000 —
  "Send N to agent", each entry folding, a resolved thread shut at
  first, its hunk's end as diff rows through `Patch.tsx` — the file
  viewer's `diffLines` coloured in the file's language — each comment's
  author, New, age, link copy and Markdown; Reply (a thread's reply, or
  a comment addressed to the author), Resolve / Unresolve, Send to agent
  through `agents/SendToAgent` with the composed text to edit; the new
  comment's draft kept per pull request in pref `pr.draft:<repo>#<n>`),
  `Checks.tsx` (by workflow run, a failed one open; a check unfolds to
  its job's steps, a failed job to its log; Fix with agent a `Menu` of
  the agents, those on the pull request first, sending `POST
  /api/pr/failure {machine, pane, url, check}`), `Files.tsx` (the tree,
  a click the file's patch, none from GitHub a link to its page). Pure
  and tested: `model.ts` (`prLook`, `kindOf` — a cancelled check fails,
  as the chips count it — `checkCounts`, `cardChecks`, `checkGroups`,
  `blockers`, `stats`, `actions` — merge when ready only for BLOCKED or
  BEHIND with auto-merge allowed — `actionLabel` / `actionQuestion` /
  `actionDone`, `squashMessage`, `splitMessage`, `searchText`),
  `conversation.ts` (`entries`, `authorsOf`, `fingerprint`, `unseen`,
  `markSeen`, `hunkEnd`), `messages.ts` (`GUARD` — the test reads
  `internal/prstatus/guard.go` — `unresolvedMessage`, `commentMessage`
  under `COMMENT_PROMPT`, in English), `links.ts` (`prFromURL`,
  `isPullURL`, `filesURL`), `tree.ts` (`fileTree`, `fileTotals`,
  `agentsOn`). The e2e display suite fakes `/api/pr/…` in the browser
  (`e2e/fake-pr.mjs`, `prScreens`) and opens both lists, a pull request
  on each tab and the merge's confirm with its blockers, cancelled. Not
  covered: GitLab merge requests (their failed jobs and child pipelines
  are the separate dialog `features/pr/Pipeline.tsx`, `internal/prstatus`'s
  `pipeline.go`), GitHub Enterprise hosts.
