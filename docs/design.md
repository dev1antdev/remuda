# remuda's design book

How the page looks and speaks, as rules for whoever changes it — an agent or a person. The values live in
`web/src/styles.css` and the shared pieces in `web/src/ui/`; this file names them and says how to use them. Read it
before changing anything a person sees. `web/src/lib/designDoc.test.ts` checks that every custom property and class
named here exists in the stylesheet, so a rename that forgets this file fails the tests.

**When the design changes, this book changes in the same commit.** A new, renamed or removed token, a new component
or family or variant, a new rule of words, layout, icons or access — update the matching section here, so the book
always says what the code does. Where the code and the book disagree, the code is right and the book is fixed.

remuda is a working tool open all day on a desk and a phone: quiet, dense, driven from the keyboard. Colour comes from
the theme and one accent; what needs the person — an agent asking, something blocked, work done — is the only thing
that stands out.

## Words

- Say what changes for the person, not how it works: "Alerts", not "webhook config"; "Restart Claude Code on its
  session…", not "restart the process".
- A button says exactly what it does, with a verb: "Commit staged", "Push without hooks", "Resume all", "Wake up". One
  that opens a dialog ends in "…": "Scan a folder…", "Commit anyway…".
- A toast says what came of it: "Committed 4728a00c: …", "Link copied". No "successfully", no "please".
- An error says what went wrong and what to do, in git's or the core's own words when there are some. No apologies, no
  "something went wrong".
- A confirm names what is lost or rewritten, and its button repeats the act ("Discard", "Commit anyway"), never "OK".
- Sentence case everywhere. No exclamation marks, no emoji.
- Every time through `lib/time.ts`, every count through `plural` / `tn`. Strings are English in `t()` / `tn()`; the
  Russian lives in `lib/i18n/ru*.ts`, a counted word with its three forms. A label too long for its narrow place in a
  language gets a short one through `tc(context, …)` (the Git lens's `git|…`, the timeline's `timeline|…`);
  `lib/i18n/keys.test.ts` fails on a `t()` string with no Russian entry and on a Russian entry nothing uses.
- A name of a machine, folder or path goes through the screen-sharing mode, which can swap it for a neutral one.

## Colour

- Twenty-two themes, eleven dark and eleven light, each in Catppuccin's 26 named slots (`--ctp-base`, `--ctp-text`, …); remuda's own
  Remuda Daylight by day and Remuda Graphite by night unless the person picks others (a stored pick always wins). One of fifteen
  named colours is the accent — `remuda`, the orange, unless picked, with the fourteen named colours beside it. Graphite and
  Daylight set their own field (`--ctp-field`, `--ctp-input`) and a solid hover (`--ctp-hover`, behind `--bg-hover`); the other
  twenty keep the ink-tint hover.
