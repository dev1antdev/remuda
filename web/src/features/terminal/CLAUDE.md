# web/src/features/terminal

- Terminal size modes (`web/src/features/terminal/engine/geometry.ts`): **fit** resizes the shared
  pane to this screen (the terminal takes the size of the viewer last active, so a phone
  claiming it would squeeze the desktop's view), **keep** attaches at the pane's own
  grid (`cols`/`rows` from the snapshot layouts, in the roster) and shrinks
  the font to fit the width, scrolling when it can't. Touch defaults to
  keep. The terminal takes the size of the viewer last active on the
  machine (attached, typed, resized or focused), so **fit** there
  claims it back whenever the xterm gets the focus (a resize sent again);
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
  phone. A grid wider than the screen (keep, or fit with a minimum width),
  or a keep-mode one taller than it, scrolls under the wheel and under a
  finger alike (`gridScrolls` / `panOf` in `engine/pointer.ts`, tested): a
  finger's first move picks the way for the gesture and the mount is
  panned by hand, since the grid's `touch-action` is none while the app
  tracks the mouse; any other drag is the app's scroll.

- Terminal cell widths (`features/terminal/engine/widths.ts`, tested): the page counts a cell as the core does —
  xterm's Unicode 11 tables (`@xterm/addon-unicode11`), and one rule over them: a variation selector
  (U+FE0F) after a one-cell character makes the emoji two cells wide (`✍️`), as libghostty's grapheme
  clustering counts it (mode 2027). A joined soft-wrapped row arrives as one line for the viewer to
  wrap, so a table a cell off would put every cell after the emoji on another column than the core's
  (`schema/README.md`, "Attach streams").

- Terminal mouse and selection (`features/terminal/engine/`: `modes.ts`
  intercepts, `mouse.ts` encodes the reports, `pointer.ts` listens,
  `selection.ts` keeps the selection, `layer.ts` is the ⬚ layer, `copy.ts`
  reads whichever selection there is): Claude Code's full-screen
  mode keeps its own scrollback and tracks the mouse; its DECSETs are
  intercepted so xterm never tracks (a drag selects), and the wheel / a
  finger on a phone become mouse reports — the pixels add up, one report
  per cell height, as a native terminal does (`wheelTicks`: a turn the
  other way starts over, an event that leaves the axis still keeps what was
  carried). Because the app repaints the
  screen on every scroll, the **selection is kept in content rows** and
  every row seen while it exists is remembered by text: each settled
  repaint is located in that memory (the offset most unique rows agree on,
  and at least 30% of the screen must be recognised — the app's own header
  and status rows always vote for the old place), the selection is drawn
  there or hidden when the screen is somewhere unseen, a drag past the
  top/bottom edge scrolls the app and grows the selection, and copy reads
  the remembered rows (trailing spaces trimmed) wherever the screen went.
  xterm drops its own selection on any user input or a buffer switch; the
  content selection survives that and ends only on a new mousedown or
  typing. A drag is ours from its first move (xterm reports a selection
  only on mouseup, so a wheel under a held button would go unseen): the
  anchor is set on mousedown, the head follows the pointer, our select()
  ends xterm's own drag; a click that never moves is left to xterm. The ⬚ selection layer (phone long-press) is screen-only.

- **The mouse model** (`terminal/engine/pointer.ts`, the reports encoded in `mouse.ts`): the core enables mouse tracking in
  every attach stream, so the DECSET for the tracking modes is intercepted
  and xterm never tracks — a plain drag selects. What the app asked for is
  synthesized instead: the wheel as scroll reports, and a click (press and
  release within 4px) as a press+release report at its cell, sent after
  xterm's mouseup so a click that opened a link is not also an app click.
  Drags never reach the app.
