# internal/opinion

- `internal/opinion/` — **the second opinion** (tested): another agent asked
  to review what the Changes lens shows of a folder, without touching it.
  The lens head's **Second opinion** button opens `OpinionDialog.tsx` —
  the reviewer another vendor than the pane's agent by default
  (`reviewerFor` in `features/review/opinion.ts`: Codex for Claude Code,
  Claude Code for the rest), its model as the start dialogs offer it,
  "Close its tab once it has answered" (pref `opinion.close`, on), and
  "Don't wait for permissions: deny and carry on" (pref `opinion.deny`,
  on; disabled with the reason for a reviewer other than Claude Code: a
  review only reads, so whatever would wait on a prompt is a step past
  its rules, and the reviewer goes on to its answer instead of standing
  in its tab — `sessions.Start.DenyPrompts`, `deny_prompts` true when
  unsaid; an arena's lanes are not started so, since the person compares
  them as they go and a lane in Claude Code's default mode would have
  every edit denied) — and
  `POST /api/opinion {machine, pane, dir, agent, model?, args?, close, deny_prompts?}`
  (`internal/server/opinion.go`): the reviewer Claude Code, Codex or
  Gemini CLI, whose answers remuda reads (400 for another), the folder must be the pane's
  workspace's (`reviewedWorkspace`, else the first workspace standing on
  it), must be a checkout with something to review (409 otherwise), and
  must have no opinion still running whose reviewer's pane stands (409:
  wait, or close its tab; the lens's button is disabled meanwhile), its
  HEAD and blobs read (`review.Snapshot`, which MarkSeen now uses too),
  a tab "<Agent> review" made in that workspace, the opinion kept as
  `running` *before* the agent starts (`Store.Begin`, in place of the
  folder's last), the agent started (`sessions.StartAgentWith`; a refusal
  is `Fail` with the reason, by the reviewer's pane) and handed
  `opinion.Prompt(scopeOf(summary))` in the background (`firstPrompt`,
  which now answers its error: a request that never reached the reviewer
  is `Fail` too, never a review running for good): the scope — the uncommitted work
  against HEAD, the commits since the last look by `git log -p
  <base>..HEAD`, the files with their counts (40 named) — the hands-off
  rules (read only: no edit, stage, commit, formatter, stash or install)
  and the one answer form: `FINDINGS`, then `path:LINE: [high|medium|low]
  text` a line, `NONE` for nothing, then `SUMMARY`, the prompt ending
  with `(second opinion request <Ref>)`, a random id the opinion keeps.
  The answer is read by the service itself, never through the said
  tracker (whose reading of a pane without a session could be another
  conversation of the folder's, and whose answers a reviewer's pane
  never feeds to the review's ready mark: `Store.Reviewer`): when the
  reviewer's pane comes to rest (`Service.OnStatus`), and on every
  snapshot for a finish no status move told of — remuda down at the time
  (`Service.Observe`: a running reviewer at rest read at most every 20 s,
  one whose pane the machine no longer has `gone`, a snapshot from before
  the tab ignored) — a few tries 3 s apart, one read in flight per pane,
  through `Read` (app.go): the pane's conversation the way the chat
  opens it, accepted only when its first prompt is this very request
  (`Answered` / `IsRequest`: `PromptStart` and the ref), else the
  conversation *found* by the request (`opinion.Request`, find.go,
  tested on real files: `FindScriptIn` greps the agent's session files —
  Claude Code's in the folder's project, Codex's and Gemini CLI's of the
  last two days — for the ref line on the reviewer's machine, then the
  file is followed through `Reader.Live` to where a compaction moved the
  conversation): so a Codex pane the core names no session for, any reviewer
  on a remote machine (every one, for a cockpit on a server), and a
  compacted review are all read, and an earlier review in the folder, or
  the person's own agent there, is never taken for it. `Parse` (answer.go) reads the findings under
  FINDINGS — or anywhere when there are no sections — past bullets,
  numbers, bold, backticks, Markdown links (`[src/a.go:12](…)`, as Codex
  names a file) and code fences, an indented line carrying on the finding
  above it (a dunder, a `__tests__`, `[slug]` or `(group)` folder and a
  file called summary.go kept as the path they are), a path starting with the
  folder made relative, `path:12-14` and `path:12:5` taken at 12, under
  FINDINGS `path: text` or `path:0:` a finding on the file as a whole
  (line 0: listed under its file, addressed "(the whole file)" in the
  draft's message), the
  severity in brackets, parentheses, bold or as `word:` mapped onto
  high / medium / low (critical, major, blocker → high; minor, nit, info
  → low), a URL, an address (`127.0.0.1:8080`) or a time of day never a
  finding, the same finding once,
  at most `MaxFindings` 100 of `MaxText` 1000 runes; a readable answer
  (findings, or an explicit none) is `done` with its comments numbered,
  any other `unreadable` with a note and its tab kept — and still heard:
  a reviewer that asked something in plain words and then answered in the
  form is read again; a Claude Code reviewer whose turn stopped on calls
  it was denied without asking, no answer written (`Reply.Stopped`:
  `PromptAndReply` reads the last turn ending on a `transcript.IsDenied`
  call; Claude Code ends a turn after a run of refusals with nothing done
  between them, a reviewer trying the tests three ways, say), is
  `stopped` (`Store.Stop`) with its tab kept and still heard, the block
  saying so, rather than reviewing for good; the reviewer's tab
  closes once the answer is read when the opinion asked for it
  (`Service.Close`, app.go over the machine's core `TabClose`, only while
  that tab still holds the reviewer's pane); a
  reviewer pane gone first (`events.PaneStatus` to `Gone`) is `gone`; a
  removed machine's opinions are dropped. `GET` marks, for a done
  opinion with open comments, the files changed since the request
  (`moved`: `opinion.Moved` against a fresh `review.Snapshot`), whose
  comments the block lists apart — "the lines it named may have moved" —
  instead of under rows they may no longer mean (`placeComments`). `opinions.json` in the state
  dir (0600, a damaged file an empty store, said once). Routes: `GET
  /api/opinion?machine&dir` (null for none), `POST /api/opinion/dismiss
  {machine, dir, ids}` (none for all), `DELETE /api/opinion`. The page:
  `useOpinion.ts` reads it every 3 s while `running`, 30 s otherwise;
  the line under the branch adds `subWords` ("second opinion: 4
  comments", "second opinion on its way");
  `OpinionBlock.tsx` at the top of the lens — "Second opinion · Codex",
  `headWords` ("4 comments", "Codex is reviewing…", "Codex is asking you
  something in its tab" while its pane waits on the person — `asksPerson`
  off the roster, a folder Codex was never trusted in asks first — "Claude
  Code stopped on calls it was denied without asking; they are listed in
  its tab", why there are none), the summary, Open its tab, Add all / Dismiss all, the
  comments on files the lens does not list (`unlisted`); each comment as
  an `OpinionNote.tsx` — blue, dashed, its severity on the left edge in
  red or amber — under the diff row whose new line it names (`onRow`,
  never a removed line, in `Hunk`), the ones no row carries even
  unfolded listed under their file's diff (`offRows`), the file's row
  counting them (`.review-tag-opinion`); "Add to my review" puts it in the
  person's draft (`adoptedText`: "[high] … — second opinion of Codex", in
  English like every message the draft sends) under its row and dismisses
  it; a comment added from the block carries no row's text, so the
  draft matches it by its line alone (`draftOnRow` in `draft.ts`, which
  Hunk and Diff now use for every draft comment, and its message quotes no
  row). The e2e display suite fakes `/api/opinion` in the browser
  (`fakeOpinion`) and checks the comments' places, the adoption and the
  dialog.