- **Write with the semantic tokens, never a slot or a literal colour:**
  - surfaces: `--bg` (the page), `--bg-raised` (sidebar, heads, cards, dialogs), `--bg-field` (a text field's well),
    `--bg-active` (selected), `--bg-hover` (under the pointer), `--bg-quiet` / `--bg-quiet-hover` (a quiet button),
    `--bg-glass` over `--glass` for anything floating (menu, popover, tip, toast, a Select's list);
  - ink: `--fg` (body text), `--fg-dim` (secondary, metadata — worked out per theme to read at 4.5:1 on `--bg`,
    `--bg-raised`, the field's well and a hover tint), `--fg-faint` (the quietest text: hints, placeholders, times,
    counts and glyphs — worked out per theme to read at 4.5:1 on `--bg`, `--bg-raised` and the field's well, but not on
    a hover tint, so it stays a step under `--fg-dim`; a faint word that must stay readable under the pointer wears
    `--fg-dim`);
  - hairlines: `--line`, `--line-strong`, `--line-hover` — the ink at 9, 15 and 26 %, as quiet on a raised surface as on
    the base; never a solid grey border.
- **The accent** `--accent` marks the primary button, focus and the selected. Text on it is `--on-accent`, the ink
  that holds 4.5:1 for that colour in that theme; never a literal white.
- **Status colours keep one meaning each:** `--red` blocked (a watchdog note, a plan-limit stop), failed,
  dangerous, removed lines; `--green` done, added lines; `--amber` an agent waiting on the person (a question
  open), a warning (`--on-amber` on it); `--blue` an agent at work, information, links, thinking; `--violet`
  another agent's words. Each has a soft fill (`--accent-soft`, `--green-soft`, `--amber-soft`,
  `--blue-soft`, `--red-soft`) for a badge or a tone, and some a ring (`--accent-ring`, `--green-ring`, `--amber-ring`,
  `--red-ring`). A status always carries a word or an icon too, never colour alone.
- **A status or the accent as words wears its ink, never the colour itself:** `--red-ink`, `--amber-ink`,
  `--green-ink`, `--blue-ink`, `--violet-ink`, `--accent-ink` are worked out per theme by `lib/legible.ts` as
  `--ctp-<slot>-ink` and put on the page before the first render, moved toward black on a light theme and white on a
  dark one until the word reads at 4.5:1 on `--bg`, `--bg-raised`, the field's well, a hover tint and its own soft
  fill. Every `color:` of a status or the accent uses the ink; the bare colour is for fills, rings, bars, borders and
  icons.
- **Code wears the theme's code inks:** `--ctp-<slot>-code` is each syntax slot moved toward black on a light theme
  and white on a dark one until it reads at 4.5:1 on `--bg`, `--bg-raised` and `--bg-overlay` (`lib/legible.ts`,
  put on the page before the first render; the bare slot is the fallback). A tinted code row's own ink, its tokens
  and the changed words are lifted the same way to 4.5:1 on what is really behind them; the changed words' mark is
  `--ctp-diff-mark` of the row's colour, 28 % on a dark theme and 50 % on a light one. Line numbers and git's sign
  column stay faint.
- A slot is used directly only where the colour is the meaning: the timeline's event kinds, the accent picker. A
  vendor's hue (`ui/brand.ts`) is never green or red — those mean done and blocked.
- A rule a light theme changes keys on `data-theme="light"`, never on one theme.

## Type

- One bundled interface font, IBM Plex Sans (400, 500 and 600; Latin-1 and Cyrillic, `web/public/fonts/`, SIL OFL, served from the binary and
  never fetched), then the system stack as `--sans`; a character outside those subsets falls back to the system font. Code,
  the terminal and paths keep `--mono`. Numbers are tabular everywhere, so counters and columns never jump.
- Sizes only from the scale, never a literal px nor a calc of pixels: `--fs-10`, `--fs-11` (badges, rail labels),
  `--fs-12` (rows, metadata — the most used), `--fs-13`, `--fs-13-5` (body), `--fs-14`, `--fs-15`, `--fs-16`,
  `--fs-18`, `--fs-20`. Each is multiplied by the person's text size (`--text-scale`), so a literal size would not
  follow it.
- What a size is for is a role over the steps — write the role where one fits, a step otherwise: `--fs-title` 20
  (a place's title: a Settings section, the Jira list, an issue), `--fs-section` 16 (a dialog's or a panel's title),
  `--fs-chat` 15, 16 under a finger (the conversation's text and the composer), `--fs-control` 14 (buttons, fields,
  menu items, segmented switches), `--fs-meta` 12 (hints, tips, a turn's foot), `--fs-code` 13 (code blocks, diffs,
  inline code).
- Headings weigh 600 with `letter-spacing: -0.01em`; body is 1.45, an agent's Markdown (`.md`) 1.55. In Markdown h1
  is 18, h2 16 and h3 to h6 the text's own size.
- Code, commands, paths and hashes wear `--mono`: the system's monospace or the one the person picked, the same stack
  the terminal gets.

## Size, shape, depth, motion

- Controls: `--ctl-lg` 36, `--ctl` 32 (a button, a field, a Select), `--ctl-sm` 28, `--ctl-xs` 24. They grow with the
  text size and an eighth under a finger (`--ctl-touch`); never set a control's height in px.
- Targets: `--ctl-tap` 44 and `--ctl-tap-min` 24, fixed CSS px (a finger's target is measured in CSS px). Under a
  finger the composer's controls — Attach, the ⋯ menu or ⚡, Stop and Send — are `--ctl-tap` square (Stop to Send at
  least `--sp-12` apart); a control in the tab
  strip reaches `--ctl-tap` tall through its hit area, never by growing the bar; an inline control's hit area is at
  least `--ctl-tap-min` square, never overlapping a neighbour's. The compact header's `.burger`, bell, tools menu
  (`.tools-btn`) and `.agent-picker` are `--ctl-tap`; a lens button reaches `--ctl-tap` tall through its hit area.
- Space: `--sp-4`, `--sp-8`, `--sp-12`, `--sp-16`, `--sp-20`, `--sp-24`, `--sp-32`, `--sp-48`. A padding, a gap or a
  margin between blocks takes a step; a control's own gap between an icon and its word and the 1–3 px offsets stay
  literal. The steps do not follow the text size — density has its own knobs — and an off-scale value goes to the
  nearest step: a tie rounds up inside a surface (a dialog, a toast, a tip, a notice, an empty state) and down inside
  a control, a row, a menu or a bar. A radius nested in a padded container is the container's minus the padding.
- Density: `--row-h`, `--row-pad-y`, `--tab-h`, `--task-row-h`, `--gap-row`. Compact tightens them, with
  a mouse on a screen wider than 920 px only.
- Radii only from the scale: `--r-xs` 5 (badges, counts, keys, a segment of a switch), `--r-sm` 8 (rows, menu
  items), `--r-md` 8 (buttons, fields, tabs — the default), `--r-lg` 12 (cards, menus, popovers, toasts), `--r-xl` 16
  (dialogs, the composer, a message bubble).
- Depth: `--shadow-sm` (a filled button), `--shadow-md` (anything floating), `--shadow-lg` (dialogs, drawers);
  `--inset-top` is the sheen on a filled button, `--inset-well` a recessed well. Layers climb `--z-drawer` <
  `--z-dialog` < `--z-menu` < `--z-select`. Toasts sit on `--z-menu`, above every dialog, since a toast can rise
  from inside one; while the inspector's bottom sheet is open they stand above its highest reach, `--sheet-max`
  (72dvh) plus `--sp-8`, never cover it, and are capped to the room above, stopping below a phone's status bar
  (`calc(100dvh - var(--sheet-max) - var(--sp-16) - env(safe-area-inset-top))`), scrolling inside it when taller.
- Motion: `--ease` (a strong ease-out, `cubic-bezier(0.23, 1, 0.32, 1)`) with one of four durations — `--press` (100 ms, a button's press), `--fast` (120 ms, hover, a tab,
  a menu, a popover, a tip, a Select's list), `--base` (180 ms, a disclosure, a dialog and its scrim, the file viewer)
  or `--slow` (220 ms, a drawer, a toast) — never a literal duration. Motion moves opacity and transform only; colours,
  borders and shadows change in place, and nothing changes a width, a height or a position, so nothing moves under the
  pointer and the terminal never refits mid-animation. A floating surface grows out of the button it hangs from; a
  toast slides in from its corner. A loop runs only for something under way — a spinner, the braille working mark, an
  alert's pulse, a working dot, the microphone, a loading shimmer — never as decoration. `prefers-reduced-motion` stills it all: transitions and entries settle at once, every loop
  rests (a spinner's glyph, the braille mark's first frame, a steady "?"), the shimmer is a quiet fill, a found turn a
  still ring, and the words beside carry the progress.

## Layout

- **The rail** down the left: the places (Agents, Review, Fleet, then Jira — while a site is set — and Code), then the
  floating Shell and Settings under a hairline; each an icon on a pill with its name under it, whole. Usage, the
  Automations, the Repositories, the Server and the cockpit's other settings live inside Settings, not as places of
  their own. At 920 px and below it lies along the bottom: Agents, Review, Fleet and More, where Jira, Code, the Shell
  and Settings wait.
- **The Fleet place** (`.fleet`, `features/fleet/`) is a title and one dim sentence (`.fleet-title`) with Update
  everywhere… and Add a PC… beside them (`.fleet-head-actions`), a notice (`.fleet-release`) while a newer remuda is
  out, a grid of machine cards (`.fleet-cards`: `repeat(auto-fill, minmax(min(100%, 300px), 1fr))`), then Fleet setup
  (`.fleet-setup`), the table of how every machine is set up, as the page's second section — never a dialog. A card
  (`.fleet-card`, one surface on `--bg-raised` with a `--line-strong` border) is a head — the state dot
  (`.machine-state`), the name (`.fleet-card-name`), the state in words and the `⋯` menu — then the system, the bars
  (`.fleet-bar`: a label, a number and a 4 px `.fleet-bar-track`, `.is-amber` and `.is-red` at 80 % and 100 %,
  the usage pill's thresholds, the numbers in the ink and never colour alone), Agents running, the update line (`.fleet-update-line`,
  amber or red when a concern stands) and the one button (`Update…` filled, Check for updates, Reconnect), and under
  it two folds (`.fleet-fold`): Workspaces by memory with Sleep and Wake, and Other processes, each read only while
  open. A machine that does not answer is grey (`.is-away`) and says since when it was read and that its agents keep
  running. A viewer link's cards are drawn from the roster alone — the vitals' load and disk, no fold, no button, no
  Fleet setup.
- **The sidebar is the herd** (`.sidebar`, `features/roster/Herd*.tsx`): every agent on every machine in one list,
  304 px wide by default (a width the person saved is kept). Its head (`.herd-head`) is the title "Herd" (`.herd-name`)
  over one dim line (`.herd-summary`: "5 agents · 2 need you", the second part in `--amber-ink`; the line keeps its
  room while empty) and the one + `Menu` — a workspace on a machine, a recipe, a scene, a PC, Message several agents…,
  Sidebar settings…. Under it the `.sidebar-find` button opens the command palette ("Find an agent"), showing its
  shortcut where there is a mouse, and the grouping switch (`.herd-switch` on `.fv-tabs`, two buttons with
  `aria-pressed`: By attention, the default, and By project; the pref `sidebar.group`). **By attention** lists the
  groups that are not empty, always in this order, over every machine: Needs you, Working, Ready, Resting
  (`.herd-group`, its head `.herd-group-head` a name and a `.badge.quiet` count, Needs you in `--amber-ink`).
  **By project** is one group per machine and folder, the liveliest first, its head a `FolderIcon`, the name, the
  machine dim at the right only while the roster has several, and the project's ⋯ with Change icon… and the
  folder's other actions. Inside a group the pinned agents come first, then a wait oldest first, else the latest
  activity. The foot (`.herd-foot`, sticky to the bottom) says how many machines there are and how many are away,
  and its Fleet link opens the Fleet place — for a viewer too. The sidebar is a container of its own (`sidebar`):
  a content box under 280 px draws the narrow herd (REM-74), where the shortcut hint, the machine in a row's state
  line and in a project head step aside, the tile shrinks and the gaps tighten — while the datum, the ⋯ and every
  state word stay whole. A platform with a wider scrollbar enters the narrow form a little sooner.
- **A pane's header** at a desk is `[tile][title over its dim line, takes the slack][sharing][usage pill][activity][panel toggle]`: the tile (`.title-tile`, a `.herd-tile` with the agent's `Logo`, a terminal for a shell) and the pane's own words (`.title-pane`) over `.title-sub`, one `--fs-meta` line of the agent's name, the project (`.title-name`, with its folder icon), the branch and the machine (`.title-machine`, only while the roster has several); the header is 56 px tall there, and there is no Search button (⌘K is the palette), no theme toggle and no status bar anywhere. The
  `.panel-toggle` (a `panel-right` `.icon-btn.bell` with its `Tip`, an `aria-label` "Details" and `aria-pressed` while the
  details panel is open) keeping its room unseen on a shell's pane (`.panel-toggle.is-vacant`);
  The branch sits in `.title-branch` (a `/`, `git-branch` and the name, dim,
  giving way before the project) and is absent while screen sharing hides the folder or outside a checkout. Under
  920 px it is `[title — takes the slack][usage pill + lens switch][activity][search]`, the title's `.title-agent`
  naming the pane's words, and on the compact layout below it is a phone's two-row header. The lens switch has one
  home: the header's `.lenses` under 920 px and on the compact layout, the tab strip's tools slot at a desk
  (`NARROW_QUERY` and `COMPACT_QUERY` in `lib/media.ts`; a compact landscape phone keeps it in the header too).
  **The usage pill** (`features/usage/UsagePill.tsx`) is there for every agent pane: its bar and `.usage-pill-ctx`
  number (with its per cent sign at every width) wear the context's own tone (`is-amber` from 70 %, `is-red` from
  90 %), and a separate `.usage-pill-mark` carries a plan window, spend limit or covering budget at 80 % or more
  (`is-amber` / `is-red`). At a desk the marker shows its few characters and the pill its cost ("≈ $4.20"); where
  the lens switch shares the header's row (under 920 px and a phone on its side) the cost hides and the marker is an
  icon-only tinted chip, whose room is kept while empty on the compact layout (`.usage-pill-mark.is-empty`). On the
  compact layout the figure (`.usage-pill-num`) also keeps the room of "100%" while the room lasts, so no context
  value or warning moves the lenses. Under 480 px only the bar gives way so the four lenses still fit beside it in a
  long language. The pill has no `title`: its `aria-label` speaks all of it, and a press opens the usage summary
  (below). A shell has no pill, and a viewer link's transcript none.
- **The state band** (`.band`, `app/StateBand.tsx` over `app/band.ts`) stands over the tab strip of an agent's pane on
  every lens, one at a time, and says what needs the person: a decision (amber: the agent asks permission or a
  question, with the command the dialog names in `.band-command`, or the watchdog's note, with Open the terminal), a
  plan-limit stop (red: Continue after the reset, or Call it off once booked), a finish (green: when, how many files
  wait for review, Open the pull request and Review changes — the latter left out on the Changes lens); none while the
  agent works or idles, and none for a shell or a transcript on its own. It is a `role="region"` with a visible focus
  ring (`tabIndex="-1"`), tinted as a tone `Notice` is (`--amber`, `--red` or `--green` 18 % into `--bg-raised`) with
  its title in the tone's ink and its words in `--fg`. An asking band offers one `.btn` per choice of the dialog, the
  first `.btn.primary` only when it is the one-time yes, then Esc (`PromptKeys` when the dialog cannot be read) —
  **only while the core says the pane waits on it**; a radar that still says blocked while the pane does not wait
  shows words alone. **Alt+A** focuses the region (never a button); inside it the digits 1–9 press that choice and
  Esc sends the dialog's Esc; Enter and Space do nothing. A viewer link reads the words and presses nothing; the
  screen-sharing mode shows neutral words with no command and no button. Nothing in the bar moves: it appears and
  goes as the state does, in the pane's own flow above the strip.
- **A pane's tab strip** at a desk is `[tabs…][+][Find | key bar][Run][Chat|Terminal|Changes|Git][View]`. The
  right group `[lens switch][View]` is anchored right; the lens's own controls, the find bar and Run grow
  leftwards into the tabs' slack, so nothing after the tabs moves when a lens, count or shell/agent changes. The
  strip is a container (`tabs`): at a desk only (`min-width: 921px`), when the strip is narrower than 1090 px the
  lens buttons take `--fs-meta` with `--sp-8` padding, Run goes without its word (an icon with its `aria-label`, as
  under a finger) and the find field is 96 px; under 820 px the tabs take a line of their own and the tools sit
  right-aligned beneath them; under 620 px View stands as an icon named by `aria-label` and `Tip`. The
  lens buttons keep equal room in the header; a lens that cannot open is disabled, not removed; a shell keeps the
  switch's room unseen (`.lens-switch.is-vacant`).
- **The compact layout** (`COMPACT_QUERY`, lib/media.ts; a phone in portrait or on its side) has a header of two rows
  over the content: `[burger][.agent-picker][sharing chip][activity][⋯ .tools-btn]` and `[usage pill][lens switch]`.
  The picker is two lines — the pane on screen by its logo and words (`.picker-target`, `.title-agent`) over the
  workspace's folder, the machine before it on a remote one (`.picker-place`, `.title-name`) — and opens a menu led
  by that place's whole words, of the workspace's tabs and split panes with the tab actions — the tab strip and the
  split-pane row are not rendered there, other workspaces are behind the burger. Where another tab of the workspace
  shares the words' beginning, the words split into the `.title-agent-head` that gives way first and the
  `.title-agent-tail` that differs and stays whole while the row has room. The tools menu holds search, the lens's find
  (opened as `.find-row` under the header while on), the run actions, the lens's View rows and the page's; a viewer
  keeps only the page's rows and the sharing mode. A dot on the picker says another pane of the workspace needs the
  person. On a short touch screen the keyboard in the composer hides the lens row, as it hides the rail.
- **Nothing in a bar moves when state changes.** Reserve the room a count or a second button will need (the Changes
  count keeps it while empty, `.lens-badge.empty`; the usage pill's marker keeps its icon's room on the compact layout
  while nothing is marked, `.usage-pill-mark.is-empty`, and its figure the room of "100%" while it lasts,
  `.usage-pill-num`). Transient status — offline, a new version, "Copied", an error — is
  a toast in the bottom corner, never a pill in a bar.
- The tab strip has one tools slot: the lens's own controls, Run at a desk, the lens switch or the fold of the find bar, and the
  **View** menu; the details panel's toggle is the header's `.panel-toggle`. Never a row of icons in the header.
- **Full screen** keeps the store's one `full` state: the header, the sidebar, the files rail, the resizers go and the
  state band and the tab strip stay. The chord ⌘⇧↵ on a Mac, Ctrl+Shift+↵ elsewhere, toggles it from anywhere —
  the terminal and the composer included, caught before them and always consumed — never over an open dialog, panel,
  confirm, file viewer or menu; Esc leaves an Esc nothing else took. While on, `FullTools` (`.full-tools`) stands
  first in the tab strip's tools where the strip is drawn, growing leftwards into the tabs' slack so nothing after
  the tabs moves; on the compact layout, for a transcript on its own and with no pane it stands in a `.full-row` at
  the top of the pane area instead (its buttons reach `--ctl-tap` under a finger). It holds the `.full-needs`
  indicator — the mark of the most pressing need and the count of the other agents that need the person, never a
  name; a count of zero keeps its room unseen (`.is-vacant`); pressed it opens the next as Alt+N and stays in full
  screen, and a polite live region says the count — and the `.full-leave` Leave button, whose words hide on a
  narrow desk strip while its `aria-label` and `Tip` keep naming it.
- **The inspector**, the details panel, beside the lenses is one contextual area. With no saved `footprint` pref it is
  open while Agents mode shows an agent pane on a desk wider than 980 px (`WIDE_DESK_QUERY`, `app/useRail.ts`) and
  closed elsewhere; what the person chose with the header's `.panel-toggle` (or the palette's rail command) is saved and
  wins, after a reload too; the toggle keeps the tab last shown. The View menu's Files… row and the palette's rail command open it on Project; every Prompts switch opens
  it on the Prompts tab (a transcript on its own has that tab alone). Its tabs (`.footprint-tabs [data-tab]`, a
  `tablist`: one Tab stop on the shown tab, ← → round and round, Home and End) are Overview, Agent, Project and
  Prompts, Prompts disabled while the chat is off screen; its head carries the × (`.footprint-close`). The Overview
  (`.overview`, `.footprint-overview`) is the hover card's sections as labelled facts (`.hc-section`, `.hc-label`,
  `.ov-body`): the branch with its distance from upstream (`.ov-branch`), the pull requests with their checks, the
  issues, the note, the progress lines, the live ports (`.ov-ports`: Preview and Stop, none for a viewer, read every 5 s only while it is on screen), the context and what it cost so far (an
  estimate, never a bill), the subagents at work and the machine — each only when it has a value, never "None". The
  Prompts body `.inspector-prompts` is where the chat draws the prompts list. At 920 px and below no desk rail is
  mounted: the inspector is a bottom sheet (`Dialog` `.inspector-sheet`, `.footprint.is-sheet`), at most `--sheet-max`
  tall, opened only at a press from the View menu's or ⋯'s Files… row — never by a reload, a resize or the sharing
  mode — and closed again when it cannot show. Its tab and its width are per device.
