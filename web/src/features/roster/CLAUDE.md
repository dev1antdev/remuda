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
