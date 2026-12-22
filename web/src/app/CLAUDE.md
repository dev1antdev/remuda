# web/src/app

- **Nothing in a bar moves when state changes.** The page's places are
  **the rail** (`app/Rail.tsx`) down the left edge: the places Agents,
  Review and Fleet, then Jira (with a site) and Code (at a desk alone), then the floating Shell and
  Settings, each an icon on a pill (`.rail-icon`: a soft one under the
  pointer, the accent's for the place the page is on) with its name under it
  and a tooltip, the tools at the rail's foot under a hairline (the name
  whole: a language whose word is too long there gives a shorter one through
  `tc("rail", …)`, and the e2e display suite fails a cut one; `.rail-label`'s
  own line-height 1.25 under the button's 1, so g, y, р and у keep their
  descenders — the suite fails any one-line `overflow: hidden` label whose
  glyphs, a text range's box, overrun it); under 920 px it lies along the
  bottom with Agents, Review, Fleet and More (a menu with Jira, Code, the Shell and
  Settings), and yields while the composer has the keyboard. The Jira place
  is there only while the person set a Jira site. **Usage, the Automations,
  the Repositories, the Server and the cockpit's other settings live inside
  Settings** (`features/settings`): its sections carry the Usage report, the
  Automations list, the
  Repositories panel and, on a `-server` host, the Server's vitals, each
  embedded in the settings pane (`Usage`, `Schedules`, `ReposPanel`,
  `ServerPanel` take `embedded`); their palette rows and the usage summary's
  "Open the usage report" open Settings on that section, not a panel of their
  own. The activity feed keeps its own panel, opened by the bell beside Search.
  **The usage pill** (`features/usage/UsagePill.tsx`, rendered by
  `app/Header.tsx` for every agent pane — never for a shell, nor in a
  transcript viewer) wears the context's own tone and keeps its per cent sign
  at every width; on the compact layout the figure (`.usage-pill-num`) keeps
  the room of "100%" while the room lasts, so no context value moves the
  lenses; a separate marker carries
  a plan window, spend limit or covering budget at 80 % or more (REM-55). It
  has no `title`: its `aria-label` speaks the context, the marker and the
  estimate, and a press opens the usage-summary `Popover`
  (`UsageSummary.tsx`) with its four labelled sections; under 480 px only
  the bar gives way (REM-67). The header
  at a desk is `[title — takes the slack][sharing][usage pill][activity][search]`:
  the usage group is anchored right, the pill grows leftwards into the
  title's slack, and the title names where the person is — machine, project,
  then `.title-branch` (`/`, `git-branch`, the branch) beside it, dim and
  giving way before the project; no branch while screen sharing hides the
  folder or the workspace is not a checkout (REM-46). Under 920 px
  (`NARROW_QUERY` in `lib/media.ts`) it is
  `[title — takes the slack][usage pill + lens switch][activity][search]` (the
  compact layout below adds the burger and its own two-row header):
  the title's `.title-agent` is the pane's words — `paneWords`
  (`features/roster/tabs.ts`, tested): a one-pane tab's face from
  `tabFaces` (a twin's number, the person's own name unless masked by
  screen sharing), else the pane's vendor name or "terminal" — so the
  header names what the selected tab names, and the title is a flex line
  whose workspace name (`.title-name`, at least two letters' worth with an
  ellipsis) gives way before them; on the compact layout the second row
  (`.lenses`) is never wider than the header (`min-width: 0`, the pill
  keeping its width and the lens switch taking the rest): the lens buttons'
  padding is a pixel and their room is the row's free space, so the dead
  space (and the badge's extra margin) goes before any word, no lens button
  is narrower than `--ctl-tap-min`, and a `.lens-word` that still lacks room
  ends in an ellipsis, never Chat or Git (which keep their width); on 384 px
  and below the buttons also take `--fs-meta` and the well tightens
  (REM-44, REM-67, REM-72). Every phone pass of the e2e display suite opens
  with `phone-fit` and `phone-fit-resize` — the header held to the screen at
  each named width, text size, usage state and turn — and a failed
  `fitCheck` names the header piece that widens the page.
  **The lens switch** (`app/LensSwitch.tsx`: Chat, Terminal, Changes, Git)
  has one home at a time, chosen by `NARROW_QUERY` and `COMPACT_QUERY`:
  under 920 px and on the compact layout it stands in the header's
  `.lenses` beside the pill, at a desk it stands in the tab strip's tools
  slot (`PaneArea`), its segments as wide as their words (`min-width: 0`,
  the header's equal 92 px stands under 920 px only). At a desk the title
  names no agent: the selected tab does. The four lens buttons keep the
  room of the Changes count while there is none (`.lens-badge.empty`), so
  a count widens nothing; the selected lens also wears an accent bar along
  its foot (`.lens-switch button.on`, `inset 0 -2px 0 var(--accent-ink)`).
  **The compact layout** (REM-50, `COMPACT_QUERY` from `lib/media.ts`, the same
  query in `styles.css`) gives the header two rows —
  `[burger][.agent-picker][sharing][bell][⋯ .tools-btn]` and `[usage
  pill][lens switch]` — and does not render the tab strip or its split
  panes: `AgentPicker.tsx` is the two-line picker over them — the pane on
  screen by its logo and words (`.picker-target`, `.title-agent`: the
  head that gives way first and the differing `.title-agent-tail`, from
  `paneWordParts`) over the workspace's folder, the machine first on a
  remote one (`.picker-place`, `.title-name`) — with a menu led by that
  place's full words, through `pickerRows`/`othersNeedYou`/`paneWordParts`
  (`tabs.ts`), with
  `tabActions.ts` for new terminal, new agent, rename (the `rename`
  dialog) and close (the confirm, the made worktree's remove dialog and
  `offerReopen`), never acting for a viewer; a dot on the picker says
  another pane waits (`input`). `ToolsMenu.tsx` holds what the tools slot
  did, decided by `toolKeys` (`paneTools.ts`, tested): search, find (the
  chat's or the scrollback's, shown as `.find-row` under the header while
  `find` is on and `FindTool` takes `toggle={false}`), `useRunActions`
  (`project/useRunActions.tsx`) for the run rows, `useLensMenuItems`
  (`lensItems.ts`) for the lens's rows and `usePageRows` (`ViewMenu.tsx`)
  for the page's; a viewer keeps the page rows alone, outside the Agents
  mode or a transcript viewer only search and the sharing row.
  `keyboardFit.ts` (`useKeyboardFit` in Shell, touch only) sets `--vv-h`
  on the root while a field is typed in so `.app` takes the visual
  viewport's height above the keyboard and resets the document's scroll;
  on `(pointer: coarse) and (max-height: 500px)` the lens row yields while
  the composer has the focus, as the rail does.
  the Changes button is disabled (not removed) when there is no folder, the
  Git button when the folder is not a checkout (`features/git/checkout.ts`:
  the roster's `session.branch` or the core's `worktree`; a workspace made a
  moment ago gets its button once the review's sweep has read its branch).
  The switch is a tab list with one Tab stop, on the selected lens
  (`#lens-tab-<lens>` and `aria-controls` its `#lens-panel-<lens>`; `app/paneLens.ts`:
  `lensTabId`, `lensPanelId`, `stepLens`): ← → round and round, Home and End
  walk the enabled lenses' focus alone, and ↵ or Space opens the one in focus
  — an arrow never opens a lens, since an opened lens attaches a terminal
  (which takes the focus) or reads the server; a disabled lens is skipped and
  never holds the stop. In the split both shown lenses read as selected
  (`aria-multiselectable`), the focused side keeping `.on` and the stop.
  `PaneArea` gives each agent-pane `.lens-pane` `role="tabpanel"`, that id
  and its tab's `aria-labelledby`; a shell's panel has none.
  **A shell has its terminal alone** (`app/paneLens.ts`, tested:
  `lensesOf(agent)`, `lensOn(asked, agent)`): a pane with no agent shows
  the terminal lens whatever the store asks — the store keeps the lens
  asked for, so an agent's tab comes back on it after a shell's, and a
  `?lens=chat` link to a shell lands on its terminal, the address saying
  so — its lens switch keeps its room unseen (`.lens-switch.is-vacant`,
  inert) so the header or the tab strip moves nothing between the two, and
  the header's panel toggle does the same (`.panel-toggle.is-vacant`), the palette offers
  it no Show the chat, Show the changes, Show the Git history or split (it keeps the files
  rail swap as before), the View menu no split row. An agent started at a shell's prompt (`claude`
  typed there) keeps the terminal in view rather than turning to the lens
  kept for agents (`keepsTerminal`: only for a pane that came on screen
  as a shell, so an agent's pane a restart passes through a shell goes
  back to its lens); a search hit in a folder where only a shell is open
  opens the transcript on its own. The tab strip's right slot (`TabStrip tools=`) holds the lens's own
  controls — Find for the chat, the key bar switch for the terminal — then Run (when the workspace has one) and, at
  a desk only, the lens switch (`LensSwitch`), then
  **the View menu** (`app/ViewMenu.tsx`): the lens's own rows
  (`useChatViewItems` in `chat/ChatTools.tsx`: the timeline, Recap…,
  Export as Markdown, Timelapse…; `useTerminalViewItems` in
  `terminal/TerminalLens.tsx`: under "For everyone watching" the size mode (fit / keep) and the
  minimum width, then under "This view only" Fit whole lines, smaller / larger text that keep
  the menu open (its hint the drawn size), selection mode and the key bar, then for an agent's
  pane Timelapse… — `timelapseRows` in
  `terminal/timelapse/row.ts`, which `PaneArea` adds) and then the page's: the split, the status bar, full screen
  and the screen-sharing mode (no files rail row at a desk: its button stands beside the menu; under 920 px a Files…
  row, first, opens the inspector's sheet on an agent pane); the viewer
  bar has its chat rows and the page's no split for a transcript on its own. At a desk the right group
  `[lens switch][Files][View]` is anchored right and the lens's controls, the opened find bar and Run grow
  leftwards into the tabs' slack, so a change of lens, count or shell/agent moves nothing after the tabs. The strip
  is the container `tabs`: at a desk only (`min-width: 921px`), under 1090 px its tools compact (lens buttons at
  `--fs-meta`, `--sp-8` padding; Run without its word, its `aria-label` naming it; find field 96 px), under 820 px
  the tabs take a line of their own and the tools sit right-aligned beneath them, and under 620 px Files and View
  stand as icons (their `aria-label` and `Tip` naming them). A phone (≤ 920 px) keeps its own layout. Never a row of icons
  in the header. Transient status — offline,
  a newer server, errors, "Copied N" — is a toast in the bottom corner
  (`Toasts` in `ui/Toasts.tsx`, fed by `app/toasts.tsx`), never a pill in a bar. Lenses stay mounted once the
  selected pane has shown them (`.lens-pane[hidden]`, scoped to that pane
  — a lens never mounts hidden, since a terminal opened unseen would
  attach at 80×24 and resize the shared pane): the terminal keeps its
  attach, the chat its scroll and no refetch, Changes its draft; a lens
  gets `active` and polls or refits only when on screen. **The split
  view** (`app/split.ts`, tested: `canSplit`, `splitOn`, `shownLenses`):
  the pref `split` — the View menu row "Chat beside the terminal" and a
  palette command, per device — shows the chat on the left and the
  terminal on the right on a screen of `SPLIT_MIN_WIDTH` 1180 px with a
  mouse, the chat's width a panel (`PANELS.split`, `--split-w`) with a
  `Resizer` between; both are `active`, the store's `lens` is the focused
  side — the lens switch, a click or a focus in either side set it — and
  only the focused one runs its find and gets the tab strip's tools
  (`focused` on `Chat` and `TerminalLens`); the Changes lens and the Git
  lens replace both; the terminal is the same mounted lens, so it attaches once.

- `web/src/app/` — the shell. `store.ts` is the one page store: the
  *requested* pane (a deep link, a notification, a click), the lens, the
  mode, the drawer, the open dialog / panel (the panels: the
  palette, search, alerts, activity, schedules, usage, the
  release install), the notice, the
  confirm, the file viewer, the search viewer, a jump, the find bar; `actions` are the
  only writes. `holdShown` (New worktree's Create, before the request) writes the pane on screen into `requested` when
  none was asked for, so a background worktree never takes its place — an action at the press, not an effect.
  `current.ts` derives the shown pane from the requested
  one; while the requested pane is gone, the pane last on screen stays while the roster has it, else the nearest to
  it — another pane of its split tab, else another tab of its workspace (to the right, else the left, as a click on
  a tab opens it), else the workspace beside it in the same folder (the card below, else above, in the sidebar's
  order as it was drawn), else the card beside it on the same machine — else the first agent pane, never the floating
  terminal's shell (`shownPane.ts`, tested; `lastShown` in `current.ts` is that one memory, and `requested` is never
  rewritten) — nothing fixes selection up in effects. `url.ts`: the address bar follows the store once the roster has answered (before that a link's pane stays in the address rather than being dropped for a moment)
  (`?machine=&pane=&mode=&lens=`, `history.replaceState`; `addressFor`, tested, reads the query as text, since Safari 16's URLSearchParams has no `size` and every address there once came out as `/`) and is read
  once at load, so a link or a reload lands on the same pane in the same
  lens; `?panel=` (one of `panelOf`'s, a push's tap) opens that panel
  once and is never written back; `&session=&turn=` (a turn's link,
  `chat/turnLink.ts`) becomes the store's initial `jump` with the lens on
  chat and is dropped by the first write. `act.ts` (`act(promise)`: refresh the roster, else toast the
  error), `toasts.tsx`, `diag.ts` (`startDiagnostics`, from App: every
  stall of the main thread goes to the console as `[remuda] The page
  stalled 4.2 s in Agents, chat lens, local w1:p1` with the mode, the
  lens and the pane — and one from 2 s up becomes
  a toast, a minute apart at most), `Shell.tsx` (URL sync, ⌘K → the palette, ⌘F → the find bar, the service worker's
  select-pane, mark-seen, the four modes, and **the tab's badge** through `useBadge.ts`: `document.title` reads
  "(2) remuda" while agents need the person — `needsMe` — and `<link rel="icon">` gets the icon redrawn
  on a canvas with a dot in the most pressing need's colour: amber for a question, red for a watchdog note, green for
  a finish not looked at, from the page's own tokens so it follows the theme; `badge.ts` is the pure part, tested:
  `needsMe`, `needingMe`, `titleFor`, `needOf`, `pressing`, `badgeOf`, `sameBadge`, `SHELL_TONE` — the Mac app's
  bridge keeps its wire names, red a question, amber a note, green a finish), `Rail.tsx` (the places),
  `Header.tsx`, `PaneArea.tsx`
  (the lenses, mounted once seen, and **the inspector** beside them in `.pane-body` — one contextual area, `FilesRail.tsx`
  with the pure rules of `app/inspector.ts` (tested): the tabs Overview, Agent, Project and Prompts, a `tablist` walked by
  `stepTab` (← → round and round, Home, End), the Prompts tab enabled while
  the chat is on screen (`inspectorTabs`, `shownTab`; a tab asked for but not enabled falls back to Overview — Prompts asked
  for on the terminal shows Overview and keeps `footprint.tab` as `"prompts"`). The Overview (`app/Overview.tsx`) draws the
  hover card's sections (`features/roster/overviewSections.tsx`), the workspace's live ports (`features/ports/PortsSection`,
  `fetchPorts` polled every 5 s while it is on screen) and the context, cost, subagents and machine. Store fields `footprint` (pref of that name,
  `null` until the person chooses: `railOpen(saved, wideAgentPane)` — open on an agent pane in the Agents mode on a desk wider
  than 980 px, `useRailOpen` in `app/useRail.ts`; a saved value wins), `inspectorTab` (pref `footprint.tab` per device, `tabOf`, Overview by default) and the
  transient `sheet` (never saved). At a desk the header's `PanelToggle` (`.panel-toggle`, `FilesRail.tsx`) opens the inspector on the tab last shown and closes it on any tab; the palette's `rail` and the sheet's Files… row open it on the files
  (`filesTab`: always Project); every Prompts switch (View › Prompts, the timeline's
  button, the palette `prompts` / `prompts-viewer`) opens it on Prompts and closes it when Prompts is shown; the
  palette's `rail` closes it on the files or opens it on them. A screen 920 px and below mounts no desk inspector at
  all: the same area is a bottom sheet (`Dialog` `.inspector-sheet`, `.footprint.is-sheet`), at most `--sheet-max`
  tall, the toasts standing above that height while it is open (capped to the room above, below the status bar's safe
  area, and scrolling inside it when taller) so none covers its head (REM-79), opened only at a press by
  the Files… row of the View menu or the compact ⋯ (`usePageRows`), on an agent pane only, and `PaneArea`'s effect
  closes it (`sheetHolds`) when a resize past 920 px, a shell or empty pane or the sharing veil means it can no longer
  show — nothing reopens it. The prompts list itself is drawn by the `Chat` that owns the conversation through a portal
  into the inspector's `.inspector-prompts` slot (`Chat` prop `promptsIn`), so the inspector polls nothing of its own;
  a transcript on its own (`viewer`) has the inspector inside its own `.pane-body` with the Prompts tab alone, and the
  × returns the focus to the header's `.panel-toggle` or the viewer bar's `.view-btn` before the aside unmounts; absent
  for a shell pane; under the sharing veil the desk aside is covered and inert and the transcript's inspector is not
  rendered; **full screen** is the View menu's row, the palette, the chord ⌘⇧↵ on a Mac and Ctrl+Shift+↵ elsewhere (`app/full.tsx`, `app/escape.ts`: `isFullKey` by key code on Enter or NumpadEnter, never during a composition; caught on the window in the capture phase before the terminal and the composer and always consumed; `fullKeyTakes`, tested — not over an open dialog, panel, confirm, file viewer or menu) or its Leave button — store field `full`: the header, the sidebar and the rail go, the tab strip stays with its tools (at a desk the lens switch too), the browser's own full screen is asked for where it exists; an Esc nothing else took leaves — not a field's or the terminal's, nor the one that closes a menu (Radix marks it with preventDefault), a dialog, the confirm or the file viewer (`escapeIsFree`, tested) — so does the browser's exit, and a mode change clears it; the chord enters only in the Agents mode over a pane on screen with no transcript viewer, and always leaves when on; `FullTools` (`app/full.tsx`) is full screen's own controls, rendered first in the tab strip's tools where the strip is drawn, else in a `.full-row` at the top of the pane area (compact, a transcript on its own, no pane): the `.full-needs` indicator counts the other agents that need the person (`badgeOf` with the pane on screen as `except` in `app/badge.ts`, tested — the mark is the most pressing need's `AgentShape`, no names, zero keeps its room unseen) and pressed opens the next one as Alt+N (`useNextNeedingMe`), staying in full screen, with a polite live region saying the count; beside it `.full-leave` leaves; **Alt+N** (`app/next.ts`, by key code — never over the terminal, nor over a field on a Mac, where Option+N is the tilde's dead key: `nextKey.ts`, tested; the palette row "Go to the next agent that needs you") walks the agents that need the person — the Needs-you queue in its order first (`waitingAgents`), then a finish not looked at and the rest in the roster's order (`needsMe`) — round and round (`stepAgent` over `needingMe` in `app/badge.ts`, tested), each agent once, the pane opening on its chat as a notification opens it, a toast when nobody needs one; `Overlays.tsx` (panels, dialogs, the
  confirm, the file viewer — most fetched on first use through `later.tsx`, a `lazy` component in its own
  `Suspense` that shows nothing while its chunk loads, so the first page carries none of them; the keyboard sheet behind **?** — Shift and the slash key by position, never over a field or another dialog, the same key closes it — is `features/help/KeysDialog.tsx` over `help/keys.ts`, the one list of every key the page answers, tested; the palette has it as "Keyboard shortcuts"), `commands.tsx` (the **command
  palette** on ⌘K / Ctrl+K, by key code so any layout works: every pane
  as a row to jump to — each machine's liveliest first, shells at its
  end, the current one marked — and every command the page has a button
  or a menu item for: the other modes, the other lenses of the pane, new
  workspace / tab / worktree, the renames, close workspace, the
  files rail, the panels' widths back to usual, alerts, schedules,
  usage, add a PC, and last, whatever was
  typed, "Search every conversation…", which opens the search panel with
  the query (`actions.openSearch`, store field `search`); in another
  language a command's English title is one of its keywords
  (`english` in `lib/i18n.ts`), so English words find it too. `commands.tsx`
  is the one list; `features/palette/Palette.tsx` shows it — ↑ ↓ ↵ Esc,
  the mouse — and `features/palette/rank.ts` is the pure part, tested:
  `paneEntries` builds the rows from the roster through `radar.ts`
  (`rowLabel`, `stateWords`, `markOf`), `rank` keeps the entries every
  typed word hits and orders them — the whole title, its start, a word's
  start, anywhere, a title's initials ("gt" → Go to Tasks); a title
  counts double, a shell half — panes before commands, ties in the given
  order. With nothing typed `arrange` lays the list out in sections, each
  entry once: **Pinned** (the agents of the sidebar's `sidebar.pins`, in
  pin order, read only — the palette pins nothing), **Recent** (the pref
  `palette.recent`, per device and ids only, `MAX_RECENT` 8 kept and
  `SHOWN_RECENT` 5 shown, written when an entry that is not `danger` and
  not the search row is run from the palette; never the pane on screen or
  a pinned entry), **Agents**, **This workspace** (`here()` in
  `commands.tsx` marks the commands about the pane and workspace on screen
  at their source; its heading names no workspace), **Commands**, then the
  search row under no heading; a typed query keeps Agents then Commands
  as `rank` orders them. Sections are `role="group"`s under their heading,
  each row still `.palette-row[data-entry]`; an entry the live list lacks
  is not shown and cannot run; `shortcut` draws a key cap (`.palette-kbd`,
  hidden under a coarse pointer) rather than text in the hint; the
  highlight is the entry's id (`selectedAt`), so a reorder of the roster
  never moves what Enter runs). The roster is read once for the
  page: `features/roster/useRoster.tsx` (`RosterProvider`: `useQuery`
  with the ETag, reloaded on every `roster` event of the socket and
  polled every 15 s with it up, 3 s without; `stale` when the server is
  newer; `useRoster()` hands out machines, agents, latest, tailscale,
  version, offline). Its answer is checked against the page's types by
  `features/roster/contract.test.ts`: the golden JSON of
  `internal/server/roster_golden_test.go`, walked level by level
  (`Roster`, `Machine`, `Session`, `Tab`, `Pane`), must declare every key
  Go sends and carry every field `api.ts` requires; the `Shape` constants
  make `tsc` fail when a field is added, removed or turns optional, and a
  key sent on purpose that the page does not read is listed in `unread`
  with its reason (`machines[].core`). A roster JSON change fixes the
  type, the list and the golden together.

- **The status bar** (`web/src/app/StatusBar.tsx`, after Orca's status bar
  and over9k's usage rows): 28 px along the foot of `.app-main` on a desk
  (`useStatusBarScreen`: `STATUS_BAR_QUERY`, `(min-width: 921px)`, on no
  touch screen — `isTouch`, the page's one rule for a mouse; a browser with
  no pointer at all, headless Chrome on CI's Linux, is a desk too — rendered
  only there, so nothing polls on a phone, where the rail lies at the
  bottom), gone in full screen, the pref `statusbar {on,
  remaining}` (`features/statusbar/prefs.ts`, on the sync allow-list) a row
  of the View menu and two of Settings › Look; the floating terminal's
  drawer and the toasts sit above it. Segments of fixed room with tabular
  figures, so nothing moves when a value does. **Plan limits** (left,
  `LimitsSegment.tsx` over `pace.ts`, tested): the machine on screen's
  own limits — the current pane's, else the first connected machine's
  (`machineWindows(machine)` with its `accounts`, grouped `byAgent`):
  "Used" or "Remaining", then per agent of that machine its logo and its
  plan's own windows "5h 38% · wk 54%" (scoped ones stay in the card), else
  its spend limit's month "mo 6%" (`spendSegment`), else why nothing was
  read (`errorShort`, the button faded) — in `limitTone` (amber from 80 %,
  red at the limit, a scoped window toning the group too — the colour keyed
  to what is used when what remains is shown); hovering one is a `Tip`
  dressed as a card (`Tip`'s `className`, `.tip-card`): the plan beside the
  agent's name, each window's 96 px bar with a tick at the share of its time
  gone (`elapsedShare` over `windowMs`, 5 h or a week; a scoped window
  titled "Weekly · Fable"), the verdict (`verdict`, ±`PACE_MARGIN` 10
  points: "you are using it faster than the time passes" / "on pace" /
  "under pace") and `timeGone`, the reset, remuda's forecast, a spend
  row ("Extra usage this month" with `spendWords`), why an agent failed
  (`errorWords`, amber), and "last reading 12 min ago" faded past `STALE_MS`
  15 min; a click opens the Usage panel. **The pane's place** (middle, `PlaceSegment.tsx` over
  `place.ts`, tested): the workspace's branch, the pane's pull request
  (else the workspace's first) with its icon in its state's colour
  (`prTone`: open green, a draft dim, merged mauve, closed red) and the
  first Jira issue, quiet; nothing for a folder the screen-sharing mode
  hides. **The machine's load** (right, `LoadSegment.tsx` over `features/fleet/load.ts`,
  tested): the pane's machine's "CPU 12 % · 3.8 GB" — `GET
  /api/resources?machine` every 5 s while the window has the focus
  (`useFocused`) or the popup is open, 30 s while it only shows, never two
  at once — amber and red where Orca puts them (`cpuLevel` 30 / 60 % of all
  the cores, `memLevel` 30 / 50 % of the RAM); its popup is the machine's
  workspaces by memory, each "node 512 MB · 3 terminals" and unfolding to
  its terminals (`terminalName`), a click opening it (`paneToOpen`), Sleep
  or Wake beside it (`features/sleep/flows.ts`' `askSleep` / `wake`, its
  room kept empty where neither applies), the core's
  own row, and the foot "CPU is a share of all 8 cores · 16 GB"; "not on
  Windows yet" for a Windows PC. **Live ports** (`PortsSegment.tsx` over
  `features/ports/` — `ports.ts` tested, `api.ts`, and `PortRow.tsx` with `useStopPort`, which the inspector's Overview shares): the count of the pane's machine's workspaces' ports
  off the roster's `session.ports`; its popup (`GET /api/ports?machine`,
  every 5 s while open) groups them by workspace in the sidebar's order
  (`portGroups`), each the port in mono, what listens over where, Preview
  (`previewServed`, the previews' own Open) and **Stop** behind the page's
  confirm naming the process, its pid, the port and the machine (`stopAsk`)
  → `POST /api/ports/stop`, the machine's other listeners folded. Then the
  machine's name with its hue's dot. A viewer link sees the limits, the
  place and the name alone. The display suite dresses the roster with ports,
  fakes the load and the ports, opens the bar, the card with its tick, both
  popups and a stop's confirm, cancelled, and checks the phones have no bar;
  its ports flow lists the dev server on the roster, reads the real load
  and stops a server it started.
  `layers.test.ts` holds the page's layer rule: `lib` takes nothing from
  above, `ui` takes `lib`, `ui` and `features/files/target`, a feature
  takes `lib`, `ui`, its own files, other features' pure modules, the page
  state from `app/` (`store`, `act`, `current`, `theme`, `lang`,
  `openLens`, `nextKey`, `escape`) and the components its `SHARED` list
  names with a reason; `app` and `features/settings` compose screens, and
  an import outside the rule or a listed piece no longer used fails it.
