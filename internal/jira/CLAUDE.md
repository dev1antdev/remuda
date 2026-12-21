# internal/jira

- `internal/jira/` — **the Jira issues the agents' work names** (tested on
  `httptest` with recorded Cloud and server answers): the person's site,
  account and token in `jira.json` in the state dir (0600; `Store`,
  `View` masks the token as `has_token`, `Replace` keeps the stored token
  when none comes — only for the same scheme and host, so it never goes to
  another site or over plain http (`sameOrigin`) — a Cloud site — `*.atlassian.net` — needs https and the
  account's e-mail; a damaged file reads as none). `Client`: REST v3 on
  Cloud, v2 on a server; Basic with the account and the token, else
  Bearer (a personal access token); `Timeout` 10 s, an answer capped at
  4 MB, an error naming the host alone — never the token or the address
  (`ErrNotFound`, `ErrRefused`), no redirect followed off the site's
  scheme, host and port but an upgrade to https (`stayOnSite`: Go's own
  rule keeps the header for any port and scheme of the host); `Myself`, `Projects` (Cloud's search a
  page at a time), `Issue` (summary, status and its category, assignee),
  `Full` (with type, reporter, labels and the description made Markdown:
  `ADFMarkdown` for Cloud's document format, `WikiMarkdown` for a
  server's wiki markup). Keys (`keys.go`): `[A-Z][A-Z0-9_]+-N` in
  capitals in the conversation's last forty texts (`chat.Service.Texts`,
  prompts and answers, read by `said.Tracker` beside the link —
  `Inputs.Keys`, kept while the agent works on, only once a site is set)
  and in any case in the workspace's branch (`BranchKeys`); `Merge` the
  branch's first, then the agents', at most `MaxKeys` 3; `KeyOf` a typed
  key or an issue's address. `Service`: `Issues(keys)` answers from the
  cache alone — keys of projects the site does not know left out — and
  notes them wanted; `Touch` (from the roster handler, like the pull
  requests': only while a page reads) starts one background sweep at a
  time: the projects when `ProjectsEvery` (1 h) old, then every wanted key
  read `Every` (3 min) ago or never, at most `MaxReads` 30, a key no
  roster named for `WantedFor` (10 min) dropped with what was read of it;
  a failing site holds the
  sweeps off for `Every` and is logged once an hour; `OnChange` (the live
  hub's `RosterChanged`) when anything moved; `Replace` / `Clear` forget
  everything read. **The mode** reads the site too, only when the person
  looks: `Compose(jql, q)` (`query.go`, tested) is the JQL one look sends —
  `DefaultJQL` (the person's open issues, the latest first), their own JQL
  as it came, a key searched for as `key = "KEY"`, text searched for as
  `text ~ "…"` with `\` and `"` escaped, appended to the filter and before
  the sort clause; `splitOrder` cuts that clause off at the top level, in
  either quote style, so `ORDER BY "Story Points"` survives the search.
  `Search(ctx, jql, q)` asks Cloud's `/search/jql` (a token at a time,
  `SearchMax` 50) or a server's `/search` and answers `Found{jql, issues,
  more}`; a 400 carries the site's own words (`ErrQuery`), no site set is
  `ErrNotConfigured`. The roster carries `session.jira` (`server.issuesOf`,
  the chips) and `jira` (the site: the page shows the mode and its rail
  place only then). Routes (`internal/server/jira.go`, not an agent key's
  nor a viewer's): `GET / PUT / DELETE /api/jira`, `POST /api/jira/test`
  (who the account is and how many projects it sees), `GET
  /api/jira/search?jql=&q=` and `GET /api/jira/issue?key=` (one issue
  whole, its description as Markdown). The page: `features/roster/IssueChip.tsx`
  on the sidebar card's second line — in place of the branch when the
  branch is named after the issue (`branchNamesIssue`), else after it;
  the key never cut, the status before it,
  `features/jira/jira.ts` (tested: `issueTone`, `issueWords`,
  `issueTitle`, `branchNamesIssue`, `keyOf`, `folderProjects` — the
  projects of the issues in a folder's workspaces' `session.jira` whose
  key the workspace's branch names, each once, sorted), `features/jira/JiraSection.tsx`
  in Settings (site, account, token, Save that tests, Test, Remove), and
  the mode: `JiraMode.tsx` (the JQL kept as `jira.jql` and its draft, the
  list read with `listedJql(stored, jiraScope)` — the page store's
  `jiraScope` while a folder's projects are listed — the search and its
  debounce, the list's states over `useQuery(…, { keep: true })`, the
  detail, Refresh; applying an edited filter writes the pref and clears
  the scope, Reset clears the scope only and returns to the person's own
  JQL, else clears the pref to the default), `JiraHead.tsx` (the search
  first — key, link or words — then the Filter button naming the listed
  scope in words, "My open issues" or "Custom JQL" with `.jira-filter-dot`
  for a custom one, and the JQL field behind it: Enter or blur applies,
  Shift+Enter breaks the line, Esc undoes, Reset (back to the person's own
  JQL from a folder's scope, else to the default list) shows for a scope
  or a custom JQL), `JiraList.tsx`
  (two-line rows — key chip and summary, then status, assignee or
  "unassigned", type — and `JiraSkeleton` on the first read),
  `filter.ts` (tested: `DEFAULT_JQL`, `JQL_PREF`, `JiraScope`,
  `projectJql`, `listedJql`, `projectsOfJql`, `isCustom`, `scopeName` —
  "My open issues", "Custom JQL", or "Project REM" / "Projects OPS, REM"
  for a JQL exactly as `projectJql` writes it —, `emptyWords` (`scoped`
  for a folder's projects: Reset goes back to the person's own filter),
  `startReason`, `listState`),
  `JiraDetail.tsx` (the
  description through `ui/Markdown`, Open in Jira and Close in its head,
  the sticky foot: Start in, the reason Start agent cannot run as visible
  text, Start agent, and a "Send to an agent…" menu for work or for
  grooming), `prompt.ts` (tested: `jiraPrompt` ending with `JIRA_GUARD`
  from `lib/guard.ts`, `jiraBranch` as `key-slug`, the key the branch is
  named after), `place.ts` (tested: `startPlaces` the very repositories
  the New worktree dialog accepts, `rememberedPlace` under `jira.start`
  per site and project — nothing preselected when the saved one is gone),
  `api.ts`. The mode is mounted as `<Jira key={site}>`, so a site changed
  in Settings drops every read and the open issue with it. A repository
  folder's ⋯ **Issues…** (and the same row under a workspace card's ⋯
  folder rows, `issuesRow` in `features/roster/WorkspaceMenu.tsx`, with
  the roster's `jiraSite` passed down from `Sidebar`) sets the page store's
  `jiraScope` — `{ projects: folderProjects(...) }` — never the `jira.jql`
  pref, closes the drawer and opens the mode; the scope lives until Reset,
  an applied filter edit or a reload and is never saved; with no project
  found it clears the scope, so the person's own filter is listed as it
  is, and with no site set it opens Settings › Jira instead.
