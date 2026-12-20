# internal/radar

- `internal/radar/` — the sidebar's reading of every agent, after
  hhdebb/herdr-radar's design and written here (`radar_test.go` covers the
  rules). The watcher feeds every snapshot into the `Tracker`; the roster
  carries `pane.radar = {state, last_active}` for agent panes. Rules: a
  blink through idle within 2.5s of working is still working; **done is held
  until seen** (the core focused the pane, or a client opened its terminal /
  chat, or `POST /api/seen` — a tail, `GET /api/chat?last=N` (Code's
  follow), is not a look; a look through remuda — `Seen`, never
  the core's focus — is `Looked` until the agent works again and tells
  `OnSeen` as the tick comes down, for `internal/push` to take the finish's
  notification back and push none; a finish whose tick the core's own focus
  brought down is still the first such look's to tell, since a headless
  the core keeps one pane focused for good, and a chat read with `look=0`,
  from a page whose own document is hidden, is none) — and a seen finish stays seen until the agent works again, because the core itself keeps reporting `done` for hours, until the pane is focused in the core; **a question is held until the agent works
  again** (unless it never had worked — then the dialog simply closed);
  `last_active` is the last moment the core said working, recovered for panes
  older than remuda from the session file's mtime (`chat.Service.LastWriteOf`:
  the reader's `ResolveSession` + `Version`, off the poller), persisted in `<state>/activity.json`
  together with whether the tick is still up (`held`), so a restart keeps
  the ticks as they stood and raises none for finishes the core is still
  reporting from before; a pane first seen already finished (there before
  remuda ran) counts as looked at.
  The idle tiers (fresh ≤15 min, stale ≥120 min, dimmed) are the UI's, from
  `last_active` and the clock. `web/src/features/roster/radar.ts` is the pure model (vendor
  hues, tiers, marks, row labels, ordering: families by their liveliest
  agent, parent before worktrees, tabs by their liveliest pane, no-stamp
  last; a flat `recent` order; the core's own; `radar.test.ts`),
  `features/roster/Sidebar.tsx` draws it — **folders and cards, after
  Orca** (`workspaces.ts`, pure and tested: `entries` lays a machine out
  as folders — every repository, by the roster's `session.folder` (its
  main folder, so a worktree joins its repository), or a folder outside
  git — each with its workspaces, the main checkout first and the rest by
  activity, the folders by their liveliest agent (the core's order when
  asked); the flat order drops the folders and sorts the workspaces by
  their own activity; `folderCounts` what a folder's line says;
  `leadOf` the agent a card speaks for and a click opens: a question, a
  watchdog note, work, a finish, the rest; `itemTitle` — a workspace
  named as its folder goes by its branch — `itemWords` / `agentWords` /
  `branchShown` / `since` / `shortAge` the words and the age): a folder's
  line (`rows.tsx`, `FolderView`) is its chevron, its icon
  (`ui/FolderIcon.tsx`, `ui/folderFace.ts` tested: the emoji or picture of
  `session.icon`, else its initial on a tile in one of the fourteen
  accents, the colour from its name), its name, how its agents stand and,
  folded, its fresh files; a click folds it (pref `wsFolded`,
  `machine|folder:<path>`), the sidebar's ⋯ folds or opens every folder,
  and a click on the icon opens the icon dialog. **The folder's own ⋯**
  (`folderMenuItems` in `WorkspaceMenu.tsx`; under the pointer, in the
  focus, while open and always on a touch screen; none for a viewer) is
  New workspace… — in a repository a worktree of its own off its main
  checkout (dialog kind `worktree`, `NewWorktreeDialog` with a branch
  already suggested, "New workspace in <repo>": a second workspace on the
  same checkout is what a tab is; `repositoryOf` in `workspaces.ts`,
  tested: a linked worktree when the main checkout has no workspace, none
  outside git), outside git New workspace in this folder… (the New
  workspace dialog on that machine with the folder filled in: dialog kind
  `workspace` with `dir`) — Issues… (in a repository: its Jira projects'
  open issues in the Jira mode, `issuesRow`; Settings › Jira while no site
  is set), Folder icon…, Hide when sharing the screen and Open in
  the editor; a card's ⋯ (`workspaceMenuItems`) has its own rows — a tab,
  the renames, the pull request, fork, restart, move, the mutes, close —
  and its folder's after them, so the flat order reaches them too. While
  the screen-sharing mode hides a folder its menus say its neutral name,
  never a tab's own, and offer no icon (none is drawn then, and the
  dialog names the folder); a connected machine with no workspace says
  so, with a New workspace… link. Open, it holds a
  two-line card per workspace — the name or branch with its collision mark
  and mute, the age ("<1m", "12m", "3h") only on a card with no agent lines
  under it (the ⋯ menu takes its place under the pointer; a card without an
  age keeps the button's room unseen, so its name never moves on hover); the
  second line is the quiet metadata in `--fg-dim` — the branch
  (`session.branch`) when the title does not say it, a quiet `primary` tag on
  the main checkout of a folder that holds linked worktrees (`primaryOf`), on
  the selected card alone its distance from its upstream, "↑2 ↓1"
  (`session.sync`, `syncWords` / `syncTip`), an issue's chip, and what the
  agent the card speaks for is doing or said (`cardWords` with `progressOf`:
  a plan limit, the lead agent's current progress line while it works, else
  the first line of what it answered — an outdated progress line never there;
  nothing while it only works, and nothing for a lead blocked or carrying a
  watchdog note, which its own line and Needs you name — the line keeps its
  height empty, `.ws-sub` always drawn, so no card grows or shrinks as its
  agent works and rests); at its right the `.ws-tail` (below). A workspace of
  shells alone shows `$` and its tabs. **Under every card a
  line per agent**, after Orca's and munza's better-sidebar
  (`AgentLines.tsx`; the pure part `sidebarAgents.ts`, tested): its logo,
  its title (`rowLabel`; muted at rest; a hidden folder's by its kind),
  the time in its state (`since`, done and idle one state), its cache
  countdown (`CacheMark`: clock icon and words only on a line at least
  300 px wide, its `title` carrying them either way) and its **shape**,
  which reads without colour (`shapeOf`, `marks.tsx`'s `AgentShape`):
  working the braille spinner in `--blue-ink` (the vendor hue stays on
  the logo), asking a "Waiting" pill — the compact "?" square under the
  priority order's Needs you section — a watchdog note or a plan-limit
  stop (`stoppedOnLimit`) the red "!" square, done a filled dot, at rest
  a hollow ring; a click opens that agent, the card's own click its lead.
  The selected line (`.ws-agent-line.on`) carries the raised surface
  (`--bg-input`, `--shadow-sm`) and the accent edge instead of its card,
  and only its title may take two lines (the others stay one line with
  an ellipsis). Under the pointer its age
  gives way to a pin (`agent-pin`, always shown on a touch screen; none
  for a viewer): the pinned agents, in pin order, stand in a **Pinned**
  group over the machines (`SidebarGroups.tsx` `PinnedAgents`, its
  workspace and machine quietly after the title), pref `sidebar.pins`
  (`machine|pane`, on the sync allow-list; `livePins` lets go of a pane
  gone from a connected machine or a machine the fleet lost, since the core
  gives a closed pane's id to a new one, and keeps one standing as a bare
  shell — a workspace asleep, an agent restarting onto an update or
  resumed after a reboot comes back in that very pane). **The subagents at work**
  hang under their agent on Orca's tree lines (`.sub-elbow`, the last corner
  rounded; `pane.subagents.list`, the oldest five by name and "N more at
  work"), a click opening the transcript viewer on that one's own
  conversation (`viewer.subagent`, the parent's file by
  `pane.subagents.session`), a hidden folder's saying nothing of what they
  do. A worded row under the agent ("› 3 subagents", `.subagents-row`,
  `aria-expanded`) folds them; it starts folded unless a choice is saved
  (pref `sidebar.subagents.folded`, per device, `subagentsFolded` /
  `toggledSubagents`) — they never ask, so a folded agent still shows its
  own state. **"Needs you"** over the machines (`NeedsYou`, after Orchi's
  inbox; absent when nobody waits): every agent on a connected machine
  that asks or carries a watchdog note (`waitingAgents`), each once (a
  row per `machine|pane`), the oldest wait first, a row each of three lines
  — its logo, then (1) `.inbox-where`: workspace and age, the machine named
  only while the roster has more than one (it is always in the row's name
  and tooltip); (2) `.inbox-why`: the mark (`inboxShape`: a "?" square for a
  question, a "!" square for a watchdog note — a question carrying a note is
  a "!" row quoting the question) and the reason in words (`.inbox-reason`;
  `reasonOf` / `reasonWords` in `sidebarAgents.ts`, tested: a blocked
  agent's Permission or Question by its dialog, Stuck for a watchdog note on
  one not blocked, else Reason unknown — not read, or not recognised —
  nothing guessed), amber, red for a note; and (3) the ask alone on a line
  of its own at the full width of the text column, `--fg`, up to two lines
  (`inboxAsk`): a command the dialog's own words name — Claude Code's "Bash
  command" with the command as the first line of its detail, or opencode's
  "Permission required" with a `$ ` line under it (`commandOf` in
  `questions.ts`, tested) — is drawn as code (`.inbox-ask.is-command`,
  `--mono` `--fs-code`) with the dialog's head (`.inbox-head`, "Bash
  command") after the reason; anything else is the watchdog's note or what
  the screen says (`askWords`), in words. Nothing is inferred. The ask is
  read off the screen (`features/roster/useQuestions.ts` over
  `questions.ts`, tested: `GET /api/question` for the asking ones alone, at
  most `MAX_ASKING` 8, every 10 s while this very document is on screen —
  `documentVisible`, not `pageVisible`, which the Mac app's shut window
  keeps true — a round never begun while the last is out, an unchanged
  reading drawing nothing, `sameQuestions` with the line's kind, command and
  head too; `dialogKind` reads the kind, a question's own markers
  (multi-select, or "Type something.") ahead of a permission request's
  (Claude Code's "Do you want to …?", the trust prompt's "Yes, I trust this
  folder", opencode's "Permission required"), else unknown; the line cut at
  `ASK_MAX` 90 by `said.ts`'s `cut`; the asking ones alone and only while
  the sidebar is on screen — beside the pane at a desk, the drawer open on a
  phone, never in full screen). The group's head, count and soft fill are
  amber; under the pointer a row clears the block to `--bg-raised` (every
  ink of the row reads at 4.5:1 on it in every theme), the selected row is
  `--bg-input` with `--shadow-sm`. A click is `actions.openPane`, opening in
  the lens the `open.lens` pref names (`opensWords` says so in the tooltip),
  nothing is answered there; the ask, head and tooltip go through
  `share.redact`; under the screen-sharing mode a hidden folder's row wears
  the neutral names, "waiting for your answer" and Reason unknown, and
  draws neither a command nor a head (its dialog is not read). A **folded**
  folder or machine says "2 need you · 1 working" (`HeadSummary`: an amber
  chip, the blue spinner and the words — the count alone in a head under
  300 px, a container query — then the finished; what does not fit wraps
  out of sight whole, the chip first to stay), so folding never hides a
  question; an open folder head draws no counts, its agents' lines say
  each. A folder's icon wears
  a still accent ring while one of its agents works
  (`.ws-folder-head.is-working`). **The foot** (`SidebarFoot.tsx`, sticky at
  the bottom of the sidebar): "5 agents · 2 need you" across the
  connected machines (`fleetTally`), the second part a `linkish` to the
  one that waited longest, or "nobody needs you" when nobody waits. **The orders** (pref `radar`, the sidebar's ⋯
  and Sidebar settings): grouped by activity, flat, the core's own, **by
  priority** — sections Needs you / Done / Working / Idle by each card's
  most urgent agent, with counts — and **by ticket prefix** (`PR-12`,
  `INS-4`, after `feature/` too, capitals needing only the dash and lower
  case a number; read off the workspace's name, its branch, its named
  tabs; "No prefix" last, where a workspace the screen-sharing mode hides
  goes too, its prefix being a piece of its name: `entries`' `masked`,
  which the sidebar, its fold-all, the neutral letters and the walk pass) — `sections.ts`, tested, the sections folding
  like folders (`machine|section:<key>` in `wsFolded`; `foldKey`,
  `entryItems`). **Alt+]** / **Alt+[** (`useWalkKeys` in `app/next.ts`,
  `walkKeyAsked` in `nextKey.ts` with Alt+N's rules — never over the
  terminal, a dialog, or a Mac's field, where Option+] types a quote)
  walk every agent in the order drawn, the pinned first, round and round
  (`walkOrder`, `stepAgent`), the pane opening as a sidebar click does.
  **The workspace card's badges and hover card** (after Orca and munza's
  better-sidebar): the second line's right end (`CardBadges.tsx`,
  `.ws-tail`, one call site in `rows.tsx`) holds, in Orca's order first the
  unreviewed-files count (`.ws-badge`, `session.review.fresh`, its Tip "4
  files changed since you last reviewed") and the context chip from 50 %
  (`.radar-ctx`, a card of one agent), then the
  note icon (its text the Tip, a click edits it), a plug while
  `session.ports` lists any (its Tip "2 live ports: 3000, 5432"; the
  status bar's reading puts them there) and the pull request as **one
  icon and its number in the state's colour** (`cardPR.ts`, tested:
  `prLook` — violet merged, red closed, conflicts (`mergeable`
  CONFLICTING or `merge_state` DIRTY) or a failed check, dim draft, amber
  changes requested, green open, and a ✓ once `merge_state` is CLEAN with
  the review approved or none required, its room kept when there is none
  so the number never moves — `prNumber` #212 or !9, `prRepo`, `prTip`
  "owner/repo#212 · Open / its title / ⌘-click opens it on GitHub",
  `cardPRs` every request the workspace's agents named, once, the one the
  card speaks for first, the rest "+1" with them in its Tip): ⌘-click
  (Ctrl-click off a Mac, `isLinkClick`) opens it on its site, a click
  opens the PR menu with a mouse (`prMenuItems`, given the request's
  checkout by `checkoutOf` — the session's dir, else the pane's cwd — with
  the panel row "Pull request panel" / "Merge request panel"
  (`panelOpener`) and a GitLab merge request read once also offers
  "Failed jobs of MR !9…" there and in the workspace's ⋯ menu, and, for a
  merged linked worktree, its removal; a viewer's Open alone) and the
  card's details through its ⋯ menu on every device. A line with badges gives the room from its words first,
  then the Jira chip (its status words go, the dot stays), then the
  branch, and a workspace of several agents drops its "2 agents" there;
  with a chip and a pull request both on it the `primary` tag goes, the
  tags left are cut last, and nothing runs past the card — the line is
  clipped at its edge and the sidebar never scrolls sideways
  (`overflow-x: hidden`; it once did, the whole list, for one long line).
  The card on screen is a raised surface with the accent along its left
  edge only while none of its agent lines is selected; the selected line
  carries them. "Needs you" is one soft amber block.
  **The hover card** (`CardHover.tsx` over `ui/HoverCard.tsx`, the content
  `CardDetails.tsx`, `cardFacts.ts` tested): resting on a card opens, 340
  px beside it, its sections, each only when it has something — the card's
  own tooltip lines quietly above them (the row then wears no `title`,
  which would open over the card), the **Note** in full (a click edits
  it), the **Progress** section (one read-only row per agent update — its logo, the text, the agent and the relative
  time, current first and outdated last, dimmed and tagged "Outdated"; after the Note and apart from it), the
  **Pull request(s)** (state icon, title — a `.linkish` button
  that opens the panel on the request for the person, plain text for a
  viewer —, "#212 · Open · owner/repo", the checks and review chips,
  copy the link, open it on its site), the **Issue(s)** (the Jira issues the roster carries and the
  GitHub issues the request closes, `cardIssues`), the **Live ports** (a
  dot, the port in mono, the process, the address) and the freshness foot
  (`freshWords`: "Refreshing from GitHub…" while a read runs, "Couldn't
  reach GitHub · from 5 min ago" in amber with gh's words in its Tip,
  "Updated 3 min ago", each by the oldest status shown); opening it asks
  `POST /api/pr/refresh` for its requests, read again when their last read
  is over 20 s old, so the open card follows the read live; it stands
  down while a dialog, a panel, a confirm or the file viewer is open,
  since it hangs above them (its note's click opens one). A folder the
  screen-sharing mode hides has no badges and no card (`detailsOf`). A
  touch screen has no hover, and a keyboard has no pointer: the card's ⋯
  menu leads with **Details** on every device, and a tap on the PR opens
  the same content as a popover under the card (`cardAsk.ts`), a tap
  outside or Esc closing it; opened from the menu it takes focus. **Notes**
  (`internal/notes`): "Note…" in the card's and the folder's ⋯ menus
  (`cardMenu.ts`; the folder's for its main checkout while a workspace
  stands on it) and the palette's "Note on “x”…" (id `note`) open
  `NoteDialog.tsx` (dialog kind `note`: "Note" and the workspace's name, a
  7-row field "Anything to remember about this worktree", ⌘↵ / Ctrl+↵
  saves, Esc leaves it, saving it empty removes it, the size said past
  3 KB and refused past 4 KB); none for a hidden folder or a viewer.
  **The icon dialog** (`features/icons/IconDialog.tsx`, dialog kind
  `folder-icon`: the folder's icon button, "Folder icon…" in the
  workspace's ⋯ menu, a palette command; never for a viewer): first,
  and open by default, **Automatic** (`AutoIcons.tsx`, `autoicon.ts`
  tested: `fromWords`, `noteWords`, `lookedWords`) — the pictures the
  project keeps and its owner's avatar, asked for from
  `POST /api/folder-icons/candidates` when the tab opens, a `btn` tile
  each with where it came from, a click using it; none found says where
  it looked and why no avatar came — then an emoji
  from the system's set — `emojiData.ts`, generated by
  `web/scripts/emoji.swift` on macOS from the Swift standard library's
  Unicode names and emoji properties and what Apple Color Emoji draws, in
  nine groups, loaded only when the dialog opens; `emoji.ts` tested:
  `searchEmoji` by English name, `pushRecent` for pref `icons.recent` —
  a site's icon (`POST /api/folder-icons/favicon`, read by the server
  once at the person's word, shown, then used), or a picture from the
  computer (`picture.ts` tested: `pictureKind`, `fitInside`, `siteOf`; an
  SVG up to 64 KB kept as it is, anything else drawn into 128 px), saved
  through `PUT /api/folder-icons`, Remove through `DELETE`; the icon shows
  on the folder's line, in the header before the workspace's name and in
  a palette row. The tab strip
  (`TabStrip.tsx`, `tabs.ts` tested: `tabAgent`, `tabFaces`) names a tab
  by what it runs — the agent's logo and name, "terminal" for a shell,
  a name of the person's own over either, twins told apart by the core's
  number — and its + is a menu: Terminal makes a shell tab in the
  workspace's folder at once and shows it, its terminal alone, Agent…
  the New tab dialog; a shell's tab shows its terminal (`lensOn`), the
  lens asked for kept for the agents' tabs; the tab on screen is brought
  into view in a strip too narrow for every tab (a pane opened from the
  sidebar or a notification on a phone), and stays in the strip's
  visible area whatever is scrolled or resized (`.tab.on` sticky to
  either edge under its neighbours, every tab capped to the strip's
  content width less `--ctl-tap` so it stays whole and a neighbour keeps
  a slice); the header names the pane on screen with `paneWords`
  (tested: a one-pane tab's face, else the pane's agent or "terminal"),
  and under a finger the strip's controls reach `--ctl-tap` tall through
  their hit areas (REM-44). (`HealthButton.tsx`, `MachineMenu.tsx`; its head is a + menu — a
  workspace on a connected machine, an agent from a recipe, each scene and "Scenes…", a PC — a ⋯ menu — message
  several agents, the order, Sidebar settings, which opens Settings on its Sidebar section — and under it the
  "Find an agent" button that opens the command palette; `RadarSettings.tsx` is
  `RadarFields`, the order, the row label, the idle tiers and the
  shells switch, shown by **Settings** (`features/settings/
  SettingsDialog.tsx`, dialog kind `settings` with an optional `section`, the rail's last button
  and the palette's "Settings" and a "Settings › <section>" row each, `settings:<id>`), **two panes**: the list
  of sections (`SettingsNav.tsx`, a tablist: a column beside the section at a desk, a row of chips over it under
  700 px, the one on screen brought into view; the section on screen takes the focus as the dialog opens, the
  arrows, Home and End walk the list) and the one picked beside it, alone, scrolling by itself under the
  dialog's fixed head, so a section's own reads run only while it shows; the dialog opens on the section asked
  for, else on the one this device showed last (pref `settings.section`, per device). `sections.ts` is the pure
  part, tested (`sectionGroups`, `listedIds`, `shownSection`, `stepSection`): **This device** — Look
  (`LookSection.tsx`, under the quiet labels Colours, Text, Layout and Between devices: the theme's mode, the
  dark and the light theme, the accent; the text size and the monospace font; the density, the panels' widths,
  the status bar's two switches; the switch that syncs those between devices, `internal/prefs`), Sidebar, General
  (`GeneralSection.tsx`: the language, `lib/i18n`, the way to the alerts and the keys, the version) — and
  **This cockpit**, never for a viewer — Sleep and resume, Jira, Backups,
  Timelapse, and Devices (the signed-in devices and, under them, the agents' keys — they read the roster and a recap
  and post their agents' progress lines — and the viewer links, a soft-red Revoke each);
  one spinner clock for
  the braille frames and the pulsing question, which holds its first frame
  and a steady "?" under reduced motion). A finished or
  idle workspace's second line says what the agent answered
  (`pane.said` from the roster), in the quiet colour and in its
  tooltip; the card's height and its other parts stay where they are.
  Every remote machine has a hue of its own (`features/roster/hue.ts`,
  tested: from the id, never red or green, which mean blocked and done):
  the sidebar block's left edge, a dot before
  the machine in a palette row; the local machine has none.
  Machines and folders fold (prefs `collapsed` / `wsFolded`); a folded
  head carries its agents' states (working / ? / ✓ counts).
  `web/marks/*.svg` are the vendor logos (MIT packaging, see NOTICE.md),
  `npm run marks` regenerates `src/ui/marks.ts`; drawn inline in currentColor.
- `LookedAt(machine, pane)` is when the pane was last looked at through remuda (`Seen` stamps it, zero when none);
  not persisted. The sidebar draws an agent an idle sleep put to sleep (`pane.asleep`) as `Shape "asleep"` — a moon,
  an unread dot when `unseen`, the line muted.
