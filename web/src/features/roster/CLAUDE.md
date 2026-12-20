# web/src/features/roster

- **Screen-sharing mode** (page only, per device; tested pure part
  `features/roster/sharing.ts`: the pref `sharing` {on, all, folders as
  `machine|folder`, machines} — not on the sync allow-list —
  `hidesFolder` / `hidesMachine`, `switched` (on with nothing marked hides
  everything), the neutral names `projectName` ("Project A", spreadsheet
  letters) / `machineName` ("Machine 2") handed out by `extendNames` so a
  folder keeps its letter while the mode is on, `redact` the hidden names
  swapped out of free text, longest first, none under `MIN_REDACTED`;
  `useSharing.ts` the one hook every screen reads — `machineHidden`,
  `folderHidden`, `sessionHidden` (by `folderOf`), `machineLabel`,
  `folderName`, `redact` — and `toggleSharing` / `setSharingAll` /
  `toggleSharingFolder` / `toggleSharingMachine`): Alt+H (`app/sharingKey.ts`,
  tested, the Alt+N rule — never over the terminal, a dialog, or a Mac's
  field), the View menu's last row, palette commands (`sharing*`, kept for
  a viewer), "Hide when sharing the screen" in the workspace's and the
  machine's ⋯ menus, and the header's amber chip (`app/SharingChip.tsx`)
  with its menu — hide everything or only the marked, turn it off. While
  on: the sidebar's machine heads, folders and cards wear the neutral
  names, a plain tile for the icon, no branch, "hidden while sharing" for
  the agent's words, tooltips without paths; the header the same; the tab
  strip leaves out the person's tab names and pane titles (`tabFaces(tabs,
  masked)`), and so does the compact header's agent picker
  (`pickerRows(tabs, pane, masked)` and `paneWordParts(tabs, tab, pane,
  masked)` — the pane's words split into the shared head and the differing
  tail, built on `tabFaces(tabs, masked)` alone — in `tabs.ts`, the pure part beside
  `othersNeedYou`; `STATUS_WORDS` there names a status in words for both); `PaneArea` covers a hidden folder's lenses and files rail with
  `SharingVeil` (the lenses `inert` underneath, the focus taken out) until
  "Show this pane", which holds until another pane is on screen — a
  transcript on its own the same; the sidebar card shows no Jira chip, the Needs-you rows' ask and
  tooltip go through `redact` and a hidden folder's row says Reason unknown, the machine's ⓘ, ⋯ and + say its
  neutral name and a stopped chat by its pane, the floating terminal's
  machine picker the neutral names; the palette's pane rows go by agent
  and neutral names (`paneEntries(…, masked)`), every command's words
  through `redact`; toasts, Activity rows (a hidden folder's body replaced)
  and the Mac app's menu (`maskFeed` in `app/shellFeed.ts`, tested) say the
  neutral names, and so do every confirm and the dialogs the menus and the
  palette open — leftovers, MAC address, Updates, Update everywhere, the
  move to another machine, a new workspace, tab or worktree, the folder
  picker, the arenas, the scenes and their runs, Message several agents and Send to agent (a hidden
  folder's agent by the neutral name and its kind, `targetWords` in
  `agents/targets.ts`) and the chat's "Forwarded to …" notice after it —
  and the sidebar's rows of worktrees being made in the background
  (`CreatingRow.tsx`: a hidden folder's row says "new worktree" with no branch, its error through `redact`) —
  (`sharingDialogs.test.ts`; a rename's field keeps
  the name it changes). Nothing sent to or kept by the server changes; pushes,
  webhooks and usage reports are not masked. The creation summaries in both
  dialogs (the New worktree confirmation bar and its error, the New workspace
  summary), the worktree source list's empty words and errors, and the
  Review's unreachable-machine notice go through the same redaction;
  the Options fold's collapsed line names the fields, not their values.

- **Needs you and the selected task ahead of metadata** (REM-69): a
  Needs-you row is three lines — `.inbox-where` (workspace and age, the
  machine only while `Sidebar.tsx` passes `several`: the roster holds more
  than one machine; it is always in `aria-label` and `title`), `.inbox-why`
  (`AgentShape` compact, `.inbox-reason`, and `.inbox-head` "Bash command"
  after it for a known command) and `.inbox-ask` alone at the width of
  `.inbox-text`, up to two lines in `--fg` — `code.inbox-ask.is-command` in
  `--mono` `--fs-code` for a command the dialog's own words name
  (`commandOf` in `questions.ts`: Claude Code's "Bash command" head with
  the first detail line, opencode's `$ ` line after "Permission required";
  `Asked` carries `command` and `head`, `sameQuestions` compares them),
  else the ask in words (`inboxAsk` in `sidebarAgents.ts`, tested). Nothing
  is inferred. Under the pointer `.inbox-row:hover` clears the amber block
  to `--bg-raised`; `.on` stays `--bg-input` + `--shadow-sm`. While sharing,
  a hidden folder's row reads neither dialog and has no head or command.
  A workspace card's `.ws-line` has no `.ws-badge` or `.radar-ctx`, and its
  `.ws-age` only when `item.rows.length === 0`; the ⋯ button keeps its room
  unseen on a card with no age (revealed under hover, focus-within, open
  menu, always under a coarse pointer). `CardBadges` draws the fresh
  `.ws-badge` and the context `.radar-ctx` first in `.ws-tail`; `cardWords`
  answers `""` for a blocked or noted lead. An open folder head draws no
  counts (`StateMarks` is gone; folded `HeadSummary` stays). `.ws-sub`,
  `.inbox-machine` and `.agent-line-where` wear `--fg-dim`;
  `lib/contrast.test.ts` and the display e2e's `READABLE` probe hold them
  to 4.5:1.

- **Selected agent line** (REM-73): `.ws-agent-line.on` is a grid of
  two rows — the logo beside `.ws-agent-words` (held at two lines) and a
  right column with the state mark above the pin's reserved place
  (`visibility: hidden` until hover, focus-within or a coarse pointer; the
  cache timer `.radar-cache` beside it), with `.agent-line-where` on a
  third row when pinned. The selected line draws no `.ws-age` (`AgentLines`
  leaves it out; the tooltip and `stateWords` still say how long), so hover,
  focus and poll updates move neither title nor row. A title too long for
  two lines shows whole under `:focus-visible` (`-webkit-line-clamp: none`),
  its screen-sharing mask standing; the full text stays in the row for a
  reader. Checked by `sidebarReadChecks`, `sidebar-selected-long` and
  `sidebar-steady` in `e2e/display.mjs`.


- **The narrow sidebar** (REM-74): `.sidebar` is a named container
  (`sidebar`, its content box) and under 280 px — the 200 px saved width,
  and the 320 px phone's drawer — the `@container sidebar (max-width:
  279px)` blocks hide the secondary things for the disclosures that
  already hold them: `.sidebar-find-key`, `.machine-head .machine-new`
  (the sidebar head's + menu has "New workspace on …"), `.machine-grip`
  (Move up/down in the machine's ⋯), `.needs-chip-words` (the chip's
  `.needs-chip-count` alone), `.needs-you .inbox-head`, `.ws-sub
  .jira-chip` (and its "·" before `.ws-words` — a second narrow block
  right after that separator rule at the end of the stylesheet, since a
  container query adds no specificity), `.ws-ports`, `.ws-pr-more`,
  `.ws-sub .primary-tag`, `.ws-agent-line .radar-cache`; the two heads'
  gaps are `--sp-4`, a folded name's least width 2em and
  `.agent-line-where`'s 0. `HeadSummary`'s needs chip draws the words and
  the count `aria-hidden` (one of them hidden by the presentation) and
  the words again in `.sr-only`, with the words in its `title`, so a
  reader always hears "1 needs you". At every width `.machine-toggle`
  clips its own tail (`overflow: hidden`) rather than covering ⚠, + and
  ⋯, and `.sidebar-find-words` may ellipsize. The PR, note, fresh
  count, context chip, urgent marks and every button stay whole. Held by
  the display e2e (`e2e/display.mjs`): `sidebarFits` (sideways overflow
  and what caused it, controls outside the box or covered at their
  centre, a focused control's ring cut at the edge) in
  `sidebar-agents-narrow`, `sidebar-narrow-open` (200 px, everything
  open, the folder folded, hover, focus, a poll), `sidebar-narrow-reload`,
  `sidebar-narrow-248`, `sidebar-narrow-304` and `sidebar-drawer-320`.
