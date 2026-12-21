# web/src/features/terminal

- Terminal size modes (`web/src/features/terminal/engine/geometry.ts`): **fit** resizes the shared
  pane to this screen (the terminal takes the size of the viewer last active, so a phone
  claiming it would squeeze the desktop's view), **keep** attaches at the pane's own
  grid (`cols`/`rows` from the snapshot layouts, in the roster) and draws at the
  person's text size (`termFont`), a grid wider than the screen scrolling sideways; the
  per-device pref `fitLines` ("Fit whole lines", off under a finger and on with a mouse)
  restores the shrink to fit the width — `keepSize` over `keepFont`, between `MIN_FONT` 8
  and `termFont`. Touch defaults to keep. Smaller / Larger text in keep mode step from the
  size the terminal is drawn at (`stepFont`, 8–20) and turn `fitLines` off; the engine
  reports the drawn size through `onFont` into `terminal.font` for the menu's hint. The
  terminal's View rows come under "For everyone watching" (fit, keep, minimum width) and
  "This view only" (whole lines, text size, selection, key bar); fit still resizes only
  when the person picks it. The terminal takes the grid of the viewer last active on the
  machine (attached without keep, typed, resized or focused); a keep viewer and
  an observer never claim, and when a sizing viewer leaves the pane keeps its last
  grid until another claims it (a resize or focus) — so **fit** there claims it
  back whenever the xterm gets the focus (a resize sent again);
  the connect request says keep (`&keep=1`), a `keep_size` attach that
  types but never sizes the terminal, so the engine attaches again when the
  mode changes there (`core` on the engine's props), and a keep viewer's
  grid is the one the core hands it in the stream (the transport's
  `onGrid`, `engine/grid.ts`: `atGrid` sets it through xterm's own write
  queue, after the bytes before it and before the ones after, a hidden
  lens's too, `validGrid` refusing what no terminal holds; a window-size
  request the program prints stays xterm's to swallow; tested with xterm
  itself) rather than the roster's; two fit viewers of different sizes share the
  terminal's one grid, its last active viewer's; a viewer link is
  keep and `wsOnly` (no HTTP fallback, a line saying the network drops
  WebSockets). The core reads none of it. Agent status lines (ccstatusline etc.) only fit in keep mode on a
  phone with Fit whole lines on. A grid wider than the screen (keep, or fit with a minimum width),
  or a keep-mode one taller than it, scrolls under the wheel and under a
  finger alike (`gridScrolls` / `panOf` in `engine/pointer.ts`, tested): a
  finger's first move picks the way for the gesture and the mount is
  panned by hand, since the grid's `touch-action` is none while the app
  tracks the mouse; any other drag is the app's scroll.

- The key bar (`features/terminal/keyRows.ts` tested: `KEY_ROWS`, `edgeCue`; `KeyBar.tsx`): nine
  groups in two rows — row 1 the essentials (Esc, Tab, Ctrl and ^C, the arrows, Enter), row 2
  the rest (Alt, Shift+Tab, new line, Home/End/PgUp/PgDn, deleting, ^D … ^E, Find) — each a
  `role="group"` named for a reader and divided by a `--line` hairline. A row scrolls sideways
  and carries `data-more` ("start", "end", both) from `edgeCue` on scroll and resize, which
  fades that end so keys off screen are seen; on a short touch screen (`pointer: coarse` and
  `max-height: 500px`) the bar is one line, row 1 whole and row 2 scrolling beside it.

- Terminal cell widths (`features/terminal/engine/widths.ts`, tested): the page counts a cell as the core does —
  xterm's Unicode 11 tables (`@xterm/addon-unicode11`), and one rule over them: a variation selector
  (U+FE0F) after a one-cell character makes the emoji two cells wide (`✍️`), as libghostty's grapheme
  clustering counts it (mode 2027). A joined soft-wrapped row arrives as one line for the viewer to
  wrap, so a table a cell off would put every cell after the emoji on another column than the core's
  (`schema/README.md`, "Attach streams").

- Terminal mouse and selection (`features/terminal/engine/`: `modes.ts`
  intercepts, `mouse.ts` encodes the reports, `pointer.ts` listens,
  `selection.ts` keeps the selection, `layer.ts` is the ⬚ layer, `copy.ts`
  reads whichever selection there is, `osc52.ts` takes the app's copy): an
  app that tracks the mouse with motion (DECSET 1002/1003) in SGR reports
  (1006) — Claude Code's full screen, OpenCode — owns a drag: without Shift
  it goes to the app as SGR press/motion/release reports, the app selects
  only its own text and copies it, and **Shift+drag** is the override that
  selects in remuda (as in Ghostty and VS Code); a double or triple click is
  the app's too, and xterm's word or line it made is dropped. An app without
  motion tracking (a shell, a 1000/9-only one, 1002 without 1006) gets
  remuda's own selection, which is what a viewer link always gets. The DECSETs
  are intercepted so xterm never tracks, and the wheel / a finger on a phone
  become mouse reports — the pixels add up, one report per cell height, as a
  native terminal does (`wheelTicks`: a turn the other way starts over, an
  event that leaves the axis still keeps what was carried). Because the app
  repaints the screen on every scroll, remuda's **selection is kept in
  content rows** and every row seen while it exists is remembered by text:
  each settled repaint is located in that memory (the offset most unique rows
  agree on, and at least 30% of the screen must be recognised — the app's own
  header and status rows always vote for the old place), the selection is
  drawn there or hidden when the screen is somewhere unseen, a drag past the
  top/bottom edge scrolls the app and grows the selection, and copy reads the
  remembered rows (trailing spaces trimmed) wherever the screen went. xterm
  drops its own selection on any user input or a buffer switch; the content
  selection survives that and ends only on a new mousedown or typing. A drag
  is ours from its first move (xterm reports a selection only on mouseup, so
  a wheel under a held button would go unseen): the anchor is set on
  mousedown, the head follows the pointer, our select() ends xterm's own
  drag; a click that never moves is left to xterm. The ⬚ selection layer
  (phone long-press) is screen-only.

- **The mouse model** (`terminal/engine/pointer.ts`, the reports encoded in `mouse.ts`): the tracking DECSETs are
  intercepted and xterm never tracks, so the pointer's reports are synthesized by
  hand: the wheel as scroll reports, a click (press and release within 4px) as
  a press+release report at its cell sent after xterm's mouseup so a click that
  opened a link is not also an app click, and a drag as press, a motion report
  per cell it crosses, and a release when the app asked for motion (1002/1003,
  SGR only: an X10 report's coordinate is a wide character in a string that
  reaches the pane as two UTF-8 bytes). A gesture that moved or held Shift
  never opens a link (`flags.dragged`): xterm's Linkifier activates on a press
  and release on one link however far the pointer went. A drag the app owns
  ends on its release, or is cancelled — a move with the button no longer
  held, the window losing focus, the engine going — with a release at its last
  cell, so the app is not left with a button held.

- **The app's copy** (`terminal/engine/osc52.ts`): a program's OSC 52 reaches
  the browser's clipboard only after the person's own drag release forwarded
  to it and within two seconds — one write, 1.4 MB at most, never a read, and
  never unsolicited (a program can print it whenever it likes). A mouse press
  prepares a `ClipboardItem` whose content is still pending (the browser
  grants the clipboard at the press, and Firefox and WebKit check it there),
  a drag release authorizes it, a click or a cancelled gesture drops it; a
  refused write falls back to `copyText`, and if that fails too a toast says
  the app's selection did not reach the clipboard. A touch tap never
  prepares. xterm's OSC 8 provider opens links through `oscLinkHandler`
  (`links.ts`): http(s) as remuda's own URL links, `file:` in the viewer in an
  agent's pane, any other scheme left to the app, and no `confirm()` prompt.
  A row the terminal soft-wrapped (`isWrapped`) is read with its continuation
  rows (at most 64), so a URL or path broken at the wrap is one link.
  **Codex** sends OSC 52 only when herdr-core's `HC_TERMINAL_ID` is set, which
  remuda-core 0.4.1 and newer put in every terminal; under a core, which says it
  is Ghostty 1.2+, Codex copies on release only with `copy_on_select = "always"`
  in `~/.codex/config.toml` (`auto` waits for a Cmd/Ctrl+C the page keeps for
  itself). On a **Windows** machine the shipped ConPTY (v1.24.11911.0) consumes
  OSC 52, so no app's copy reaches the page there.

- **Alt+Left/Right** (`engine/keys.ts`, `altArrowAsWord`, tested): the engine's `input` sends them as the
  word motion — ESC b / ESC f on a Mac (iPhone and iPad too), Ctrl+Left/Right elsewhere — for the keyboard
  and the key bar's Alt alike, as xterm 5 did; xterm 6 sends `ESC [1;3D` / `ESC [1;3C`, which zsh and
  Claude Code read as a stray letter. Nothing else is remapped.

- **The selection is painted on text only**: xterm draws a selection as
  full-width rectangles (`.xterm-selection`) as well as a tint per cell, and
  the stylesheet hides the rectangles, so only cells with content — and cells
  an app gave a background — are tinted; empty cells after the text and empty
  rows are not. A copy trims each row's trailing spaces and the blank lines a
  selection of the screen picks up at its edges; a selection of blank rows
  alone still takes the copy chord (Ctrl+C off a Mac never becomes the
  interrupt).
