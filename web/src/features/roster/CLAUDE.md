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

- **The herd** (the attention-first redesign, PR 4; `Sidebar.tsx` wires, `HerdView.tsx` draws, `HerdRow.tsx` is
  one row, `HerdFoot.tsx` the foot, `CreatingRow.tsx` a worktree being made): the sidebar lists every agent of every
  connected machine in one list, never a machine or a workspace card. `herd.ts` (tested) is the model: `herdRows`
  one row per agent pane (a workspace of shells alone is one Resting row; a session put to sleep keeps its shell row
  with shape `asleep`; the floating terminal's scratch session and a machine that is not connected give none),
  `herdGroups(rows, grouping, machines)` — **By attention** (pref `sidebar.group`, `"attention"`, per device, not
  synced): Needs you, Working, Ready, Resting, a group with no row absent, a wait oldest first, pinned first
  inside a group; **By project**: a group per `machine|folder`, the liveliest first, its head the folder's icon, name
  and — only while the roster has several machines — the machine, and the project's ⋯ (`folderMenuItems`, "Change
  icon…") — `datumOf` the one fact at a row's right edge (a wait's age; a plan-limit stop's "till 14:30"; a working
  agent's context share, else its age; a finished agent's unreviewed files, else its pull request, else its age; a
  resting or sleeping one's age) and `walkOrder` the order Alt+] / Alt+[ and Alt+N walk. A row is a tile, the title
  (the pane's own words, `rowLabel`), one state line (`AgentShape`, the state in a word in its own ink, "·", the
  project or branch, the machine only while several) and, for an agent that asks, a third line `.herd-ask` — the
  command the dialog names in `--mono` (`inboxAsk` in `sidebarAgents.ts`, `commandOf` in `questions.ts`), else the ask
  in words — whose room is reserved from the moment the agent is blocked, so the row never grows when the question is
  read; the pin and ⋯ take the datum's place under the pointer or focus and never move the title. The selected row is
  `--bg-input` with `--shadow-sm` and a 1 px accent ring all round and the page's one `aria-current`; an asking row
  not selected wears a soft amber fill. The row's tooltip and `aria-label` start with its title and name the state, so a
  long title cut to one line stays whole for a reader; each row carries `data-pane` for the display checks. Hover
  card and card details are gone — the inspector's Overview carries those facts — and so are the workspace card, the
  machine heads (the machine's ⋯ and vitals are the Fleet place's card), folded folders and the Order and shell-pane
  settings. While sharing the screen a hidden folder's row masks its title, ask, branch and reason
  (`useSharing`). Held by the display e2e (`e2e/display.mjs`): `sidebar`, `sidebar-agents`, `sidebar-narrow-200/248/304`
  and `sidebar-drawer-320` (`sidebarFits`: sideways overflow and its cause, controls outside the box or covered at
  their centre, a focused control's ring cut at the edge), `sidebar-selected-long`, `sidebar-steady`,
  `sidebar-pinned`, `sidebar-grouping`, `sidebar-blocked`, `sidebar-queue-*`.

- **The narrow herd** (REM-74): `.sidebar` is a named container (`sidebar`, its content box) and under 280 px — the 200 px
  saved width, and the 320 px phone's drawer — the `@container sidebar (max-width: 279px)` blocks hide
  `.sidebar-find-key`, `.herd-group-machine` and `.herd-machine` and shrink the tile and the gaps; the datum, the ⋯ and
  every state word stay whole, and `.sidebar-find-words` may ellipsize.