- The tab on screen (`.tab.on`) and the chosen split pane stay in the strip, pinned to its edge (`position: sticky`)
  however the strip scrolls or resizes; every tab is capped to leave a neighbour's slice. On 600 px and below
  (`.composer-actions`) the composer's tools row holds Attach, the ⋯ menu (`ComposerMore`: quick prompts, the queue
  and dictation in one `Menu`), Stop and Send; a Claude Code pane's permission mode chip (`.composer-mode`) shares
  that row while its whole words fit beside them and wraps to a row of its own above when they do not, the hidden
  sizer (`.composer-mode-sizer`, `ModeSizer`) reserving the longest mode's words and a vacant Stop (`.is-vacant`,
  unseen) keeping Stop's room while the agent does not work, so the row breaks the same way whatever the mode, the
  screen read or the turn; the words are never cut. On a short touch screen (`pointer: coarse` and `max-height:
  500px`, the keyboard up or a phone on its side) the chat's notice and progress margins, the denied notice's
  padding, the tools row's block padding and the composer's foot tighten. On the compact layout the second header row
  (`.lenses`) is never wider than the header: the pill keeps its width, the lens switch takes the rest and the four
  lens buttons' 1 px padding makes the row's free space theirs, so the dead space (the badge's extra margin too) goes
  before any word; Chat and Git stay whole and no lens button is narrower than `--ctl-tap-min`. On 384 px and below
  the lens buttons also take `--fs-meta` and the well tightens, so the usage pill and the four lenses fit the row in a
  long language at the larger text size without the page widening and scaling itself out; a `.lens-word` that still
  lacks room ends in an ellipsis, never Chat or Git.
- **The Changes lens** lays its file list beside the selected file's diff on any lens at least 720 px wide — the
  `.review-nav` column at a fixed 300 px with its own scroll, the `.review-detail` beside it scrolling on its own —
  and on a narrower lens shows one column only, the list behind the head's file picker (`Popover`, `.review-picker`,
  under `.review-picker-pick`) and never two columns there whatever `review.split` holds. A file picked from the list
  settles its first change into view: the `.review-detail` alone scrolls the least that shows the first removed and
  added lines whole (`firstChange.ts`, 8 px to spare), nothing focused and the page still, and again as the detail or
  the diff change size until the person touches the detail (`useFirstChange.ts`). A short lens — under 340 px of the
  lens's own height, a phone on its side — wears `.is-short` as well as `.is-narrow`: one column with the picker, and
  the lens itself scrolls as one — head, risk strip, file head and diff, foot — the one place the risk strip scrolls
  with the diff. The head (`.review-head`)
  is one row at every width: what the lens compares — a `Menu` behind `.review-scope-pick` on a wide lens, the
  picker on a narrow one — the counts, the branch, the key hints on a wide lens, and a `⋯` `Menu` (`.review-more`)
  of words for the switches and the folder's actions. The risk strip (`.review-risks`) stands above the diff and
  never scrolls with it: the Claude Code settings warning (`.review-secret`) with its advice folded behind How to
  fix, and one disclosure (`.review-risk-toggle`) each for the collisions and the second opinion, their panels
  (`.review-risk-panel`) closed until asked for; on a narrow lens the collisions and the second opinion share one
  line (the second opinion short as the reviewer's name and its count) and the strip is capped so it scrolls inside
  itself before it takes the diff's room. The foot (`.review-draft-bar`) is a sibling under the split, never an
  overlay: the `.review-progress` count first, then the draft's bar; at the narrowest phone the bar's outer padding
  and the `.review-verdicts` buttons' inner padding and icon gap give way, so both verdict buttons stay on one row
  and never run past the screen or take the diff's room. The selected file's head (`.review-detail-head`)
  names its side and holds the Viewed toggle, the viewer and Code buttons. Above its diff stands one line per
  collision on the file (`.review-file-collision`: `.review-file-collision-row` holding `.review-file-collision-line`
  naming the base's line or range, the base and the peer, and `.review-file-collision-why`, a `.linkish` disclosure
  with `aria-expanded`, reading the landing order in `.review-file-collision-order` under it), and a second
  opinion's comment is one line too:
  the severity chip (`.review-opinion-sev`), the address when it is listed apart (`.review-note-where`), the text
  as a `<details>` (`.review-opinion-text`), ellipsized closed and wrapped whole open, the reviewer's name read
  only by a screen reader, then `.review-opinion-actions` — Add to my review and Dismiss — on the same row, wrapped
  under the text when a screen is too narrow for both; a high comment starts open. The commits since the look are
  one line each (`.review-commit`): the short hash, the subject (`.review-commit-subject`) and `.review-commit-meta`
  — the reviewed tag and the time together; when the subject would get less than 12ch beside them, the meta wraps
  under it as one, to the right, as a second opinion's actions do, and the subject never goes under 8ch. Only the
  subject ends in an ellipsis; the hash, tag and time stay whole. A row
  chosen in the list wears `.on` and its head `aria-current`; a
  viewed row wears `.review-viewed-mark`. A narrow lens wears `.is-narrow` on the lens, whose own width is measured
  (not the window's): there the file head gives its room to the path, the Viewed toggle and the buttons (the side and
  the counts stay in the list behind the picker) and trims the outer padding and gaps so the changed lines sit under
  the risk strip.
- **The Git lens** draws each commit as a 24 px row (`.git-row`): the graph's lanes, then the description, then the date
  and — from 600 px of the lens — the author and the commit. The description (`.git-desc`) is a grid of the refs and the
  subject: the labels (`.git-refs`) take at most half of it, a chip past that shrinking to an ellipsis
  (`.git-label-text`), and the subject keeps the rest. Under 600 px of the lens a row shows only its first label and a
  `.badge.quiet` count of the others (`.git-refs-more`), so the subject stays readable on a phone; every ref is listed
  whole in the commit's details (`.git-meta-ref`), and for the person each opens the menu its label opens. The grid
  takes one Tab stop (the picked commit, else the first), ↑ ↓ Home End pick a commit never the uncommitted row, ↵ or
  Space is a click on the focused row, Esc closes the details, and the picked row stays in the scroller's view. The
  focus ring of a row is drawn inside its edge (`outline-offset: -2px`), as a selected diff line's is.
- Lenses stay mounted once shown; only the one on screen polls. The chat is one centred column of at most 880 px.

## Components

- **Every `<button>` carries exactly one family class:** `.btn` (quiet), `.btn.primary` (the one filled button of a
  surface), `.btn.danger`, `.btn.ghost`, `.icon-btn` (with `.sm` / `.lg`), or `.linkish`. A toggled one wears `.on`;
  so do a selected sidebar row, tab and split pane — never `.sel`, which is the Select's own class.
- A button is styled by its family, not by where it sits. The only context rules are components whose children are
  the component: the segmented controls (`.lens-switch`, `.fv-tabs`), the key bar
  (`.keybar .key`) — its keys in the quiet fill (`--bg-quiet`, hover `--bg-quiet-hover`), `--r-xs`, `--ctl-sm` and
  its second row `--ctl-xs` with a mouse or `--ctl-lg` under a finger, a held modifier in the `.on` look
  (`--accent-soft`, `--accent-ink`). Its keys stand in `.keybar-group` groups divided by a `--line` hairline, a row
  that scrolls fading the end that still holds keys (`data-more`, a `mask-image` `--sp-24` wide), and on a short
  touch screen the bar lies in one line.
- **An icon-only button says what it does through `Tip` and an `aria-label`**, never a `title` alone.
- **A set of actions is a `Menu` with words** (`.menu`, `.menu-item`: an icon, the words, a hint, a shortcut), not a
  row of icons; a row carrying a mark is a checkbox item, its state read aloud; a row may wear an agent's logo
  (`logo`) instead of an icon. A menu fits the screen it opens on: `max-width` is the narrower of 320 px and the
  screen less 8 px either side, so a row's words wrap inside it whole. A panel behind a button is a `Popover`
  (`.popover`), a tooltip a `Tip` (`.tip`).
- **The session's event timeline** over the chat is one row — the Events `.icon-btn` with its `Tip`, the track and the
  prompts switch — and one line of words (`.timeline`, `.timeline-row`, `.timeline-track`, `.timeline-line`). The track
  is one tab stop: ← → Home End pick a stretch, Enter opens its events, Esc clears it; a press or tap picks the nearest
  column within 16 px. Its marks are coloured by kind (`.timeline-mark`), and the lists behind the button and the
  track are a `Popover` of `.linkish.timeline-event` rows, each with an icon and a kind word, so colour is never the
  only cue; the live region says only what a press picked and `.timeline-words` names the hovered stretch.
- **Fields** share one rule — every input, textarea and `.sel`, with `.sm` and `.bare`: the `--bg-field` well, a
  `--line-strong` border, `--r-md`, `--ctl` tall, `--fs-control`; focus is an `--accent-ink` border and a 3 px `--accent-soft`
  ring; placeholders are `--fg-faint`. Every native `<select>` is the `Select` from `ui/Select.tsx`.
- **The Changes lens's controls** follow the families: the scope and file pickers are `.btn`; the `⋯` is an
  `.icon-btn` with a `Tip` and an `aria-label`; the risk disclosures, How to fix and the collision note's Who
  lands first are `.linkish` with `aria-expanded` and `aria-controls`; the Viewed toggle is a `.btn.sm` with
  `aria-pressed`, `.on` while the file
  counts as viewed and aria-disabled for a file unchanged since the last look (its tip says so); a list row's head is
  a button with no chevron (choosing it selects the file; the diff is read in the detail, never unfolded in the row);
  the verdict buttons read "Reject…" and "Approve…" as they open their dialog. The commit split (`.commit-go`,
  `.commit-mode`) wears `.btn.primary` only while it can commit — commit mode, no reason it is off
  (`whyNotCommit`) and not held by the secret check's findings; held, quiet or disabled it is a plain `.btn`, its
  reason the `.commit-hint` under the box.
- **The Jira mode's** head puts the search first (`JiraHead.tsx`): `.jira-search` shares `.issue-search`'s rule (a
  field of the design system's own with its icon, its clear button keeping its room while the search is empty), then
  the Filter button (`.jira-filter-btn`: `.on` and `aria-expanded` while its disclosure is open, the scope in words —
  "My open issues", "Custom JQL", or "Project REM" / "Projects OPS, REM" for a folder's projects — and `.jira-filter-dot`
  for a custom JQL, never colour alone) and Refresh. The
  JQL field (`.jira-filter`, a `.jira-jql` textarea) sits under the head while open, with Reset for a custom JQL or
  a folder's projects (back to the person's own filter first); a failed read is one error `Notice` whose actions
  (`.jira-notice-actions`) are Retry, and Edit filter and
  Reset filter for a custom JQL — never an empty state under it. A row is two lines: `.jira-row-main` (the key chip
  and the summary) over `.jira-row-meta` (status, assignee or "unassigned", type), in every width; the first read is
  `.issue-bone` skeleton rows. The issue panel's foot (`.jira-foot`) is sticky to its bottom, edge to edge, so the
  launch actions stay in view over a long description: "Start in", then `.jira-start-why` as visible text when Start
  agent cannot run (never a tooltip on a disabled button), then the one filled button Start agent (`.jira-start`)
  and a quiet "Send to an agent…" `Menu` (`.jira-send`); Open in Jira is an icon button in the panel's head.
- Rows share a radius, a hover and a focus ring. Cards are `.card`, counts `.badge` (`.quiet`, `--r-xs`) and state
  dots `.dot.dot-<status>` and `.dot.machine-state.is-<state>`. A dim-text badge, count or tag sits on the opaque
  `--bg-input` with an inset `--line`; an accent `.badge` on the accent mixed 18 % into `--bg-raised` — never a
  translucent fill inside a selected row. A tone badge and a tone `Notice` (warn, error, success) mixes its colour
  18 % into `--bg-raised` (opaque), so its words read on the same ground wherever it sits; an ignored file's name
  is `--fg-dim` while its icons fade.
- **Activity rows are an inbox:** an unread row wears `.activity-row.unread` — a heavier title and a dot before it
  (`.activity-title::before`), never colour alone; the dot's room is kept while read so nothing moves, and the
  row's read/unread button sits beside it, visible without hover. The panel stays a `Dialog` and keeps one height
  (`.activity-dialog`), its filter row (`.activity-filter`) pinned while the list scrolls; "Mark all as read"
  stands visibly in its head beside `⋯` (Clear read…), and by the `By agent` choice of the grouping `Select` the
  rows stand under `.activity-group` heads (`AgentGroupHead`: the mark and the workspace name open the pane, the
  unread count and "Mark read" beside it). An empty inbox and a filtered-out list say so through `Empty`.
- **The usage summary** (`.popover.usage-summary`, `features/usage/UsageSummary.tsx`) hangs from the usage pill and
  labels its four sections apart: Context (the pane's model, tokens and share, or why no fill is known), Plan
  limits (each window with its reset and forecast, a spend limit, an account's failure, a stale reading), Budgets
  for the folder (`budgetWords`, missing machines, Add a budget when not a viewer) and Cost ("≈ … API-equivalent",
  said to be an estimate, not a bill); the foot's button opens the usage report.
- **Creation dialogs summarize before they act:** the New worktree dialog's `.nw-confirm` sticks to the foot of the
  modal at every width and reports its height as `--nw-confirm-h` on `.new-worktree` (a `ResizeObserver` in
  `ConfirmBar`), whose `scroll-padding-bottom` is that height plus `--sp-8`, so a field scrolled or focused into
  view stays above it: `.start-summary` (`.start-summary-row` pairs and `.start-summary-effects`, one line each)
  names Project, Branch with its action, Folder and Agent plus the effects the chosen options add, beside Create.
  The dialog's own Options fold (`.start-options-fold`) holds the non-default fields — the worktree's Workspace name
  and the New workspace dialog's Name, the model, extra arguments and prompt — and its collapsed
  `.start-options-toggle` names what is set ("Options · name, model"). Each dialog keeps an error beside its field as
  `.nw-note.is-error`; New workspace's summary is its last form row and is not sticky. The New worktree head holds
  *Project settings…* as an `icon-btn` with its `Tip` and `aria-label`. Its foot also holds the `.check-row` *Create
  more* (off at every opening): ticked, a background create leaves the dialog open with its fields as they stand
  but the Workspace name, which empties so the next worktree follows its branch, and the note refuses the branch just
  sent until it is changed. On a phone (600 px and below) the foot is two rows
  at most — *Create more* and Cancel on the first, Create across the foot on the second with its shortcut cap hidden.
- A place with nothing to show says so through `Empty` (`.empty-state`: an icon on a soft tile, one line, a hint and
  a button where they help): the herd with no workspace on a connected machine and a server with no machine (small, with the
  one action that opens the dialog), the pane area before the roster answers or while offline, the Review place
  (`.queue.is-state`: loading bars, `Can't reach remuda.`, or nothing to review with Go to Agents and a warn notice
  naming machines that aren't connected — never an automatic pick) and Automations (loading, Try again, or New
  automation…, its `.schedules-overview` line naming the next and the latest run). A loading shape wears the one
  shimmer of `.bone` (`.queue-bone` and `.schedule-bone` keep a row's height; `.git-loading-bar`, `.tree-skeleton`
  and `.issue-bone` too), still under reduced motion.
- `Dialog` is the only modal: one scrim, a head with an optional lead control (the Back button on a phone), icon,
  title, controls and ×, Escape, focus in and back out, `#root` inert while open. `FormDialog` and `ConfirmDialog`
  build on it, and the inspector's bottom sheet at 920 px and below (`.modal.inspector-sheet`). A note in place is
  a `Notice` (tones error, success, warn, info, hint); a passing word is a toast. A `Notice` with an action keeps its
  words and the action in `.notice-body`: the action stays on the words' row while they keep 14em beside it, else it
  drops under the words at their left edge, and a long button wraps its own words; the icon and the dismissal keep the
  first row, the dismissal at its end. The display checks hold the words to 10em beside an action (REM-84).
- **Settings** (`.settings-dialog`, `features/settings/SettingsDialog.tsx`) is two panes at a desk, up to 1000 px
  wide: `.settings-side` holds `.settings-find`, the search field (a combobox over `.settings-results`, whose
  `.settings-hit` rows name the setting and where it sits), and `.settings-nav`, the five groups — Interface (this
  device) and Work, Integrations, Monitoring and System (all devices), each `.settings-nav-head` naming its scope
  (`.settings-nav-scope`). The pane carries `.settings-scope` above the section's own heading; the row a search
  opened is marked `.is-found` for a moment and takes the focus. On a phone (`COMPACT_QUERY`) the dialog fills the
  screen and shows one view at a time (its `data-view` says which): the index (search and the groups as full rows
  with `.settings-nav-go`) or a section whose head carries Back, Find and Close (`lead` and `controls` of `Dialog`).
- **Settings › Look** shows the mode as `.look-mode-switch`, a System / Light / Dark radio group on the segmented
  control's well, then `.theme-preview` — a still sample of a chat drawn only from the page's tokens, so it wears
  every theme and accent — then the dark theme, the light theme and the accent as `.look-pick` rows with their
  current choice (`.look-pick-value`) and a gallery (`#look-dark`, `#look-light`, `#look-accent`) opened on demand,
  one at a time.
- **The failed jobs dialog** of a GitLab merge request (`.modal.pr-pipeline`, `features/pr/Pipeline.tsx`) reuses the
  pull request panel's `.pr-group`, `.pr-check-row`, `.pr-check-name` and `.pr-log` rules: each pipeline a
  `.pr-group` with its `.pr-group-head` (its commit's short sha in `--mono`) and its `.pr-group-body`, each job a
  `.pr-check-name` that unfolds to its reason and the end of its log, its icons in the panel's tones (`.is-bad`,
  `.is-good`, `.is-warn`, `.is-dim`).
- **In the chat**, a run of tool calls is one `.tool-card`; once two or more of its calls are settled they fold behind
  one summary line (`.tool-fold`: chevron, count, tools, `.tool-recovered` for the failures a retry fixed, time),
  while calls still running, failures no later identical call fixed and calls with no result stay visible under it.
  Opening the line shows the run as it was, and the person's own choice wins; while the find bar is open every fold
  is open so a search finds the rows. A failed fold's names keep a width of their own on a narrow screen: the
  `.tool-fold` line wraps its recovered failures and time under them rather than squeezing the names to nothing. A
  failure a later identical call fixed is said once: the fold's
  `.tool-recovered`, else `.tool-fixed` on the call's own line. A tool call's file is shown relative to the pane's
  folder, the full path its title. A message sent while the agent worked wears the person's bubble fill with its
  caption, never a dashed outline; another agent's is violet. Calls the agent was denied without asking are one
  `warn` `Notice` line whose count is the disclosure (`.chat-denied-toggle`, `aria-expanded`; clamped to the notice's
  width in normal words at spaces only): collapsed it is one line at every width, opened the reason, the calls
  (their unbroken paths breaking anywhere) and Open in the terminal lie below across its width, at most `20dvh`
  with their own scroll, and the dismissal sits at the line's end.
- **An answer's head** (`.turn-head`) is one row: the agent's mark (`Logo`; none in a transcript with no agent),
  its name in `.turn-speaker` (the vendor's own name, or "Agent"), then on a finished turn what it spent in
  `.turn-meta` (`--fg-dim`: "4 min 12 s · ↓ 9.1k · 38k tokens · $0.42", the `↓` count as the CLI counts it) and red
  `.turn-wrong` for unresolved failures and repeats; a live turn shows no figures, the progress line having them.
  Its `.turn-head-end` holds the pinned mark and an always-visible `⋯` (`.turn-more`, an `.icon-btn` with a `Tip`
  and an `aria-label`, never shown on hover alone), whose `Menu` holds words: Forward to another agent…, Copy link
  to this turn, Pin this turn as a checkbox row and Undo this turn…, only the rows the turn has — a turn with none
  draws no `⋯`. The person's message wears the same `⋯` beside its bubble (`.turn-user-row`: Copy link and Pin
  alone) and its pinned mark in the corner. Find skips a turn's head.
- An agent put to sleep by itself has a bare shell left in its pane: opening that pane shows the **waking panel**
  (`.wake-panel`, covering the pane body over a read-only terminal) that says it is waking, or why the wake failed
  with **Wake again** and **Open its shell**; after Open its shell a `.wake-notice` over the live terminal offers
  **Wake** (centred over the pane, as wide as its words up to 12 px short of each edge). Nothing wakes it again by
  itself.

- Reuse a rule before writing one.

## Surfaces and states

- One surface per group: a group of rows or controls sits on one surface — the page's `--bg`, `--bg-raised`, or
  `--bg-input` for a well — never a card inside a card or a bordered box inside a bordered box.
- `--bg-active` carries `--fg` only: a selected herd row (`.herd-row.on`) wears `--bg-input`, `--shadow-sm` and a 1 px
  ring of `--accent` all round (inset, so the scroller never clips it), like `.tab.on` wears its own; a chip or badge
  keeps its own opaque fill on any surface.
- Borders are hairlines: `--line` between rows and inside a surface, `--line-strong` around a field, a dialog or
  anything floating, `--line-hover` under the pointer. A quiet button has no border — its fill is `--bg-quiet`.
- Depth is the three shadows: `--shadow-sm` on a filled button, an active segment or the selected herd row,
  `--shadow-md` on anything floating (menu, popover, tip, toast), `--shadow-lg` on dialogs and drawers; `--inset-top`
  is the sheen on a filled button, `--inset-well` a recessed well.
- Focus is always visible: `:focus-visible` draws a 2 px `--accent-ink` outline two px off; a field and the
  composer instead turn their border `--accent-ink` with a 3 px `--accent-soft` ring.
- Selected wears `.on`: a quiet `.btn.on` takes the `--accent-soft` fill, an `--accent-ring` border and `--accent`
  ink; a segment of a switch `--bg-active` with `--shadow-sm`, and the selected lens an accent bar along its foot
  (`inset 0 -2px 0 var(--accent-ink)`); a `.tab.on` and a `.herd-row.on` `--bg-input`
  with `--shadow-sm` (the herd row with a 1 px `--accent` ring all round, never a bar on one side, and `aria-current`); a
  Git graph row (`.git-row.on`) `--bg-active` with a 3 px `--accent-ink` edge, a shape cue that reads without colour; a
  `.rail-btn.on` the `--accent-soft` pill under its icon and `--accent` on it; the palette's picked row,
  `aria-selected="true"`, `--bg-quiet-hover`. The palette's sections are `.palette-section` (`role="group"`), each
  under its `.palette-group` heading, and a row's shortcut is a `.palette-kbd` key cap in the shared kbd look at the
  row's right, hidden under a coarse pointer.
## Icons and marks

- UI icons are `ui/icons.tsx`: 24×24 stroke paths at 1.75, round caps and joins, `currentColor`. Size 12 in badges and
  small buttons, 14 beside text, 16 in headers and large buttons. Never an emoji or a font glyph as an icon.
- File and folder icons are Material Icon Theme's SVGs through `FileIcon` / `FolderIcon`, picked as VS Code picks
  them, a light variant in a light theme.
- An agent's mark is `Logo` in its vendor's hue (`ui/marks.ts`, `ui/brand.ts`); the marks are third parties'
  (`web/marks/NOTICE.md`) and imply no affiliation.
- An agent's state mark is `AgentShape`, read without colour: working a spinner in `--blue-ink` (the vendor's hue
  stays on its logo); an open question amber, a "Waiting" pill (`.needs-pill`) or a compact "?" square
  (`.agent-shape.is-asking-square`, `aria-label` "Waiting"); a watchdog note or a plan-limit stop a red "!" square
  (`.agent-shape.is-note`, `aria-label` "Blocked"); done a filled green dot; idle a hollow ring; asleep a moon with a
  filled dot beside it while its finish was never read (`.has-unseen`).
- **A herd row** (`.herd-row`, a `role="button"` with `aria-current` while selected) is a tile, words and one fact.
  The tile (`.herd-tile`) is a `--ctl-sm` square with cut corners in `--bg-hover` holding the agent's `Logo`, a
  terminal for a shell. The words are the title (`.herd-title`, `--fs-13` 500: the pane's own words as the person set
  `rowLabel`), then one line (`.herd-state`, `--fg-dim`) of the `AgentShape`, the state in a word in its own ink
  (`.herd-state-word`: Permission, Question, Stuck, Plan limit in amber or red; Working blue; Done green; Idle,
  Asleep, Terminal dim) and the place after a "·" (`.herd-where`: the project when grouped by attention, the branch
  when grouped by project; the machine, `.herd-machine`, only while the roster has several). An asking agent has a
  third line, `.herd-ask`: the command the dialog itself names in `--mono` `--fs-code` (Claude Code's "Bash command",
  opencode's "Permission required" `$` line) or else the ask in words; its room is kept from the moment the agent is
  blocked, empty until the question is read, so the row never grows. The fact (`.herd-datum`, `--fs-meta`) is one of:
  the wait's age; a plan-limit stop's "till 14:30"; a working agent's context share; a finished agent's unreviewed
  files, else its pull request, else its age; a resting agent's age. The pin and the ⋯ (`.herd-actions`) take the
  datum's place under the pointer or the focus and wait there unseen (a finger sees both, one under the other). An
  asking row not selected wears a soft amber fill (`--amber` 9 % into `--bg-raised`), hover is gated to anything but a finger (`@media not all and (pointer: coarse)`, so a browser with no pointer at all is a desk).
  A shell-only workspace is one row in Resting; an agent put to sleep keeps its row there with the moon and
  "Asleep", its title muted, and opening it wakes it. Screen sharing swaps the title for the vendor's or "terminal",
  hides the branch and the command, and names the project and machine neutrally. A worktree being made is a row of
  the same shape (`.herd-row.is-creating`) at the top with its step in the state line, in red with Retry and
  Dismiss when it failed.
- remuda's own mark is the app icon: an orange square with cut corners on near black (`web/public/icons/`).

## Access

- Text is `--fg` or `--fg-dim` on its surface (4.5:1 in every theme); status words, links and the accent as text
  wear their inks, read at 4.5:1 on what is really behind them; on a coloured fill, `--on-accent` or `--on-amber`;
  focus indicators read at 3:1.
- Focus is always visible. Menus walk with the arrows, Escape closes, a dialog takes the focus and gives it back.
  A tab row is one Tab stop, on its selected tab: ← → (round and round) and Home / End move the focus over the
  enabled tabs, each tab says which panel it controls, and a disabled tab is skipped. The `.lens-switch`
  opens a lens only on ↵ or Space (an opened lens attaches a terminal or reads the server); Settings' sections pick
  as the focus moves at a desk, and on a phone the arrows move the selection in the index while ↵ or a press opens
  the section. In the split both shown lenses read as selected.
- A live region says only what changed, in words — never a clock or a ticking count. Elapsed time stays on screen,
  outside every live region; words only a reader needs wear `.sr-only`. The chat's one status region says the
  spinner's verb, that the agent is waiting and that it finished.
- Under a finger every control grows and what a mouse reveals on hover stays visible.
- `prefers-reduced-motion` is honoured; a status never rests on colour alone.
