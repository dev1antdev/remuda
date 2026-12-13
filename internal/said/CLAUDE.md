# internal/said

- `internal/said/` — the first line of every finished agent's last answer,
  for the roster (`pane.said`) and so for the sidebar row. `Tracker` hears `events.PaneStatus` (a finish — done or idle —
  queues a read, a start of work clears the line, a closed pane is
  forgotten; those two move the pane's generation, `gen`, and a read
  begun before the move writes no line: an agent at work again keeps
  only the request it named, a closed pane nothing, `OnAnswer` still
  hears the answer) and `Observe` seeds from every snapshot the agent panes
  already finished when first seen, once; the reads go through
  `chat.Service` (`SessionVersion`, then `LastAnswer`) in one goroutine
  per machine, off the request path — a remote read is a script over
  ssh — and a file whose version is the one read last is not parsed
  again; `Tracker.OnAnswer`, set by the app, hears the whole text of
  every new answer read after a finish (never a seed from a snapshot):
  the review's ready mark rides on it. `FirstLine` strips the Markdown marks (headings, list and quote
  marks, emphasis, code, links, tags; fences and rules skipped, a table
  row read as its cells joined by " · ", its delimiter row skipped) and cuts
  at a word by `Max` 120 characters; `features/chat/said.ts` is the same
  cut on the page, both tested. The same read notes **the pull request
  the agent named** (`transcript.PullRequest`, tested: the last GitHub
  `/pull/N` or GitLab `/merge_requests/N` in the assistant's own text;
  `pane.pr {url, label}` on the roster, kept while the agent works
  again, gone with the pane): the sidebar card's badge, its tooltip,
  and "Open PR #15" in the
  workspace's ⋯ menu; a link first seen or changed goes on the bus as
  `events.PullRequestNamed`.
