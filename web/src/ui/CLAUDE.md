# web/src/ui

- `web/src/ui/FileIcon.tsx`, `ui/fileIcons.ts` — **a file's or a folder's
  icon from Material Icon Theme** (MIT, `web/marks/NOTICE.md`): 166 of its
  SVGs under `web/public/file-icons/` (about 90 KB), the theme's rules for
  them in `ui/fileIconTable.ts`, both written by `web/scripts/file-icons.mjs`
  from a folder laid out as munza's Better Icons keeps the theme (its
  `icons.json` and icons; the script copies, runs nothing, keeps a folder
  rule by its plain spelling and reads the other four — `.src`, `_src`,
  `-src`, `__src__` — back in `plainFolder`); `fileIconName(path, {dir, open,
  light})` picks as VS Code does — a rule for a path's end beats a name, a
  name an extension, the longest extension wins, a light theme's own icon
  where it has one — `FileIcon` draws it as an `<img>` (an SVG as an image
  runs nothing) with `data-icon`, light while the root's `data-theme` is.
  `fileIcons.test.ts` checks the precedence, the Windows app's files, every
  icon the rules name shipped and nothing else, no `<script` or
  `<foreignObject` under any namespace prefix, `on…=`, `javascript:`, an
  `href` or `url()` to anything but an `#id`, `@import`, a stylesheet
  instruction or a DOCTYPE in any (the check itself tested on SVGs that
  carry each), under 600 KB in all. Drawn in both tabs of the files rail, the file viewer's head, the
  folder picker, the Changes lens's file rows and a commit's files in the
  Git lens.

