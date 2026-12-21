# web/src

- `web/src/styles.css` — one design system in **twenty-two themes' colours,
  eleven dark and eleven light (remuda's own Graphite and Daylight the defaults), each laid out in Catppuccin's named slots, one
  of the fifteen named colours as the accent** (remuda's orange the default; the bundled IBM Plex Sans is `--sans`, `web/public/fonts/NOTICE.md`) (`lib/theme.ts` and
  `lib/themes/` hold the swatches, tested against the stylesheet): the
  palette sits on the root as `--ctp-<name>` custom properties, one block
  per theme picked by `data-flavor` (a bare root wears Frappé), each
  ending with the theme's two inks for a coloured fill — `--ctp-ink-dark`
  and `--ctp-ink-light`, its crust or text and its text or base, pushed
  toward black or white only as far as the accents that wear it need to
  read at 4.5:1 — and `--ctp-on-<accent>` naming the one each accent
  wears; the derived inks (`--ctp-input`, `--ctp-overlay`,
  `--ctp-active`, the scrim and shadow inks) once on `:root` for the dark
  themes and once on `:root[data-theme="light"]` for every light one
  (`color-scheme` follows); fourteen one-line `data-accent` blocks set
  `--ctp-accent`, `--ctp-on-accent` and `--ctp-accent-ink` (`--ctp-on-amber`
  is the yellow's ink); the readable inks `--red-ink`, `--amber-ink`,
  `--green-ink`, `--blue-ink`, `--violet-ink`, `--accent-ink`, the dim
  text (`--fg-dim`) and the faint text (`--fg-faint`) are `lib/legible.ts`'s work per theme — the slot or
  subtext0 lifted toward black on a light theme and white on a dark one
  (the dim text toward `text`) until it reads at 4.5:1 on the base, the
  raised surface, the field's well, a hover tint and its own soft fill
  (the faint text, overlay1, toward `text` on the base, the raised surface and the
  field's well alone, so it stays a step quieter than the dim),
  as `--ctp-<slot>-ink` in the injected `<style id="remuda-legible">`;
  the tokens fall back to the bare slot without it. The syntax colours
  are the code inks of the same sheet (`--ctp-<slot>-code`, up to 4.5:1
  on the base, the raised surface and the overlay), and the changed-word
  mark's fill is `--ctp-diff-mark` (28 % on a dark theme, 50 % on a light
  one) of the diff row's colour. Every `color:` of a
  status or the accent wears the ink, and focus indicators the accent's;
  every rule a light theme changes keys on `data-theme="light"`,
  never on one theme, and every token reads
  `var(--ctp-…)` — never a literal colour or `light-dark()` in the token
  block. `app/theme.ts` resolves the prefs `theme` (system / dark /
  light), `theme.dark` (any of the eleven dark, Graphite unless set),
  `theme.light` (any of the eleven light, Daylight unless set) and
  `theme.accent` into `data-theme`, `data-flavor` and `data-accent`
  (`startTheme` in main.tsx before the first render; `useFlavor` /
  `useAccent` / `useThemePref` / `useDarkFlavorPref` /
  `useLightFlavorPref`, `setThemePref` / `setDarkFlavorPref` /
  `setLightFlavorPref` / `setAccentPref`; the palette's rows
  (`app/themeCommands.ts`, tested: "Theme: follow the system", "Theme:
  always dark", "Theme: always light", then "Dark theme: Nord" … and
  "Light theme: …" for each, ids `theme-…`, so a viewer has them too);
  Settings › Look: the mode as a System / Light / Dark switch
  (`look-mode-switch` on `.fv-tabs`, a radio group whose arrows, Home and
  End move the pick, `stepChoice`), a still sample of the chat in the
  theme being worn (`ThemePreview.tsx`, every colour a page token), then
  the dark theme, the light theme and the accent as rows that name the
  current choice and open their galleries on demand — `ThemePicker.tsx`
  over `themeCards.ts`, tested: each a `btn` with `.on` for the picked
  one, a little window in the theme's base, mantle, text and dim text
  with three accents, `previewHues`: the person's accent, red and green —
  or the accent swatches; one gallery open at a time. The same at a desk
  and on a phone. `<meta name="theme-color">` follows); the terminal lens
  takes `terminalTheme(flavor)` and a viewer's screen, the timelapse
  player and its GIF `ansiPalette(flavor)`, the theme's own terminal
  colours, so a screen shows the lens's colours; the tab's badge is drawn
  again on every change of the theme (`useBadge`). Four surface
  layers (`--bg` base → `--bg-raised` mantle → `--bg-input` → `--bg-overlay`,
  `--bg-active` / `--bg-elev` for a raised chip; `--bg-quiet` /
  `--bg-quiet-hover`, a tint of the ink, is a quiet control's fill — a
  `btn` and the segmented control's well wear it and no border — and
  `--bg-field` a text field's recess, the theme's `--ctp-field`; a
  dim-text chip or badge sits on the opaque `--bg-input` with an inset
  `--line`, an accent badge and a tone badge or `Notice` mix their
  colour 18 % into `--bg-raised` (opaque); `--bg-active` carries
  `--fg` only; an ignored file's name is `--fg-dim`), hairlines
  as the ink at a few percent (`--line` 9, `--line-strong` 15, `--line-hover`
  26: as quiet on a raised surface as on the base), remuda's orange as the
  accent with `--on-accent` ink, every colour with a `-soft` fill and a
  `-ring` mixed from it (`color-mix`), shadows and sheen as inks the
  theme picks, a radius scale (`--r-xs` 5 … `--r-xl` 16: 5 / 8 / 8 / 12 /
  16 — never a px radius), a space scale (`--sp-4` … `--sp-48`: 4 / 8 / 12 / 16 / 20 /
  24 / 32 / 48, the padding, gap and margin between blocks),
  a type scale as tokens (`--fs-10` … `--fs-20`: 10 / 11 / 12 / 13 / 13.5
  body / 14 / 15 / 16 / 18 / 20, each `calc(Npx * var(--text-scale))` — never a
  literal px size — and six roles over the steps: `--fs-title` 20, `--fs-section` 16,
  `--fs-chat` 15, 16 under a coarse pointer, `--fs-control` 14, `--fs-meta` 12,
  `--fs-code` 13; **Settings › Text size** puts `data-text` on the root,
  small 0.92 / large 1.1 / larger 1.2, and the control heights
  `--ctl-lg`/`--ctl`/`--ctl-sm`/`--ctl-xs` scale a little with it through
  `--ctl-scale`, and are an eighth taller under a finger, `--ctl-touch`
  1.125 on a coarse pointer: a button 36 px, a header's 40, and with them
  a tab 36, a segment of a switch 32, a key of the key bar 40), the density knobs (`--row-h`, `--row-pad-y`, `--tab-h`,
  `--task-row-h`, `--gap-row`, `--ctl-tighten`: the
  sidebar rows, the tabs, the task rows, the gap between
  turns, the controls — `data-density="compact"` tightens them, with a
  mouse on a wide screen only), the monospace stack `--mono` (the pref
  `font.mono` sets it on the root and hands the same stack to xterm;
  `lib/look.ts` holds the keys, the scales and the stacks, its test
  reads the stylesheet so the numbers cannot drift), a layer
  ladder (`--z-drawer` < `--z-dialog` < `--z-menu` < `--z-select`),
  `--sheet-max` (72dvh, the inspector sheet's highest reach, which the
  toasts stand above while it is open, capped to the room above and below
  the status bar's safe area, scrolling inside it when taller), three
  shadows, `--ease` with `--press`/`--fast`/`--base`/`--slow` for motion
  (and `prefers-reduced-motion`: every loop rests, guarded by
  `lib/motion.test.ts`). How to use all of it — the button families,
  `.on`, fields, rows, cards, badges, dots, the few context rules — is
  `docs/design.md`, the design book (`lib/designDoc.test.ts` checks every
  token and class it names against this stylesheet). Why two of its rules
  are as they are: `.on`, never `.sel`, marks a selected row, tab or split
  pane, since `.sel` is the Select's own class and its height, border,
  padding and type would follow (`features/roster/selected.test.ts`); and
  the fields' one base rule picks the inputs inside `:where()`, so it
  weighs no more than a tag and a place's own rule for its field wins —
  as four `:not()`s it outweighed them all and a field kept a box inside
  a box that drew one.
