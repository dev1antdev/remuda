# web/src/lib

- `web/src/lib/` — what every screen uses and no screen owns, React-free
  but for the hooks: `http.ts` (`check` / `getJSON` / `sendJSON`, every
  request), `query.ts` (`useQuery(fn, deps, {every, enabled, keep})` —
  the one way a screen reads the server: a fetch that follows its inputs,
  polls while enabled and the page is visible — `visibility.ts`:
  this document's, `watchVisibility` for a change, `documentVisible` for what only this document draws, which the Mac app's shut window does not keep visible — and
  reads at once when enabled again (`resumes`, tested: a question card
  back on screen once kept a closed dialog's choices up to ten seconds;
  `useChat` leaves coming on screen to it), drops an answer that
  arrives after the inputs changed; `undefined` from the fetcher means
  unchanged (an ETag 304) and the data stays; `reload`, `fetching`, and
  `mutate` for what the screen already shows ahead of the server — a
  switch flipped, a card dropped), `live.ts` (**the event socket**: one
  `/ws/events` per page, opened by `startLive()` from the roster
  provider, closed while no document of ours is visible and reopened on
  return, else reconnected after `backoffDelay` 1 s → 30 s; `useLive(topic,
  fn)` / `onEvent` hear `roster` and `chat` events, `watchPane(machine,
  pane)` counts a pane's viewers and sends the hub one `{"sub": [...]}`
  frame per tick (`subscriptionFrame`), `useLiveConnected()` is the flag
  the screens slow their polls on — `slowerPoll(every, connected)`: a
  quick poll goes to 10 s, a slow one to 30 s, the old pace comes back
  when the socket is down; `parseEvent` keeps only the two topics;
  tested), `store.ts` (`createStore` over
  `useSyncExternalStore`: `get` / `set` / `subscribe` / `use(select)`),
  `prefs.ts` (`usePref`, localStorage-backed and shared: every hook of a
  key follows a write through any other or through `writePref`, over
  `useSyncExternalStore` — the terminal's tools in the tab strip and the
  lens beside them hold the same keys; a `storage` event from another
  tab drops the cached value and wakes the hooks; `readPref` keeps a stored
  value only in the fallback's shape; a shared key — `syncKeys.ts`,
  `isShared` — also keeps the moment it was set in `remuda.__stamps`, and
  `sharedPrefs` / `applyPref` / `watchWrites` are what the settings sync
  works with; `isTouch`), `media.ts` (`useMedia`:
  a media query as a hook, for a piece the stylesheet hides that would
  otherwise poll unseen; `COMPACT_QUERY` is the compact layout's query —
  `(max-width: 768px), (pointer: coarse) and (max-height: 500px) and (max-width: 960px)`
  — and `PHONE_QUERY` the 600 px phone rules' (`(max-width: 600px)`: the
  chat's inset, the composer that wraps the mode chip and puts quick
  prompts, the queue and dictation in one ⋯ menu), and `media.test.ts`
  fails if `styles.css` loses either `@media`),
  `viewport.ts` (`keyboardHeight(visual, layoutHeight, editing)`: the
  visual viewport's height only while a field is typed in, the gap is at
  least `KEYBOARD_MIN` 120 and the page is not zoomed; `isEditable` says
  which focused elements ask for a keyboard, tested), `clock.ts` (`useNow`: the time, refreshed every
  so many ms, for a counter on screen), `text.ts` (`errMsg`,
  `basename` / `dirname`, `plural`, `shellQuote`), `pathname.ts` (a path's
  parts the way its machine writes them, tested: `windowsPath` — a drive
  letter, a `\\share`, or backslashes and no slash — `basename` / `dirname`
  by either separator on such a path and by `/` alone on a POSIX one, where
  a backslash is a character of the name, `pathParts`, `joinPath` with the
  folder's own separator, `underFolder` case-blind on Windows, `pathCrumbs`
  from `/` or from a drive; `text.ts` re-exports the two), `time.ts`, `paths.ts`,
  `host.ts` (`copyText`: Clipboard API, else execCommand; `saveText`: a
  file for the browser to keep, `saveBlob` any other — a timelapse's GIF; `openUrl`: a
  new tab — nothing embeds remuda any more, the JetBrains plugin and its
  `window.herdrHost` bridge are gone), `transfer.ts` (`filesFrom`),
  `version.ts` (`newer`), `look.ts` (the text size, the density and the
  monospace font: the pref keys `text.size` / `density` / `font.mono`,
  `TEXT_SCALE`, `textSizeOf` / `densityOf` / `monoOf`, `MONO_FONTS` and
  `monoStack`; `app/theme.ts` puts them on the root as `data-text`,
  `data-density` and `--mono`), `theme.ts` (**the twenty-two themes**, eleven
  dark and eleven light, each a `Palette` in `lib/themes/` — `palette.ts`
  the types (`Swatches`: Catppuccin's 26 named slots, crust … text and
  the fifteen `ACCENTS`; `TerminalColours`), `dark.ts` / `light.ts` the
  data: Catppuccin Frappé, Macchiato, Mocha, Dracula, Nord, Gruvbox Dark,
  Tokyo Night, Rosé Pine, One Dark, Kanagawa, remuda's own Remuda Graphite
  (listed first, the dark default; its own terminal sixteen, bright black overlay1, cursor remuda's orange) and Remuda Daylight
  (listed first among the light, the default, its own terminal sixteen); Catppuccin Latte,
  Solarized Light, Gruvbox Light, Rosé Pine Dawn, Tokyo Night Day, GitHub
  Light, One Light, Everforest Light, Ayu Light, Flexoki Light — each
  palette's official values, its background and foreground ramp as the
  neutrals, its own hues as the accents (a blend of two where it has
  fewer), its ports' terminal sixteen and cursor where it has them; the
  few colours moved for reading say so beside the swatches; a flavour
  is a theme's id — `FLAVORS`, `FLAVOR_NAMES`, `DARK_FLAVORS` /
  `LIGHT_FLAVORS`, `isFlavor`, `resolveTheme` / `resolveFlavor(pref,
  dark, light, systemLight)` / `themeOf` (its side), the pref readers
  `themePrefOf` / `darkFlavorOf` / `lightFlavorOf` (an unknown or other
  side's id reads as Graphite / Daylight, so the values from before —
  frappe, macchiato, mocha, latte — still read) / `accentOf`, `themeChoiceName`,
  `ansiPalette` (the theme's own sixteen, else Catppuccin's mapping from
  the slots; the page's text and base as ink and paper) / `terminalTheme`
  (its own cursor, else rosewater) / `pageColor`, `contrast` (WCAG's
  ratio, of two six-digit hex colours or unrounded channels — a
  translucent layer composed over another); its test reads `styles.css` so the `--ctp-*` blocks never drift
  from the swatches and holds **every theme to the bar**: text at 7:1 on
  the base and the mantle, subtext0 at 4.5:1 and the raw overlay1 at 3:1 on the
  base, the ink on every accent at 4.5:1),
  `perf.ts` (`watchStalls`: the browser's long
  tasks from 250 ms up, each reported with where the page was;
  `stallWords`, `toastDue` tested), `i18n.ts` (**the page's language**,
  tested: `t(text, vars)` looks the English string itself up in the
  dictionary of the language set — `lib/i18n/ru.ts`, joined from the
  area files under `lib/i18n/ru/`, English → Russian, or a three-form
  table for a counted phrase — and answers the English when there is no
  entry, so a string nobody translated shows no gap; `{name}` slots
  filled from `vars`, `tn(n, one, many)` the counted pair in English and
  the form table under the plural key elsewhere (`text.ts`'s `plural`
  goes through it), `tc(context, text)` the entry under `context|text`
  when a narrow place needs a shorter word, else `t(text)`, `english`
  the key a translated string came from,
  `pluralIndex` the one / few / many rule by CLDR — a
  fraction is CLDR's other, the few form in Russian ("1,5 файла") and
  the plural in English, tested against `Intl.PluralRules` — `setLang` /
  `currentLang` module state read at every call so a pure module's words
  follow too, `locale()` for the Intl formats in `time.ts`, `languageOf`
  resolving the pref `lang` — system / en / ru, on the sync allow-list —
  against the browser's languages; `app/lang.ts` is main.tsx's first
  import, so every table a module builds at load is already in the
  language, and `setLangPref` writes the pref and reloads the page, since
  those tables, the terminal engines and the pure modules could not be
  re-rendered into another language; the row Language of Settings › General and the
  palette's "Language: English" / "Язык: Русский"; the keys are the
  English strings in `t("…")` across the components — JSX text, the
  attributes a person reads, the props of menus, palette rows and the
  keys sheet, a file with a local `t` imports it as `tr` — and
  `web/scripts/strings.mjs` lists what is still outside `t()` (or `--keys`
  every key, `--wrap` wraps the plain cases); `lib/i18n/areas.test.ts`
  fails on an area file left out of `ru.ts` and on one English string
  given two different Russian words in two area files (the later spread
  would win silently): one translation must fit every place the string is
  used, and a place that needs its own word gets it through `tc` (the
  Git lens's `git|…`, Broadcast's `pick|None`); `lib/i18n/keys.test.ts`
  fails on a Russian entry no source reaches (a key the calls name, its
  English quoted in the code, a `tc` context fed at runtime, or one of
  the builders: `accentName`, `plural`, Hunk's above/below) and on a
  `t`/`tn`/`tc` key with no Russian entry, but for its documented
  `ENGLISH` allow-list (product, model and key names, a flag, a command,
  git's Fetch/Pull/Push, "Language: English"); the server's words — pushes,
  the feed, the recap Markdown, the MCP answers — and the
  agents' own prompts stay English), `highlight.ts` (**the syntax
  highlighter**, dependency-free and tested: `tokenize(text, lang)` is one
  hand-written scanner driven by a table per language — comments,
  strings with their escapes and prefixes, numbers, keywords, builtins,
  constants, types, a function before `(`, operators, punctuation — with
  scanners of their own for yaml, markup (html/xml/svg, a `<script>` or
  `<style>` body in its language), diff and markdown (a fence in its own
  language); go, ts/js, python, shell, json, yaml, toml, ini, css, rust,
  sql, make, dockerfile; `langOf` maps a fence's info string or a file
  name to one of them, `""` otherwise — `go.mod`, `.gitignore`, LICENSE
  stay plain; `highlightLines` cuts the tokens at newlines so a block
  comment keeps its kind on every line; `splitTokens` cuts a line's
  tokens at two offsets for a mark laid over them; linear in the text's
  length — no regex runs from inside a token or over the rest of a line
  at every scalar: a yaml key (`yamlKeyAt`) and a make target
  (`makeTarget`) are one pass each, fuzzed against the regexes they
  replaced, and the markdown line's searches ahead for `](` and a run of
  backticks remember what they found (a 150 KB yaml flow sequence took
  five seconds) — and a text past
  `MAX_HIGHLIGHT` (200 KB) comes back plain; the colours are
  `.hl-<kind>` at the end of styles.css, each kind wearing its slot's
  code ink (`--ctp-<slot>-code`, `legible.ts`) with the flavour's
  `--ctp-*` as fallback, Catppuccin's own mapping: keywords mauve,
  strings green, numbers and
  constants peach, comments overlay, functions and tags blue, types and
  attributes yellow, builtins red, operators sky, keys lavender,
  punctuation overlay2).

- `web/src/lib/legible.ts` — **legible colours**, worked out once per
  theme and put on every document of the page as
  `<style id="remuda-legible">` by `app/theme.ts` (`dressLegible`)
  before the first render (tested on every theme). Its first line is the
  theme's readable inks (`inkRules(flavor)`): each of the fourteen accent
  slots, `subtext0` and `overlay1` moved toward black on a light theme and white on a
  dark one — the dim and the faint text toward the theme's `text` — in twentieths
  until it reads at `INK_FLOOR` 4.5 against `inkGrounds` (the base, the
  raised surface, the field's well, a hover tint of the ink over the
  first two and, for a slot, its own 18 % soft fill over the base and the
  raised surface; the faint text's `faintGrounds` are the base, the raised
  surface and the field's well alone); `readable` does the move on any list of grounds,
  `inks` returns the sixteen values and `inkGrounds` the grounds, which
  mirror the shares of `styles.css` (`lib/contrast.test.ts` reads the
  sheet so they cannot drift, and checks every component's ink on its
  real composited grounds). Its second line is the theme's **code
  inks** (`codeRules(flavor)`): `--ctp-<slot>-code` for every slot a
  token kind wears (`TOKEN_SLOTS`, which lists every `TokenKind` but
  `plain`), each moved in twentieths toward black on a light theme and
  white on a dark one until it reads at `CODE_TARGET` — `INK_FLOOR` plus
  a hundredth, room for the browser's own rounding of a composed layer —
  on `codeSurfaces` (the base, the mantle, the overlay: white on a light
  theme, the mantle on a dark one); `.hl-<kind>` wears it with the bare
  slot as fallback, and the sheet declares no code ink itself. After it,
  `legibleRules(flavor)` is the **colours on tinted code rows**:
  `CODE_ROWS` (a diff's added and removed rows, a secret-flagged row and
  its added form, a jump-to-line row, the file viewer's added and changed
  lines), each with its tint and share, its own ink and its mark's
  colour; `rowGrounds` composes the tint over every code surface with
  `layer` (unrounded, as the browser draws a translucent layer),
  `markGrounds` the mark over that at `MARK_SHARE` (28 % dark, 50 %
  light, `--ctp-diff-mark`), and the row's ink, every token kind and
  both again inside the changed words' mark are moved by `readable` to
  `CODE_TARGET` toward black or white. A rule is written for every row,
  level and kind, moved or not, so a row nested in another (a secret
  added line inside an added one) outweighs the outer row's; `legibleFor`
  keeps each theme's.

- `web/src/lib/paths.ts` — `findPaths` / `findUrls`, shared by the terminal link
  provider (`terminal/engine/links.ts`, which reads its row cell by cell — a
  wide character or a surrogate pair before or inside a link leaves the
  underline on the link's own cells — and joins a row the terminal
  soft-wrapped with its continuation rows, so a link broken at the wrap is
  one; tested) and the chat linkifier; keeps a
  `:line` suffix, drops trailing punctuation, never a path inside a URL.
  On a Windows machine's pane (`findPaths(text, true)`; the Markdown hears
  it through the `WindowsPaths` context of `ui/Markdown.tsx`, which
  `PaneArea` sets from the roster's `os`) a path may also
  start at a drive (`C:\Users\me\Form1.cs:12`, `C:/work/x.cs`) or go by
  backslashes (`src\App.xaml.cs`), those alternatives tried first; a POSIX
  pane's text reads as it always did.
  A link needs a name a file would have — a dotfile (`.env`, `.gitignore`;
  the dot kept on `.mcp.json`) or a name with an extension, in any
  alphabet — so a folder (`internal/server`) or a slashed phrase
  (`Approve/Reject`) is none. Every alternative of `PATH_RE` starts only
  where a token starts (a lookbehind), so a line costs its length: tried
  from every position inside a long token, the greedy segments cost its
  square, and a CSV row with base64 blobs pasted into one agent's chat
  froze the whole page for a minute at every render of that turn
  (`paths.test.ts` keeps the bound).
  **File links only in an agent's pane** (`agent` prop); URLs everywhere,
  but Cmd/Ctrl+click in a shell pane — its clicks belong to the app. URLs
  open through `openUrl` in `host.ts` (host bridge, else a new tab).

- `web/src/lib/shell.ts` — **the Mac app's bridge** (tested). The app
  announces itself as `window.remudaShell = {native: true, version}`
  before the page loads; `inShell()` reads that flag, `tellShell(message)`
  posts to `window.webkit.messageHandlers.remuda` and never throws,
  `handShell(handlers)` hangs the page's functions on the same object.
  Messages out: `{type: "ready", version, machine}` once the first roster
  is in (the server's version, the local machine's label); `{type:
  "badge", count, tone}` from `useBadge` whenever its reading changes
  (red | amber | green | null; the wire names on purpose, the same
  meanings as before); `{type: "menu", rows, working, idle}`
  from `app/useShellFeed.ts` whenever it changes — `app/shellFeed.ts`
  (`shellRows`, `sameFeed`, `modeOf`, tested) lists every agent that
  `needsMe` on a connected machine in the sidebar's order, at most
  `MAX_ROWS` 12, as `{machine, machineLabel, pane, workspace, title,
  said, tone, state}` (`tone` maps `question` → red, `note` → amber,
  `done` → green; `said` is "waiting for an answer" for a question,
  the watchdog's note for a note, else the first line of the last
  answer) and counts the rest as working or idle; `{type: "alerts",
  prefs}` (`tellAppPrefs` in `features/alerts/prefs.ts`, tested) on every
  load and every change in the alerts panel — the app's socket device on
  the server goes by the switches and quiet hours set there, as a browser
  by its subscription's. Functions in, defined
  by Shell.tsx beside the service worker's messages: `select(machine,
  pane)` opens the pane on its chat, `openPanel(name)` a panel `panelOf`
  knows, `openMode(name)` a mode (`agents` is the first), `alert` is
  reserved. Inside the app the alerts panel says notifications come
  through the Mac app instead of the Web Push block. Inside the app the page counts as visible always (`pageVisible` in `lib/visibility.ts`, tested): the menu bar and the Dock badge are drawn from its roster while the window is hidden, where WebKit would otherwise stop the polls. The app names itself in its user agent (`remuda-mac/<version>`), so its device reads "remuda on macOS" (`auth.DeviceName`).