- `web/src/ui/Markdown.tsx` — dependency-free Markdown → React nodes (no
  HTML strings, nothing to sanitize). The parser is `markdownBlocks.ts`
  beside it, pure and without React: `parseBlocks` (task-list state is
  decided there, not in render) and the `Block` type, memoized per text
  by the renderer; quotes and lists nest at most `MAX_NESTING` (16) deep
  and then read as text (a line of three thousand `>` recursed past the
  stack), and a line over `LONG_LINE` (10 000 characters) is drawn plain,
  with no marks or links
  (the inline regex costs its square on a run of one character); a code
  span opens on a whole run of backticks, as CommonMark reads it, so a
  run under the cap costs its length (tried at every length, four
  thousand backticks took six seconds), and a backtick fence's info
  string holds no backtick, so "```ls```" on a line of its own is a
  code span and not a fence that swallows the rest of the answer, and a
  fence closes only on a bare run of its own mark at least as long as
  the one that opened it (`closesFence` in `lib/highlight.ts`, which its
  markdown scanner shares), so a "```js" line inside a ``` fence is code;
  `markdown.test.ts` covers it. A fence with a known language
  (`langOf` of its info string) is coloured through `lib/highlight.ts`,
  tokenized once per fence (`useMemo`) and drawn by `ui/Tokens.tsx`
  (`tokenNodes`: a `.hl-<kind>` span per token, plain text as it is); a
  fence without a language stays one plain string. **A mermaid fence is
  drawn** where `Markdown` gets `diagrams` (the chat lens and the
  transcript viewer through `TurnView`'s `diffs`, a task's comments, the
  file viewer; elsewhere the code stays code):
  `MermaidBlock` in the fence's bar with a Source / Diagram switch beside
  copy, `ui/Mermaid.tsx` loading the `mermaid` dependency only when a
  diagram is on screen (its own chunks; the main bundle grew by about
  7 KB, 3 KB gzipped), one drawing at a time (mermaid keeps one
  configuration), `securityLevel: "strict"`, labels as SVG text
  (mermaid 13 draws no HTML labels, so the answer parses as XML), the theme and
  accent read off the root's `data-flavor` / `data-accent` and drawn again
  when they change; **never innerHTML**: the SVG string is parsed by
  `DOMParser` as `image/svg+xml`, scripts, `on*` handlers and
  `javascript:` links stripped, set at the size it was drawn (a diagram
  wider than its column scrolls instead of shrinking) and its nodes
  imported into a box React leaves empty; a source mermaid cannot read
  stays code with the reason under the bar; the page's CSP needs nothing
  new (no `unsafe-eval`, checked in headless Chrome). `ui/mermaidLook.ts`
  is the pure part, tested: `isMermaid` (a fence's first word mermaid or
  mmd), `isMermaidFile` / `isMarkdownFile` / `previewOf` / `opensDrawn`
  for the file viewer, `lookOf` (`flavorOf` keeps any of the twenty-two
  themes, Remuda Graphite else), `mermaidConfig` (the theme's swatches as
  mermaid's `base` theme variables, `darkMode` by its side, the accent on
  the shapes' edges).
  **The file viewer draws** (`features/files/FileViewer.tsx`): a Markdown
  file (`.md`, `.markdown`) and a diagram file (`.mmd`, `.mermaid`) get a
  Preview tab between File and Changes — the Markdown through `Markdown`
  with diagrams, the diagram through `Mermaid` — and open on it unless a
  line or the changes were asked for; a viewer link gets File and
  Preview. The File tab colours the code in the file's language
  (`langOf` of its name, `highlightLines` once per text, plain past
  `MAX_HIGHLIGHT`) and so does the Changes tab: `features/files/
  diffLines.ts`, tested — the header told from the hunks, so a removed
  `-- comment` is a removed line, each hunk's old and new side tokenized
  as one text as the review's `rowTokens` does, `changeCounts` for the
  tab's badge (`DiffView.tsx`). **The File tab's changed lines**
  (`CodeLines.tsx`, after munza's Better Files): the file's own diff read
  into its runs — `features/files/gutter.ts`, tested: `changesOf` reads a
  diff with any context, a run of removed lines followed by added ones a
  change carrying the old lines, added alone an addition, removed alone a
  removal at the line after it; `wholeFile` for a new file; `codeRows` lays
  the lines out with an open change's old lines above its first new line or
  in place of a closed removal's thin line, nothing for a change past the
  lines shown (a file the cap cut), `toggled`, `lineCountOf` — drawn
  as a 3 px bar at the row's edge, green added and amber changed, a 2 px red
  line between rows where lines went; a click on an amber row, its number (a
  `linkish` with `aria-expanded`, the keyboard's way) or the red line shows
  the old lines in red above the new ones, which then read green, and again
  hides them. None for a viewer link, which reads no diff. A file deleted
  since HEAD (`missing` with a diff) opens on its Changes tab alone. The
  head wears the file's `FileIcon`. **A table's cells carry
  a copy button** (`ui/TableCell.tsx`: an `icon-btn` in the cell's corner,
  shown on hover with a mouse and for a few seconds after a long press on
  a phone — `ui/press.ts` — copying `cellText(source)` from `ui/cellText.ts`,
  tested:
  the cell's words with the inline marks stripped, a link's text, a `<br>`
  as a line break; `INLINE` lives there and `renderInline` imports it),
  because the browser's own table selection turns into whole rows the
  moment a drag leaves the cell and selects nothing past the table's edge
  (a triple-click selects one cell; nobody knows). `ui/ErrorBoundary.tsx` is the one class
  component: React unmounts the whole tree on a render error, so every
  turn (`TurnView`) draws inside one — a turn the parser cannot draw is a
  note, the rest of the chat stands, and its `resetKey` is the turn, so
  the next reading of a changed turn is drawn again rather than staying a
  note (`errorBoundary.test.ts`) — and `App.tsx` wraps the page in one
  with a Reload button, never a blank page.

- `web/src/ui/` — the shared pieces, `index.ts` the barrel: `Dialog` (one
  scrim over the drawer, a head with an optional `lead` control before the
  icon/title/controls/X, Escape — but
  not the Esc a tooltip or a menu inside it used to close itself, which
  Radix marks with preventDefault (`dialogEscape.ts`, tested) — focus
  in and back out — the opener is read before the first render, since an
  autoFocus field has the focus by the time an effect runs, and a menu's
  row, gone once the menu closes, hands it to the menu's button, a dialog
  the palette opened to where the palette would have given it
  (`dialogFocus.ts`, tested) — `#root` inert while open, `as="form"` + `onSubmit`,
  sizes sm/md/lg), `FormDialog`, `ConfirmDialog`, `Notice` (tones
  error/success/warn/info/hint, optional icon, action and dismiss;
  with an action the words and the action share `.notice-body`, which
  drops the action under the words when they would get narrower than
  14em and lets a long button wrap its own words; without one the
  notice is unchanged),
  `Toasts`, `useTimedNotice`, `useDismiss` (popovers), `useSubmit`,
  `useDebounced`, `StatusDot`, `Logo`, `brand.ts`, `Markdown`, and
  `Empty` (`ui/Empty.tsx`, `.empty-state`: what a place says while it has
  nothing to show — an icon on a soft tile, one line, and where it helps
  a hint and a button; `small` in a rail or a panel's list:
  a chat with no transcript, which offers the terminal, the
  files rail's, the pane area with nothing picked (or before the roster
  answers), the sidebar's machine with no workspaces and a server with no
  machine, the review with nothing picked, loading, offline or
  uncommitted, the automations' loading and empty states, and the Git
  lens's `GitEmpty`; a line inside a list that is only a note stays a
  plain `.empty`). **Every loading shape's bars wear one shimmer** —
  `.bone`, and with it the Git lens's rows and files, the project tree's
  bars, an issue's, a pull request's, the Review queue's and the
  Automations section's — a band of light crossing a quiet fill
  (`shimmer`), still under reduced motion. The new actions only open a
  dialog or switch the mode; a viewer gets none.
  `lib/time.ts` (`ago`, `whenShort`, `fmtDate`, `fmtDay`) and
  `features/roster/options.tsx` (`machineOptions`, `folderOptions`,
  `machineLabel`) are the one way to say a time or build a roster select.
  Icons are `ui/icons.tsx` (inline 24px stroke paths, `<Icon name
  size={12|14|16}>`): never an emoji or a font glyph as an icon.
  `Select.tsx` replaces every native `<select>` (an icon per option, a
  portal so nothing clips it). `Menu.tsx` is a menu behind any button,
  `Popover.tsx` a panel behind one (a machine's vitals) and `Tip.tsx` a
  tooltip (`TipProvider` once over the page): Radix's DropdownMenu,
  Popover and Tooltip in the design system's clothes (`.menu`,
  `.menu-item` with an icon slot, a hint and a shortcut, `.popover`,
  `.tip`; every floating surface — these three, a toast, a Select's list —
  wears `--bg-glass` over a blur of what is under it (`--glass`) and grows
  out of the button it hangs from, the `pop` keyframes about Radix's
  transform origin; a toast slides in from its corner, `toast-in`) — the
  keyboard walks a menu, Esc closes, all three open where
  there is room inside the window (collision padding 8 px, a menu or a
  popover taller than the room scrolling, Radix's available height, a
  menu's `max-width` the narrower of 320 px and the screen less 8 px a
  side so its rows wrap whole on a 320 px phone) and
  follow their button as the page scrolls, a click inside a menu or a
  popover stays there (React carries a portal's clicks up its own tree,
  into the row the button sits in), a menu's rows may be a function worked
  out when it opens, and `open` / `onOpenChange` hold one from outside (the tree's right-click); `keepFieldFocus` leaves the focus in an editable field when the menu was opened over one (the phone composer's ⋯: the keyboard stays up and the layout holds still); a row's optional `id` is written as `data-item` for a screen's own checks; an open trigger is `[aria-expanded="true"]` in the
  stylesheet, never `[data-state="open"]`, which the Tip over it
  overwrites with its own; every sidebar and card ⋯ is one of these — no
  menu at a fixed point any more — a tooltip never opens on a touch — every icon-only button of the
  header, the sidebar, the tab strip and the composer —
  and a dialog's Close, a toast's and a notice's Dismiss
  (`ui/iconButtons.test.ts`, and `features/roster/iconButtons.test.ts`
  for the sidebar's, its dialogs' and the tab strip's, `features/chat/iconButtons.test.ts`
  for the composer's and the chat's, a Menu's or a
  Popover's `tip` counting for its trigger) — carries one, with an `aria-label` for the
  reader and no `title`, and a `Menu` takes a
  `tip` for its trigger. `HoverCard.tsx` is **a card beside a row the
  pointer rests on** (Radix's HoverCard, its timing ours: `hoverIntent.ts`,
  tested — open `OPEN_AFTER` 450 ms after the pointer came to rest on the
  row, closed `CLOSE_AFTER` 250 ms after it left the row and the card both,
  nothing for a row a scroll slid under a still pointer: the entry counts
  only when the pointer itself moved within `MOVED_WITHIN` 150 ms, heard
  by one `pointermove` listener for every card; a touch never hovers):
  `useHoverCard(enabled)` gives the row its pointer handlers, the row
  holds the card in its React subtree so its enter and leave cover both,
  the anchor is a `.hover-anchor` as large as the row that takes no
  pointer, Radix's own hover timers are kept off, the card never takes
  the keyboard (Radix makes its buttons untabbable), and `pin` opens it by
  hand on a touch screen, where a tap outside or Esc closes it — opened so
  (`takeFocus`), it takes the focus a beat after the menu that opened it
  gave its button the focus back, whose tooltip would else hold the Esc; `radix-ui` is the one dependency
  beside react and xterm (with its search addon, the find over the
  scrollback) and mermaid (the agents' diagrams, loaded only when one is
  on screen, `ui/Mermaid.tsx`), for the primitives whose keyboard and focus
  behaviour is not worth writing twice. `Resizer.tsx` (over `panels.ts`, tested:
  `PANELS`, `clampWidth`, `dragWidth`, `keyWidth`) is **a panel's
  draggable edge** — the sidebar of Agents and of Tasks, the files rail,
  the Review queue, a task's detail — a handle beside the panel in the
  same row that takes no room: the width is a pref per device
  (`panel.*`, clamped to the panel's range) and reaches the stylesheet
  as a CSS variable on the row's element (`--sidebar-w`, `--rail-w`,
  …), painted straight on the DOM while the pointer drags and written
  when it lets go, so a drag redraws nothing but the layout; ← → on the
  focused handle step it, ⇧ by more, ↵ and a double-click bring the
  usual width back; none under 920 px or on a coarse pointer, where the
  panels are drawers; "Reset the panels' widths" in the palette
  (`resetPanels`). An edge `top` is the floating terminal drawer's
  height (`PANELS.float`, `--float-h`): the pointer's y moves it, ↑ ↓
  step it.
