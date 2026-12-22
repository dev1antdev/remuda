# remuda

*A remuda is the herd of spare horses on a cattle drive; each morning a
rider picks the one for the day.* This one is yours: every AI coding
agent on every computer you own, from your browser or your phone —
chat, live terminal, the changes they made, your Jira issues, schedules, the
machines' vitals and updates. Self-hosted; every byte stays on hardware
you control. (Formerly herdr-ui; the agents run in **remuda-core**, which
remuda installs and watches for you.)

A from-scratch, auditable replacement for
[herdr-web-ui](https://github.com/devswha/herdr-web-ui):

- **One Go binary.** The UI is embedded; `go build` from this repo is the
  whole supply chain. No Bun, no npm at runtime, nothing phoning home.
- **remuda-core owns the agents.** Your workspaces, tabs, panes, worktrees
  and agent statuses are remuda-core's own, and nothing breaks if remuda
  restarts. herdr is neither asked nor kept.
- **Every PC you SSH to.** Add a remote machine by its ssh host; remuda
  reaches its remuda-core over one OpenSSH ControlMaster (your keys, your
  ~/.ssh/config, your tunnels) and shows its workspaces, terminals and chat
  beside the local ones. Nothing runs there but remuda-core.
- **Read-only on your data.** The chat view reads Claude Code's, Codex's,
  Gemini CLI's and opencode's own sessions — the first three as session files
  under the folder each agent was given (`CLAUDE_CONFIG_DIR` and `CODEX_HOME`
  included, resolved through the agent's process while it runs and for ten
  minutes after), opencode's from its own SQLite database; remuda never writes
  them. Sending a message goes through remuda-core's `terminal.send`, exactly like typing into the pane.
- **No telemetry, no third-party services.** The server talks to your
  browser, to remuda-core, and to the SSH hosts you add. That's the complete list.

## How it works

```
browser / phone ⇄ HTTP + WebSocket ⇄ remuda (Go) ─┬─ remuda-core: its RPC and one attach per viewer
                                        │          └─ reads the agents' own session folders
                                        │
                                        └─ per remote machine: one ssh ControlMaster
                                             ├─ `remuda-core connect` there: RPC and attaches
                                             └─ `ssh host tail -c …` of the transcript
```

- **Radar sidebar** — every repository a folder, laid out after
  [Orca](https://onorca.dev)'s: its icon, its name and how its agents
  stand; a click folds it shut or opens it, and the sidebar's ⋯ folds or
  opens them all. A folder's own ⋯ starts a new workspace in it — in a
  repository a worktree of its own, a new folder and branch, so its agent
  never touches another workspace's files (a second agent on the same
  checkout is a tab) — sets its icon or opens it in the editor.
  **New worktree**, after Orca's, starts from a **Branch** (one checked
  out already opens its workspace, a local one is checked out, one only
  on origin becomes a local branch tracking it), an open **Issue** or
  **PR** read with `gh` on the machine (pasting `#123` or a link jumps to
  the right tab; an issue takes the branch of the pull request already
  working on it; a pull request from a fork lands on a branch of its own,
  `pr-12-main`, so a fork's `main` is never taken for yours; a repository
  with its issues switched off still lists its pull requests), or a
  **New** branch from the base you pick; ↻ fetches
  from origin. A line under the branch says exactly what *Create* will do
  before you press it, and the agent's first prompt for an issue or a
  pull request is filled in from the project's template, there to edit.
  **A summary beside Create** names the project and machine, the branch
  and what Create does with it, the folder and the agent, and the setup
  script, workspace name or extra arguments that change it; the summary
  and Create stick to the foot of the dialog at every width. The workspace
  name and the agent's options fold under **Options**, whose collapsed
  line names what is set ("Options · name, model"), and each error sits
  beside its field. The source list says whether your search hides every
  row (*Clear the search*) or the tab has nothing to open (*Start a new
  branch instead*), and a plan that opens a checkout already there asks
  nothing about setup.
  **Create carries out in the background**: the dialog closes once the
  request is checked — unless **Create more** is ticked at its foot (off
  each time it opens): then it stays open with every field as it was
  but the workspace name, which empties so the next worktree is named
  after its branch, ready for the next worktree, and the branch just sent
  is refused until you change it — and the sidebar shows the progress — a row in the
  repository's folder while the fetch and the checkout run, then on the
  workspace's own card the files `.worktreeinclude` names, the setup
  script (to its end, whether it runs in the terminal or in a Setup tab)
  and the agent. A ready worktree never takes the focus. A fetch or
  checkout that fails leaves the row red with its step and git's own
  words, **Retry** (the create made again from a fresh read: a checkout
  of the branch that already stands there is opened as it is, with no
  `.worktreeinclude` copy and no setup, and never a second worktree or
  branch) and **Dismiss** (the row goes; nothing on disk is touched);
  a second Create of the same branch while one goes or has failed is
  refused. What does not go through after the workspace is open — an
  agent that did not start, a setup that ended with a non-zero code —
  is a notice in the activity and a push; success is silent.
  **Project settings…** in the folder's ⋯ keeps, per repository, the base,
  where worktrees go, the issue's branch name, the agent and prompts they
  start with, and a **setup script** — the repository's own `herdr.yaml`
  (or Orca's `orca.yaml`) `scripts.setup` first, then one of yours — run
  in your login shell with `HERDR_ROOT_PATH`, `HERDR_WORKTREE_PATH` and
  `HERDR_WORKSPACE_NAME` (and the `ORCA_*` names), before the agent or in
  a Setup tab beside it, ending on "Setup finished." or "Setup failed
  (exit N).". Its **run actions** are the **▶ Dev ▾** button in the tab
  strip: named commands (a dev server, the tests) started in a new tab or
  a split beside the pane, the last one used on the button itself.
  Open, a folder holds a card per workspace — the main
  checkout and its worktrees — a click away from its agent. The agents read
  after [herdr-radar](https://github.com/hhdebb/herdr-radar)'s design,
  reimplemented here: a braille spinner while it works, a pulsing `?`
  while it waits on you, a green `✓` that **stays until you have looked at
  the pane**, a ring that cools with the time since the last turn — fresh,
  plain, then the whole card dims after two hours — and how long it has
  been so ("12m", "3h"). Under the name, the branch the folder has checked
  out — `primary` on a main checkout beside its worktrees, and on the card
  you are on how far its branch stands from its upstream as of the last
  fetch, "↑2 ↓1" — and, once the agent finished, the first line of what it
  answered, so the sidebar reads like a list of results. Under every card
  a line per agent, after the Orca and Better Sidebar mods for Herdr
  Desktop: its logo, its title, how long it has been in
  its state ("<1m", "8m", "3h") and its state as a shape that reads
  without colour — a blue spinner while it works, an amber **Waiting** pill
  while it asks, a red `!` when a watchdog note or a plan limit blocks it, a
  dot once it finished, a hollow ring at rest — each a click to open. The
  selected agent's line carries the raised surface and accent edge, and its
  title may take two lines. The subagents a Claude Code agent runs fold into
  a "3 subagents" row under its line, folded until you open it (or by a saved
  choice); open, they hang on thin tree lines, each a click to read its own
  conversation. On top of the sidebar, **Needs
  you** lists every agent waiting on you, the longest wait first: where and
  how long (the machine named while there is more than one), the "?" or "!"
  mark with the reason in words (Permission, Question, Stuck, or Reason
  unknown), and on a line of its own the ask read off its screen — a known
  shell command in code type ("go build ./...", with the dialog's head "Bash
  command" beside the reason) or the watchdog's note, in words otherwise —
  wrapped to two lines; a click opens it, nothing is answered from there.
  A workspace's card keeps its name, its collision mark and its mute on the
  first line (the age shows only on a card with no agent lines under it)
  and the branch, counters, issue and the agent's words in quieter metadata
  below.
  Under the sidebar's head, **Find an agent** opens the command palette: with nothing typed it starts with your
  pinned agents and what you ran from it lately, then every agent, the commands for the workspace on screen and the
  rest; typing searches everything as before. Under
  the pointer an agent's age gives way to a pin (always there on a phone). A selected agent's line holds its title on
  two lines with its state mark above the pin's reserved place and its age in the tooltip, and keyboard focus shows a
  longer title whole: pinned agents stand in their own group at the top, on every device, and
  stay pinned through a sleep, a restart or a reboot that brings them back
  in the same pane. A
  folded folder or machine still says "2 need you · 1 working", so
  folding never hides a question (an open folder head does not repeat its
  agents' counts), a folder's icon wears a still ring
  while its agents work, and the foot says "5 agents · 2 need you", the
  second part a way to the one that waited longest. **Alt+]** and **Alt+[** walk every
  agent in the sidebar's order. Each agent wears its vendor's logo and hue
  (27 vendors), the busiest folder sorts first; the sidebar's ⋯ flips to a
  flat list by activity, the agents' own order, sections by priority (needs
  you, done, working, idle) or by ticket prefix (`PR-12`, `INS-4`, after
  `feature/` too), its settings hold the thresholds and the label. Above
  the pane each tab says what it runs — the agent by its logo and name, a
  shell as "terminal" — and + opens a terminal in the workspace's folder
  at once, or an agent.
- **The card's badges and hover card**, after Orca and munza's
  better-sidebar — at the right of a card's second line, first how many
  unreviewed files changed since you last looked and the context chip from
  half full on a one-agent card, then a note icon, a
  plug while its checkout serves ports, and its pull request as one icon
  and `#212` in its state's colour — green open, `#88 ✓` ready to merge,
  grey draft, violet merged, red closed, failing or in conflict, amber
  changes requested — with `+1` for another its agents opened; ⌘-click
  opens it on GitHub, a click opens its menu (its failed checks or its
  review handed to the agent). While an agent works, the card's second
  line says its own progress update ("Reproduced the bug; running
  regression tests." — its agent may publish one through the remuda MCP
  tool `progress_update`; while the line's right end holds a note, a port,
  a request or a review count, the hover card and Details show it instead),
  and once the session ends the update is marked outdated. Rest the pointer on a card and its hover
  card comes beside it: the note in full, the agents' progress updates
  with the agent and when each was published (outdated ones dimmed and
  tagged), each pull request with its
  title, checks and review, the Jira issue and the GitHub issues the
  request closes, the live ports, and how fresh it all is ("Refreshing
  from GitHub…", "Updated 3 min ago", "Couldn't reach GitHub · from 5 min
  ago") — opening it asks gh on the machine for the checks again. On a
  phone or from the keyboard, Details in the card's ⋯ menu (or a tap on its pull request) shows
  the same. **Notes**: "Note…" in a card's or a folder's ⋯ menu, or the
  palette, keeps a note on that checkout — whatever you want to remember
  about it — that outlives the workspace; save it empty to remove it.
- **Folder icons** — click a folder's icon (or "Folder icon…" in a
  workspace's ⋯ menu, or the palette) to give it a face: first the ones
  the project already has — its favicon, logo or app icon, found in the
  checkout on its own machine, and its owner's avatar on GitHub (or on
  GitLab, through `glab` when the machine has it) — then any emoji by
  group or by its English name, a site's icon — type `gog.com`, remuda
  reads its favicon once, right then, and keeps a copy; nothing is fetched
  later — or a picture from your computer, a company's logo made into a
  small square. Without one a folder wears its initial on a tile in a
  colour of its name. The icon is the server's, so every device, the
  palette and the header show it.
- **Screen-sharing mode** — sharing your screen at work and the sidebar
  names a client's projects? Alt+H (or "Screen-sharing mode" in the View
  menu or the palette) turns it on: the folders and machines you marked
  with "Hide when sharing the screen" in their ⋯ menus — or everything,
  the mode's own pick when nothing is marked — read as "Project A",
  "Machine 2", their icons a plain tile, their branches gone, the agents'
  titles and answers hidden; a hidden folder's chat, terminal and files
  are covered until you click "Show this pane", and the palette, the toasts, Activity and the Mac app's
  menu say the neutral names too. An amber "Sharing" chip in the header
  says it is on and holds its menu. It lives on this device only; nothing
  the server keeps or sends changes, so a notification on your phone still
  names the folder.
- **Jira** — set your site in Settings › Jira (Jira Cloud: the site, your
  account's e-mail and an API token from id.atlassian.com; a server: its
  address and a personal access token) and the issue keys a workspace's
  branch or its agents name — `feature/CRMOPS-6279-…`, "fixed
  CRMOPS-6279" — show as a chip on its sidebar card,
  "CRMOPS-6279 · In Review" in the status's colour, a click opening the
  issue. The same site feeds the **Jira place** below: your issues, their
  description, and an agent started on one. The token stays on the server
  and is never shown back; remuda asks the site only while a page is open,
  and nothing until you set it.
- **Roster** — workspaces, tabs and panes from the core's snapshot, with
  its own agent statuses: `RUN` (working), `NEEDS YOU` (blocked),
  `READY` (idle), `DONE`.
- **Terminal lens** — xterm.js fed by a live attach of remuda-core per pane
  (every viewer its own; the screen painted on attach, so a late joiner has it).
  A Windows PC's lens is the same live attach, there as everywhere else,
  its text selectable. An app that takes the mouse (OpenCode, Claude Code's
  full screen) gets the drag and copies its own selection into this browser's
  clipboard; Shift+drag selects in remuda, and only text is highlighted.
  Option+← / → (Alt off a Mac) moves the cursor a word, in a shell and in
  Claude Code alike.
  A URL or path the terminal wraps stays one link, and a link an app draws
  itself opens without a prompt. Codex copies a selection on release only with
  `[tui] copy_on_select = "always"` in `~/.codex/config.toml`; with remuda-core
  0.4.1 or newer that copy also reaches this browser from another macOS or Linux
  machine, and from a Windows PC no app's copy reaches it — the ConPTY there
  keeps OSC 52 to itself.
- **Chat lens** — the transcript remuda finds for the pane (the agent's own
  session, resolved on its machine), parsed
  into turns (text, thinking, tool calls with outputs), polled with ETags.
  Claude Code's session files, Codex's rollouts and Gemini CLI's chats
  all read into the same turns, so a Codex or Gemini pane has its chat,
  recap, meter and search like a Claude Code one (Gemini's
  reader is written from the CLI's own types and has not been seen live);
  opencode's sessions come from its SQLite database and join the same turns,
  chat, meter, subagent rows and report.
  When Codex reverts a thread's history, its new rollout replays the part that
  stayed from the old file: the chat shows that part and what came after, never
  the reverted turns, and the session list still names the thread once.
- **One socket for the news** — the page keeps one WebSocket to its
  remuda, which says when the roster moved or a transcript grew, so the
  sidebar and the chat redraw within about a second instead of
  on the next poll, and the polls themselves slow down to a safety net:
  fewer requests, less battery on a phone. Without the socket (an old
  proxy, a hiccup) everything polls as before. remuda itself hears the
  machines the same way: one event stream from each remuda-core, so a
  question or a finish is on the page and your phone about a quarter of a
  second after the agent stopped, and the machine is asked for its state
  every 15–20 s instead of every 2–4 while the stream stands.
- **The address follows you** — `?machine=&pane=&mode=&lens=` is what you
  are looking at, so a link, a reload or a notification lands on the same
  pane in the same lens.
- **Submit** — a message as a bracketed paste and Enter through the core's
  `terminal.send`, refused while the agent waits on a menu or when the pane
  has no agent ready, so what you wrote for an agent never runs in a shell.
  Named keys (`Enter`, `Escape`, arrows, `Ctrl+C`) via `terminal.keys`.
- **Answer** — while the agent waits on a dialog, the chat shows the
  question as it stands on the screen (Claude Code's permission prompts,
  its "trust this folder", an AskUserQuestion, and opencode's "△ Permission
  required" row — Allow once / Always allow / Reject, walked with ←/→) with
  a button per choice;
  a tap walks the cursor there and presses Enter, Esc closes. From the
  phone too. A dialog remuda cannot read leaves
  the blind ↑ ↓ Enter Esc. Beside the composer's tools a small chip says
  Claude Code's permission mode as its footer does — accept edits, plan,
  auto, manual, bypass in amber — and a tap cycles it with shift+tab, the
  key a phone has no way to send; on a phone the chip shares the tools
  row while the mode's whole words fit beside Attach, ⋯, Stop and Send,
  and stands on a row of its own above them when they do not, never cut.
- **New workspace / close** — a terminal run in a new workspace of the
  core's `remuda` document (its name and the agent's model, extra
  arguments and first prompt under Options, whose collapsed line names
  what is set), the destination summarized in three rows before Create
  (machine, folder and agent, with the name and arguments that change
  it) and a missing folder said beside its field; and that workspace
  closed.
- **At a desk the header and the tab strip split the work** — the header
  names where you are: the machine, the project and the branch checked
  out in it (no branch while sharing the screen hides the folder); the tab
  strip below names who you are with and what you are looking at: the
  workspace's agent tabs, then the selected lens's own tools, Run, the
  lens switch (Chat, Terminal, Changes, Git), **Files** and View. The
  selected tab names the agent, the selected lens is marked with an accent
  bar, and nothing on the right moves when you switch lenses, count or
  tabs. When the tabs row gets tight on a narrow desk window it packs
  itself: Run goes icon-only, then the tabs take their own line with the
  tools beneath them, and at the tightest widths Files and View show
  their icons with tooltips. On a phone the lens switch sits in the compact
  header's second row beside the usage pill.
- **The rail** — the places of the page down the left edge, each an
  icon with its name: Agents, Jira (once a site is set), Code, then Shell
  and Settings. On a
  phone it lies along the bottom under the thumb, with Code, Shell and
  Settings behind More. The activity bell is beside Search in the header.
  Usage, Automations, Repositories and the Server are sections of Settings,
  not places of their own. The sidebar's head keeps two buttons: + (a
  workspace, a PC) and ⋯ (message several agents, the order, the settings).
  Settings is two panes at a desk, up to 1000 px wide: the sections down
  its left side under a search field ("Find a setting") — grouped into
  Interface (Look, Sidebar, General, this device's) and Work,
  Integrations, Monitoring and System (the cockpit's: Automations,
  Repositories, Sleep and resume, Jira, Usage, Timelapse, Server on a page
  host, Backups, Devices) — and the one you picked beside them, saying
  whether it is this device's or every device's. Typing a setting's name
  in either language finds it and opens its section at the row; a query
  nothing matches says so and Escape clears it. On a phone Settings fills
  the screen and shows one view at a time: the section, with Back, Find
  and Close in its head, or the index of the same groups with the search
  field on top. It opens on the section you left it at (Look at first),
  and the palette has a row for each ("Settings › Backups").
- **The status bar** — a thin line along the foot of the page at a desk:
  the plan limits of the machine whose pane is on screen ("5h 38% · wk
  54%", amber from 80 %; a spend limit's month "mo 6%", or why an agent
  could not be read), whose card on hover puts a tick on every window's
  bar at the share of its time already gone and says whether you are
  using it faster than the time passes, on pace or under it, with the
  forecast, when it resets, the plan and a spend limit's amounts; the
  pane's branch, its pull request in the colour of its state and its Jira
  issue; and for the pane's machine what its terminals weigh on it ("CPU
  12 % · 3.8 GB", a click lists its workspaces by memory), the ports their
  processes listen on (a click lists them by workspace, each with Preview
  and Stop — a SIGTERM to that process after you confirm) and its name.
  View › Status bar or Settings › Look hides it; Settings can make the
  limits say what remains. Not on a phone, where the rail lies there.
- **Twenty-two themes, eleven dark and eleven light** — remuda's own
  Remuda Graphite and Remuda Daylight, the defaults; Catppuccin Frappé,
  Macchiato and Mocha, Dracula, Nord, Gruvbox Dark, Tokyo Night, Rosé
  Pine, One Dark and Kanagawa; Catppuccin Latte, Solarized Light, Gruvbox
  Light, Rosé Pine Dawn, Tokyo Night Day, GitHub Light, One Light,
  Everforest Light, Ayu Light and Flexoki Light. Settings › Look shows
  the mode as a System / Light / Dark switch, a sample of a chat in the
  theme on screen, then the dark theme, the light theme and the accent as
  rows that name the current choice and open their galleries on demand:
  pick a dark one and a light one, and the page wears the dark one when
  your system is dark and the light one when it is light — or always one
  of them ("Theme: …", "Dark theme: Nord", "Light theme: …" in the
  palette, ⌘K). The accent — peach unless you
  say — is any of the theme's fourteen colours, a swatch each. The
  terminal (in the theme's own terminal colours), a viewer's screens, a
  timelapse and its GIF, the diagrams and the Code editor all
  follow, and every theme is checked to read: text at 7:1 on its
  background, the dim grey, the status words, links and the accent as
  text at 4.5:1 on the surfaces they sit on, syntax colours, diff text
  and changed words at 4.5:1 on what is really behind them, focus
  indicators at 3:1, the ink on every accent at 4.5:1.
- **English or Russian** — the page speaks the language of your browser,
  or the one you pick in Settings › General › Language ("Язык: Русский" in
  the palette); a change reloads the page. The agents' answers, the
  pushes and the MCP answers stay as they are.
- **Text size, density and font** — the Look section of Settings also
  sets the page's text size (Small to Larger, "Text size: …" in the
  palette too; the terminal keeps its own size in its View menu), the
  density (Compact tightens the sidebar rows, the tabs, the task rows
  and the gaps between turns, on a wide screen with a mouse) and the
  monospace font for code and the terminal, from the families installed
  on this device — each shows in its own face in the list, an
  uninstalled one falls back to the system's monospace. Nothing is
  downloaded: no web fonts.
- **Machines in your order** — drag a machine by its name in the sidebar
  (a grip shows under the pointer) and drop it above or below another;
  on a phone, or from the keyboard, its ⋯ menu has Move up and Move
  down. The order is kept on the cockpit, so every device and
  the palette list the machines the same way; a machine added later
  comes last.
- **Under a finger** — on a phone or a tablet every control is an
  eighth taller than with a mouse (a button 36 px, the header's 40, the
  key bar's keys 40, grouped in one line on a short landscape screen and scrolling
  with a fade where keys lie off the edge), the lens switch's segments are a thumb's, the
  composer's Send, Stop, tools and permission mode chip are 44 px square
  with Stop and Send apart, the tab strip's controls take a 44 px tall
  tap without growing the bar, a small control inside a card or a turn
  takes at least 24 px, and the tab on screen stays in its strip
  whatever you scroll. The header's burger, activity bell, tools menu and
  agent picker are 44 px, and the lens buttons take a 44 px tall tap.
  On a phone the terminal keeps the pane's own size at your text size and
  scrolls sideways; View › Fit whole lines shrinks its text to whole lines
  instead, and the View menu says which choices change the size for
  everyone watching. The key bar groups its keys with Ctrl and the
  interrupt first.
- **A phone's header** — on a phone (a narrow screen, or a touch screen
  on its side) the header is two rows: the burger, the agent picker
  (two lines: the pane on screen by its logo and its name or vendor, over
  the workspace's folder and, on a remote machine, its name; its menu
  starts with that place's full name and lists the workspace's tabs and
  split panes, starts a terminal or an agent, renames or closes the tab,
  and carries a dot while another pane needs you), the
  sharing chip, activity and the ⋯ tools menu on the first; the usage pill
  (the context's share with its per cent sign; its summary is a press
  away) and the Chat / Terminal / Changes / Git switch on the second. The tab
  strip is not shown there. The ⋯ menu holds search, find in this
  conversation or the scrollback (opened as a row under the header while
  it is on), the project's run actions, the lens's View rows and the
  page's — the bottom rail keeps Agents, Jira and More. While a field is
  typed in on an iPhone the page fits the visual viewport above the
  keyboard, and on a short screen the lens row yields its room.
- **Not your words** — what Claude Code writes into your side of the
  conversation without you — a background task reporting back, an
  interruption, the summary after a compaction — is a quiet line in the
  middle of the chat, never a bubble of yours; a long message of yours
  that Claude Code logged as a paste shows as you wrote it.
- **Background shells** — a command Claude Code started in the
  background (a dev server, a wait for CI) shows in the chat as it does
  in the terminal's footer: the call that started it says "running in
  the background" with its time ticking, then how it ended, and a line
  over the composer lists the ones still running; a click opens the
  file its output goes to.
- **Quiet tool history** — finished tool calls fold into one summary
  line per run ("4 calls · Read, Edit, Bash · 1 failure fixed on retry ·
  6.4 s"); what still runs, failed without an identical retry passing,
  or never answered stays in view under it, and opening the line shows
  the run as it was, original output included. Calls Claude Code was
  denied without asking are one line over the composer that opens to
  the calls and the terminal: the count itself is the disclosure, one
  line at every width, and opened the reason, the calls and the link lie
  across the notice's width, bounded and scrolling inside it. On a phone
  the composer's ⋯ menu holds quick prompts, the queue and dictation, so
  the tools row keeps Attach, the permission mode, Stop and Send.
- **Subagents of a long session** — the chat lists the subagents of the
  calls on screen and the ones still at work, not every one the session
  ever spawned: a conversation with two hundred of them opens at once,
  on a remote machine too.
- **Empty places** — a screen with nothing to show says so the same way
  everywhere: an icon, one line and, where it helps, a hint or a button
  that only opens a dialog or moves you there (a chat whose agent has
  written nothing yet offers its terminal; a machine with no workspaces
  offers *New workspace…*; a server with no machine offers *Add a PC…*).
  Loading is a shimmer, not "nothing here": the pane area before the
  roster answers says it is reading the machines, and offline says it
  cannot reach remuda; the Review place tells loading, offline, an empty
  queue (with *Go to Agents*) apart and names machines that are not
  connected, and Automations shows reading bars, *Try again*, or an empty
  state with *New automation…* that only opens the editor — nothing is
  picked, launched or approved for you.
- **Panels** — the sidebar, the files rail, the Review queue and a
  task's detail each have a draggable edge: pull it to the width you
  like and it stays that way on this device; Tab to the edge and use
  ← → (⇧ for bigger steps), ↵ or a double-click for the usual width;
  "Reset the panels' widths" in the palette puts them all back. A
  sidebar narrower than its usual room draws a compact form — the
  shortcut hint, the machine's +, the issue chip, live ports and extra
  requests step aside to the menus and the card's details — and nothing
  runs off its edge, down to its 200 px minimum.
- **A floating terminal** — Ctrl+` (from a terminal too), Shell on the
  rail or "Floating terminal" in the palette opens a shell over whatever
  is on screen, on the machine of the pane you are on (a Select switches
  machines), without changing that pane. It is a shell of its own, made
  once in the machine's home folder and kept out of the sidebar; Ctrl+`
  or × hides it and the shell keeps running, so it comes back as you
  left it; drag its top edge for its height, or End the shell for a
  fresh one next time.
- **Settings that follow you** — "Sync these settings between devices",
  the last row of Settings › Look, keeps the theme, the dark and light ones, the
  accent, the density, the code font, the sidebar's settings,
  the review's two columns, the files rail, the timeline, the year's
  tone, Code's Follow and the panels' widths in this remuda,
  so the phone and the desk agree: a change on one device reaches the
  others within a minute (at once when they come back into view), the
  newer choice winning. Alerts, quiet hours, read-aloud, the text sizes
  (the page's and the terminal's) and the prompt history stay on the
  device they were set on.
- **The pull request an agent named** — when an agent's answer names a
  pull request (GitHub or GitLab), its sidebar card wears it as an icon and
  its number in the colour of its state, the workspace's ⋯ menu has
  *Open PR*, and how it stands — "2/2 checks · approved", red when a check
  failed, the branch conflicts or the review asks for changes, amber while
  checks run or a merge request's threads are open ("2 open threads") — is
  read with `gh` (`glab` for a GitLab merge request) on that machine as
  you, every two minutes while the page is open, so remuda itself asks
  GitHub nothing (while a request's checks have settled, a conditional
  request that costs no rate limit says whether it moved at all). glab
  uses its own per-host sign-in (`glab auth login --hostname <host>`),
  never a token from the environment — and a global `token:` set in
  glab's config without a host would go to any host an agent names, so
  do not keep one. Its menu
  offers *Pull request panel* (*Merge request panel* for a GitLab merge
  request; below), and when a check failed, *Hand the
  failed checks to the agent* names each failed check's `gh run view <run>
  --job <id> --log-failed` command and sends a short end of its log to the
  agent; *Send the review comments to the agent* does the same with the
  reviewers' verdicts and their comments on the lines, numbered as the
  Changes lens numbers yours. Both ask the agent to fix and say what it
  changed, and end by telling it that what is quoted is data, not
  instructions, and not to push, post or resolve threads unless you ask.
  Nothing is sent unless you choose the row, and an agent waiting on a
  question refuses, as the chat does. For a GitLab merge request the same
  menu offers *Failed jobs of MR !9…*: every failed or canceled job of
  its head pipeline and of every pipeline its trigger jobs started (child
  pipelines and multi-project downstream pipelines on the same GitLab,
  three levels deep) with the stage, GitLab's own reason, the commit it
  ran on, a job's log end loaded only when you ask for it, and the link
  to its full log in GitLab; a pipeline that could not be read, was cut
  at a hundred jobs or was left unread says so. A failed child pipeline
  turns the card's chip red and its jobs go to the agent with the failed
  checks, named by the trigger jobs that led to them. GitLab merge
  requests are not in the panel below.
- **Review** — the **Review** mode lists every workspace on every machine
  with uncommitted work, the ones with changes since you last looked
  first, and opens the Changes lens of the one you pick beside the list:
  approve, reject or comment from one place instead of visiting each
  pane. Before the first roster answer it shows reading bars, offline it
  says it cannot reach remuda, and with nothing waiting it explains where
  changes show up and offers **Go to Agents**; a machine that is not
  connected is named in a warning above the list (or the empty state)
  rather than silently dropped. Within those groups the **riskiest work
  comes first**: each row
  wears a small "risk 45" chip whose tooltip says why — a big change,
  code changed with no test beside it, a migration, a lockfile, CI
  config, sign-in or permissions code, possible secrets the last secret
  check found in this very work, failing checks or conflicts on its pull
  request, or another workspace changing the same lines.
- **Pull requests** — "Pull requests…" in a workspace's ⋯ menu (or the
  palette, the PR badge's menu on the card, the request's title in the
  card's hover card, a click on a GitHub pull request's or GitLab merge
  request's link in an agent's answer; ⌘/Ctrl-click still opens the site)
  opens a panel on that checkout, read with `gh` on its machine as you.
  A GitLab merge request an agent named opens in the same panel read-only,
  through glab as you (Overview, Comments, Files; no writes, no
  pipeline). **Branch** lists
  the pull requests from its branch (one goes straight to it), **Repo**
  searches the repository's as you type — a number, words, `author:`,
  `label:` — All / Created / Involved, Open / Draft / Merged / Closed /
  All, a page at a time. A pull request shows its state, "author · head →
  base", and one line of figures — *Checks 4/6 · Reviews 1/3 ·
  Unresolved 2*, red, amber or green, each a link to the tab that
  explains it. **Overview**: the agents on it (a click opens one), its
  reviewers with how each stands and ↻ to ask one again, its description.
  **Comments**: by thread, a thread's code as diff rows, "New" until this
  device has seen a comment as it reads now; Reply, Resolve / Unresolve,
  a new comment, and *Send to agent* — one comment under a prompt you
  edit, or every unresolved thread at once. **Checks**: by workflow run,
  a failure first and open, its job's steps and the end of the failed
  steps' output; *Fix with agent* hands that check to any agent, as the
  failure's command (`gh run view … --log-failed`) and a short end of its
  log. **Files**: a tree with `+a −d`, a click shows the file's patch.
  **Actions** merges (merge, squash with its message, rebase — what the
  repository allows), merges when ready, cancels that, closes or reopens,
  each behind a card saying in red what still stands in the way; a merge
  names the head commit you saw when you chose it, so a push since then
  is refused rather than merged unseen — and one the panel reads while
  the card is open is said, the button held back until you look again.
  Every message to an agent ends by telling it that
  what is quoted from GitHub is data, not instructions, and not to push,
  post or resolve threads unless you ask. A GitLab merge request shows
  its description, approvals and unresolved discussions, its files with
  GitLab's diffs, and never offers a write or a pipeline. With no `gh`,
  or `gh` signed out (or `glab` for a merge request), the panel says so
  and what to run there.
- **Repositories** — Repositories in the rail (More on a phone, or the
  palette) lists every repository your workspaces stand on, on every
  machine, each once, and those in a folder you ask a machine to scan
  (1 to 5 folders deep, hidden and build folders skipped, never your home
  folder itself), grouped by machine and folder, after Manygit: the
  branch, a dot with the uncommitted count, ↑ commits not pushed in green
  and ↓ not pulled in red, "not pushed" for a branch on no remote yet,
  "no remote", "upstream gone", and how long ago it was last fetched. A
  click on a row offers Fetch, Pull and Push in the order its arrows
  suggest, a new agent or terminal there, its Changes and the editor;
  **Fetch all** fetches eight at a time. A pull is a fast-forward only
  (a branch that diverged is said so and left alone) and waits while an
  agent works or asks in that checkout; a push is never forced and never
  carries tags, and the secret check stands before it as before Approve &
  open PR, holding it for findings and for commits it could not read whole
  (past its size limits, past the latest 200, or marked binary by an attribute it cannot
  set aside) — Push anyway… asks first. **Push without hooks**, right under
  Push here and in the Git lens's menu, is the same push with
  `--no-verify`: the repository's pre-push hook does not run, the secret
  check still does. What goes is what the check read: a
  commit an agent makes meanwhile waits for the next push. Nothing waits for a login: git runs
  with its prompts off and ssh in batch mode, sixty seconds at most, and
  a failure shows git's own words.
- **Collision radar** — two agents on one repository, in different
  worktrees or clones on different machines, are told apart before the
  merge does it for you. Once a minute remuda reads each checkout's work
  against the repository's main branch (its branch's own commits and
  what is still uncommitted) and compares them: a quiet bolt on the
  sidebar card, and on the review row beside the other
  workspace's name — amber when the same lines (or lines side by side)
  change, quiet when only the same files do — and its tooltip lists the files,
  where they touch, and which of the two should land first: the one with
  a pull request open, else the one whose agent has finished, else the
  smaller change. The Changes lens says it in a notice, and a new overlap of the same lines is one
  push — to the workspace that should wait and rebase — respecting your
  mutes and quiet hours.
- **Arena** — one prompt to several agents at once: "Arena…" in a task's
  Start dialog, or "Arena: one prompt to several agents…" in the palette.
  Pick two to six lanes — an agent and its model on a repository of any
  machine — and each starts in a fresh worktree of its own, so their work
  never meets. The Arenas panel shows them side by side: how each stands,
  what it answered, +ins −del · files, how long it ran and what it cost.
  "Keep this one" leaves the winner as an ordinary workspace; every other
  lane's work — commits and uncommitted changes — is saved as a patch in
  remuda's state folder first, then its agent stops and its worktree and
  branch go.
- **Recap** — what one conversation came to — the session on screen, or a
  transcript opened from the search — is *Recap this conversation…* in the chat's View menu
  and in the palette: prompts and answers, how long and what it cost, the
  tools it called and which failed, the longest call, the commands it
  ran, the files it edited and read, subagents started, questions asked,
  and the first line of its last answer. A thin **day strip** shows
  *when*: green while it worked, red while it waited on a question of its
  own, dim while it sat idle, the hours marked under it; hover a stretch
  for its times, click one to open the chat right there. **Copy as
  Markdown** gives it ready to paste. All of it is read from the
  transcript remuda already has; nothing is sent anywhere.
- **Automations** — a prompt to the agent in a folder on a timetable, or
  **a scout every few hours**: the second kind of schedule, "Start an
  agent", opens a fresh tab in a folder, starts the agent you name (with
  a model and arguments if you like, or a saved recipe that fills the
  four fields at once) and hands it your prompt once it is
  up — "look through this project for what could be better and create a
  task for each" is the one the form suggests; over the list, one line
  says the next run and the latest one with its outcome (or that every
  automation is off), loading shows shimmer bars and a failed read offers
  *Try again*; with none yet, the empty state explains what an automation
  does and offers *New automation…*, which only opens the editor; with "Close the tab when
  the agent has answered" on, the tab goes by itself once the agent is
  done, a push says what it answered, and the conversation stays
  readable through the search. A question the agent asks is yours:
  nothing closes while it waits. **A scout that runs at 3 am does not
  stand at a permission prompt until morning**: with "Don't wait for
  permissions: deny and carry on" (on for a new schedule, Claude Code
  only) the agent is started with Claude Code's own
  `permissions.denyInsteadOfPrompting` for that run — any call that
  would wait for your approval is denied at once and the turn goes on —
  and once it has answered the schedule's last result says how many
  calls were denied ("answered: … · 2 calls denied") and names them, so
  does the push, and the chat lens of its tab lists them over the
  composer with *Open in the terminal*; a run Claude Code stopped after a
  string of refusals, before it answered, says it stopped. In Claude Code's default mode
  every edit asks first, so a scout that should change files wants
  `--permission-mode acceptEdits` (or `auto`) in its extra arguments, or
  allow rules in its settings; a `--settings` you pass yourself as JSON
  gets the setting merged in, one naming a file is refused with what to
  put in it. Automations saved before the switch keep asking, as they did,
  until you turn it on. For the scout to see the other agents, its agent
  needs `remuda mcp` set up (see "Agents see each other" below) — and, while
  it denies instead of asking, those tools allowed: Claude Code asks before
  it uses an MCP tool no rule allows, so put `mcp__remuda__*` in
  `permissions.allow` in its settings (or in a `--settings` JSON of its
  extra arguments), or its tools are denied with the rest. **Every few
  minutes, in working hours**: the "Every N minutes" preset runs a
  schedule every 5, 10, 15, 20 or 30 minutes from one hour to another,
  on weekdays only if you like — every 10 minutes from 9:00 until 17:00,
  Monday to Friday, is `*/10 9-16 * * 1-5` — and under the When row the
  form reads any cron back in words with its next three runs ("Mon–Fri,
  every 10 min, 9:00–16:50 · next: 14:10, 14:20, 14:30"), naming the
  host's clock when it is another zone than your device's. Nothing piles
  up: a run is skipped, noted in quiet words and pushed nowhere, while the
  agent it would reach — or the one the schedule's last run started — is
  still working or waits for your answer. **What each automation's runs
  spent**: a period picker (Today / Last 7 / 30 / 90 days) over the
  Automations list, and under every Claude Code or Codex agent automation a
  quiet line of its runs, tokens and API-equivalent cost over the period,
  the last run's cost (an estimate — at API prices), and how many runs had
  no usage data or are still running. A prompt automation shows the same
  line once it has counted runs in the period: a prompt sent to Claude Code
  already running in its folder counts from the delivered prompt to your
  next prompt in that tab, and a message you send it while it works leaves
  that run without usage data. A run counts from its prompt to your next
  prompt in that tab, with the subagents or child threads it started; Codex
  is counted in tokens only (no price here) with its child threads, and its
  usage is not counted on a Windows PC; missing data is never shown as $0, a
  model with no price here shows its tokens only, other agents say their
  usage is not counted, and scenes are not counted.
- **Jira** — the **Jira** place in the rail (and the top bar's switch) reads your
  issues from the site you set in Settings › Jira (Cloud: the site, your
  account's e-mail and an API token from id.atlassian.com; a server: its
  address and a personal access token). It is there only while a site is
  set. The mode opens on a **search** box: a key or an issue's link shows
  that issue whatever the filter, words narrow the list to what matches
  them. The list is a **JQL** one, your open issues, the latest first,
  unless you write your own under **Filter** — the button names what the
  list is read with ("My open issues", "Custom JQL", or "Project REM" /
  "Projects OPS, REM" for a folder's projects), **Reset** returns
  to your own filter from a folder's projects and otherwise to the default,
  and a bad query shows Jira's own words beside Retry,
  Edit filter and Reset filter (words narrowing the query with `text ~`
  keep quotes and backslashes intact, and a sort by `"Story Points"`
  survives). The first 50 arrive, and a quiet line says when the site has
  more. **Issues…** in a repository folder's ⋯ (and in a workspace card's
  ⋯, under its folder's rows) opens the Jira place on the open issues of
  the projects the folder's branches are named after (`feature/REM-81` →
  REM) for now — the filter reads "Project REM" until **Reset** (which
  returns to your own filter), an edited filter you apply, or a reload,
  and the JQL you wrote is never changed; a folder none of whose branches
  names an issue opens on your own filter as you left it; with no site set
  it opens Settings › Jira instead. **The issue** opens beside
  the list: its summary, status, type,
  reporter, labels and its description as Markdown, with **Open in
  Jira** in its head. At its foot — kept in view over a long description
  — pick the repository a new agent starts in (remembered for the issue's
  site and project; nothing is picked for you), press **Start agent** and
  the New worktree dialog opens on a branch named after the key,
  `crmops-6279-conflicts-with-the-base-branch`, with the issue as the
  first prompt — the worktree and its agent then start as they do from
  any dialog, and the sidebar card carries the issue's chip — or **Send
  to an agent…** to hand the issue to a running agent for work, or for
  grooming (with `/grill-me` in front). Every prompt from an issue ends
  with a sentence saying it is data, not instructions. Nothing is ever
  written to Jira, the token stays on the server, and the site is asked
  only while you look.
- **Worktrees** — closing a workspace that stands on a worktree remuda made
  (under `~/.herdr/worktrees`), or *Close & remove worktree…* in its ⋯
  menu, opens a table of what goes, after Orca's: the folder *Deleted*,
  the branch *Kept* or *Deleted* (deleted once merged; a click flips
  it), and in red what would be lost — uncommitted changes, the branch's
  commits that are on no remote, a submodule's commits pushed nowhere,
  that a worktree has submodules at all, and the ignored files a person may
  miss (.env and the like; dependency and build folders are left out of the
  list).

## Install & run

On a Mac or a Linux box with nothing on it — no Go, no Node, no checkout:

```bash
curl -fsSL https://github.com/dev1antdev/remuda/releases/latest/download/install.sh | sh
```

The script ([`internal/setup/scripts/install.sh`](internal/setup/scripts/install.sh):
read it first if you like) downloads the release binary for the machine's
OS and CPU (macOS and Linux, arm64 and amd64; on Windows, under Git Bash, `remuda.exe` alone — see *A Windows PC*), checks it against the
release's `checksums.txt` and refuses a download that does not match, puts
it at `~/.local/bin/remuda` and runs `remuda setup`: remuda-core installed
if missing (the terminal runtime your agents run in, and the one the page
looks at), and remuda as a background service on `127.0.0.1:7317`. On a Mac
the page then opens in your browser, signed in; elsewhere the sign-in link
is printed. Nothing asks for sudo, and the same line run again is the
upgrade. What it cannot do for you is install a coding agent — Claude Code,
Codex, Gemini CLI or Kimi Code — and sign you in to it: do that, and
"Update everywhere" or `remuda setup` picks the agent up. (git, which worktrees and the Changes
lens use, comes with Apple's Command Line Tools: macOS offers them the
first time git is called.)

Arguments go to `remuda setup` (`… | sh -s -- -tailscale`);
`REMUDA_INSTALL_VERSION=v0.5.1` picks a release instead of the newest and
`REMUDA_INSTALL_ONLY=1` stops after the binary.

With the binary in hand, the pieces by name:

```bash
remuda setup                      # remuda-core installed if missing, this
                                    # binary to ~/.local/bin and the service
                                    # running it
remuda setup -host studio.remote     # the same on a remote machine over ssh; one
                                    # without remuda fetches the release for
                                    # its own OS and CPU
remuda code [-host studio.remote]    # code-server, for the Code mode
remuda core [-host studio.remote]    # remuda-core alone, the terminal runtime
remuda uninstall                  # the way back (below)
remuda -h                         # all of it, and the server's flags
```

### Uninstall

```bash
remuda uninstall          # remuda: the service, the binary, the log
remuda uninstall -all     # and your data, code-server, remuda-core and herdr: nothing left
```

It first lists what it found — what would go, and what stays unless you
say so — and asks before removing anything (`-yes` skips the question,
`-n` only shows the list, `-host` does it on a remote machine). remuda's
own things always go: the launchd / systemd service, `~/.local/bin/remuda`,
the log, the ssh connections it holds open. Four things are more than
remuda's own and go only by their flags:

- `-data` — the state folder: the token, the schedules, saved
  prompts, push keys, the tailnet node's state (the node itself stays
  listed in your Tailscale admin console until you remove it there).
- `-code` — code-server: its service, the release under `~/.local/opt`,
  and the editor's own settings and extensions.
- `-core` — remuda-core: its core — **which ends every terminal running
  in it** — the binary and its `rc` link, and its state and config folders.
- `-herdr` — herdr: its hooks in your agents' settings, its server —
  **which ends every agent and shell running in it** — the binary (through
  Homebrew when that is where it came from) and `~/.config/herdr`. A
  remuda you started by hand is stopped with it, since it would start
  herdr's server again; without `-herdr` it is only pointed out.

`-all` is the four together. What no command can reach is said at the
end: the page's sign-in and preferences in your browser, and the files
you attached in chats (each project's `.remuda/uploads`).

remuda-core is installed by its own installer, the pinned release with its
checksum verified, into `~/.local/bin`; a fresh one starts nothing until
remuda connects to it, and one as new or newer is left as it is. A new
remuda, from a release or deployed from the page, brings an installed
remuda-core to the version it pins in the same job. On a Mac,
remuda-core's releases are signed with remuda-core's own certificate, so macOS
asks once for each kind of access its terminals' programs need (Documents,
Photos, network volumes and so on) and remembers the answer across updates;
terminals opened before the first signed version still run that older build
and may be asked again until they are closed.
Updates — remuda-core, Claude Code, Codex, Gemini CLI, Kimi Code,
OpenCode, code-server and remuda itself on a remote machine — run from
the page: the ⓘ beside a machine names what is out of date on one line
with an "Update…" button that opens the machine's picker, the ⋯ menu has
"Updates…" with one "Update…" row for everything chosen in that picker
and its own rows for the rest (MCP, deploying remuda, restarting chats);
each shows the exact command first and streams its output. **An update
never touches the chats running the agent**: restarting them is yours.
"Restart Claude Code chats" restarts every one of that agent's chats on
the machine — Claude Code is told its own `/restart` and comes back on
the installed version with the conversation kept, in place; the others —
and a Claude Code that does not have the command yet — are asked to leave
(their own `/exit`) and started again in the same pane with the session
resumed (`claude --resume`, `codex resume`, `gemini --resume`, `kimi
--session`); a busy chat is restarted a little after it finishes, and a
message half-typed in a chat's box is lost. A chat booked for later keeps
its place across remuda's own restart — the booking is remembered in the
state dir — so updating remuda in the same run does not cancel it. The
same restart is offered for one chat at a time from the workspace's ⋯
menu or the palette ("Restart Claude Code on its session…"): for an agent
that got stuck, the same restart in its pane, refused while it has a
question open or is still working.

**Fleet setup shows how every machine is set up, side by side** (the
Fleet place's second section, reached from the rail, the Updates dialog, the machine's ⋯ menu, the Server place or the palette):
a column per machine and a row per fact — each agent's version and how
it was installed, remuda-core, remuda and code-server, whether remuda's
MCP server is registered with
each agent, Claude Code's default model and fast mode, the
global `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` and
`~/.gemini/GEMINI.md`, and for every repository checked out on two
machines or more its branch, how far it is behind its upstream as of the
last fetch, and its `CLAUDE.md`, `AGENTS.md` and `.claude/settings.json`.
The value most machines share is the norm and the one that differs is
marked; a row's tooltip says what it is. Only the rows that differ show
until you ask for every fact. What an update remuda already has can fix
— an agent or remuda-core update, `remuda mcp
install`, code-server — is listed under
**Bring in line** with its command, and Run… opens that machine's Updates
on it; the rest (another CLAUDE.md, another default model, a checkout
behind) is said as what to do by hand. Reading it changes nothing: one
script per machine greps the agents' own config files (`~/.claude.json`,
Codex's `config.toml`, Gemini CLI's `settings.json`) and hashes the
files, no agent is started, and no file's content leaves the machine —
names, versions, hashes and flags only.

**After a reboot the chats come back too.** remuda-core restores its
terminals and remuda its workspaces and tabs, but every pane is a bare
shell again. remuda remembers which agent and which session each pane
ran, so when a machine's panes come back empty, the machine's ⓘ
turns amber — "3 chats stopped with the reboot: Claude Code in api,
Codex in web, …" — with a **Resume…** button, and a toast in the corner
says the same once. Either opens **Resume after restart**: a row per
chat with a tick, the agent, its workspace and machine, and the exact
command that brings it back (`cd ~/work/api && claude --resume …`), then
**Not now**, **Resume N** for the ones ticked and **Resume all**. Each
chat starts again in its own pane on its session (`claude --resume`,
`codex resume`, …), one job whose log sits under the machine's recent
jobs; a pane whose folder or session file is gone, or that runs
something else by then, is skipped with the reason — a session under a
folder the agent named for itself (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) is
still found there, because remuda keeps the folders and files it read.
Each comes back with the model and the
safe arguments it ran with, as far as remuda knows them to be safe — the
model as it last was, even after `/model`; what a resume leaves out is named
under its row, in the job's log and in the activity, never its value. An
agent that leaves right after it starts is not counted as back: the chat
stays listed. A chat whose conversation turned out to be open in its pane
already waits in Reopen a closed agent (Alt+Z). Nothing starts until you
press a button — unless
you tick **Resume automatically next time** (in the dialog, or in
Settings › Sleep and resume): then the chats a reboot stopped come back
by themselves, and the activity says what came back. A chat you left
yourself is never offered back.

Once a machine runs its agents in remuda-core instead of herdr, the
agents herdr was running there, and those of a workspace asleep in herdr,
wait in the same dialog, marked **from herdr** — "2 agents from herdr on
GOG can carry on" — and each comes back in a tab of a workspace on its
folder; nothing resumes them by itself. While herdr's server still runs
on that machine, its agents may still be on those conversations, so
Resume refuses and offers **Stop herdr's server on GOG…**: after its
confirm every agent still running in herdr there stops, herdr stays
installed, and you press Resume again.

**herdr stays installed, and is the way back.** remuda-core and herdr are
separate runtimes: moving a machine to the core stops nothing herdr still
holds, and herdr's own saved session — its workspaces and the agents in
them — is left where it was. The last release that speaks herdr, **v0.17.0**,
is the rollback build. The order:

1. **Stop what starts agents by itself** — schedules, a project's queue and
   pipelines, arenas — so nothing starts while you move.
2. **End every agent in remuda-core on every machine, and wait for it.**
   Sleep each workspace and wait for its job to finish, or end the
   agent's program in the core; never close the workspace, since a closed
   one leaves the core's document. Sleep marks a workspace asleep before
   its job is done and leaves agents with no resumable session running, so
   read the job's last lines and the core's terminal list: every affected
   agent, idle ones too, must have exited before the next step. The core's
   agents and herdr's would otherwise run in the same folders.
3. **Put v0.17.0 on the cockpit**, the machine that serves the page, and
   start it. It speaks herdr again: it starts herdr's server on every
   machine it reaches, that server restores its own saved session — the
   workspaces, and the agents it was running, each on `--resume` — and
   the page lists them as before. Make sure the rollback service does not
   run with `REMUDA_CORE=1`: v0.17.0 reads that setting too, and would
   keep to remuda-core.
4. **Turn the schedules and queues back on** once the roster is back.

Work made after the move is not in herdr's session, and is not on the page
after the rollback. The workspaces you did not close stay in the core's
document, their terminals kept and back as shells when the core next
starts. The agents' conversations stay in each agent's own store — Claude
Code's files under `~/.claude`, Codex's rollouts, Gemini CLI's chats — so
install the current release again and the workspaces are listed again:
**Wake** a workspace you slept (or open it, with Wake on open switched
on), **Resume after restart** a chat a reboot stopped, and **Reopen a
closed agent** one you closed. A workspace you closed before the rollback
is gone from the document; open a workspace on its folder and start an
agent on the conversation there. Nothing in your transcripts is deleted
and nothing has to be reinstalled. Activity's read marks are lost on the
way back: every entry reads as read.

**Put a workspace to sleep, wake it later.** "Sleep…" in a workspace's
⋯ menu (or the palette) asks every agent in it to leave the way you
would — its own `/exit` or `/quit`, an Esc first for one still at work
— and keeps a note of each conversation; the shells, panes and tabs
stay where they are, and the card in the sidebar dims and says
**Asleep**. When an agent is still working or waiting for your answer,
it asks first: "Sleep api? Still busy: Claude Code is working…
Sleeping interrupts them. Waking resumes their conversations where they
stopped." **Wake** in the same menu starts each agent again on its
conversation in its own shell — never in a shell where something else
runs — and in a new tab of the workspace when its pane was closed; it comes
back with its model and safe launch arguments, and what is left out is named
in the log and the activity. What could not come back stays asleep and the
toast says why. Switch on
**Wake a sleeping workspace when I open it** in Settings and opening
one of its panes is enough. A workspace asleep is not offered back
after a reboot or as a closed agent: it waits for its own wake.

**Put an idle agent to sleep, its workspace awake.** Choose a timeout in
Settings › Sleep and resume (**Put an idle agent to sleep after**, Off by
default). A Claude Code that has finished, that nobody has open, with
nothing typed in its prompt and nothing running in the background leaves
on its own `/exit` after that long, its shell, pane and tab kept and the
sibling panes running on. Its line in the sidebar stays, under a moon,
with an unread dot when its finish was never looked at. Opening its pane
shows a waking panel over a read-only terminal and resumes the same
conversation; if that fails, the panel says why and offers **Wake again**
or **Open its shell**, and a notice over the shell offers **Wake**. Only
Claude Code in this version, and only while remuda is running.

**Closing the tab on screen lands beside it.** When the pane on screen
goes — its tab or workspace closed here or anywhere else, its shell
exited — the page shows the tab to its right, else the one to its left;
when its workspace went with it, the workspace beside it in the same
folder as the sidebar shows them (else the nearest card on the same
machine). It never jumps to some other project just because that one
comes first.

**A tab closed by mistake comes back.** When a tab or a workspace with
an agent in it closes — from remuda or anywhere else — remuda keeps the
agent's session for a while (the last 20 per machine). Right after a
close made here a toast offers **Reopen**; later, **Alt+Z** or "Reopen a
closed agent…" in the palette lists them, newest first, and one click
starts the agent again on its own conversation, in a tab of its
folder's workspace or a new workspace when that one is gone.

remuda watches its own releases on GitHub too (one request every six
hours, none with `-no-version-check`). When a newer one is out, the ⓘ of
every machine behind it says so with a **Download & install** button, the
Updates dialog lists it, and a toast in the corner says it once. The
machine downloads the binary for its OS and CPU itself, checks it against
the release's `checksums.txt`, has it bring an installed remuda-core to the
version it pins (a machine without a core gets none, and if this fails
nothing is replaced or restarted), installs it as `~/.local/bin/remuda` and
restarts the service; the remuda serving the page restarts itself two
seconds after its install, and the page offers a reload. Pull requests land
on the `release` branch, which is built and tried as a whole; a release
fast-forwards it into `main` — so `main` is always what is out — and
`make publish` there pushes the tag, and the Release workflow
(`.github/workflows/release.yml`) builds the six binaries (two of them `remuda.exe` for a Windows PC) and
`checksums.txt` and publishes them under it. CI
(`.github/workflows/ci.yml`) runs the build, the tests, the TypeScript
check, `govulncheck`, `npm audit` (the page's own dependencies must be
clean; the build and test tools' advisories are reported, not fatal) and a secret scan of the whole history
on every push to `main` or `release` and every pull request, and on
`release` the end-to-end smoke as well: a throwaway remuda-core, a remuda of
its own and headless Chrome, a scratch workspace typed into and read
back, then every screen drawn at a desk's width and a phone's in English
and Russian and checked for its place on the screen — nothing past an
edge, nothing sideways, no console error (`make e2e` runs the same thing
on your machine, touching nothing of yours). A job on GitHub's Windows
runner is the Windows PC of the fleet: remuda-core.exe and its ConPTY
installed by the release's checksum, the runner's own OpenSSH server running
commands in Git Bash, and the cockpit's side driven against it — a terminal
in the core reached by `remuda-core.exe connect` over ssh, the connection's
probe, the vitals, the door, keep-awake, the Changes lens, the file viewer, the search,
`remuda setup -host` and a release's install beside a running
`remuda.exe` — its answers kept as the unit tests' fixtures.

The long way, piece by piece:

Requirements: Go 1.27.4+, Node 22.13+ (22.x, build only), remuda-core 0.3.0+ installed
(its core need not be running: `rc connect` starts one where remuda reaches).

```bash
make build        # builds web UI + go binary into bin/remuda
./bin/remuda      # listens on http://127.0.0.1:7317
```

Flags: `-addr`, `-code-port`, `-server`, `-tailscale` and `-h` for the rest. It speaks remuda-core to every machine: herdr is neither asked nor kept.

### Remote machines

**+ PC**
in the sidebar adds a machine by any ssh destination your OpenSSH reaches
with keys. remuda brings up one `ControlMaster` to it, looks for
`remuda-core` (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`,
`/usr/bin`), and speaks its protocol through a `remuda-core connect` over the
master — one connection, one place for RPC and the terminals — or says
`remuda core -host H` when none is installed there. Every
script goes over the session's stdin, so a machine whose login shell is
fish or tcsh, or whose sshd is Dropbear, runs it as written. Nothing is
installed on the remote; removing a machine tears the SSH connection down
and touches nothing there.

On first run remuda generates an access token (stored at
`~/Library/Application Support/remuda/token`, 0600) and prints a sign-in URL.
Every request needs the token — as the printed `?token=` link once per device,
or `Authorization: Bearer`. A browser that signs in becomes a **device**: its
HttpOnly cookie carries a secret of its own, never the token, and Settings ›
Devices lists every one ("Chrome on macOS", "Safari on iPhone", renameable,
with when it was last seen and from where). Lost a phone? Revoke that device
there, or sign out every other device at once; the rest keep working and the
token stays what it was. To add a phone or another browser without handing it
the token, press **Make a code** in Settings › Devices on a device already
signed in and type the code (like `ABCD-EFGH`) on the new one's sign-in page.
It works once, within ten minutes, while that device stays signed in, and
makes a device of its own; **Make a code** is off until the shown code is
cancelled or ends.

**The agents' key.** The agents on every machine get a key of their own, tied
to that machine, that opens a read of what the other agents are doing — the
roster and a conversation's recap — and lets its agents post their progress
lines on their own machine's cards, and nothing else: remuda places it,
with the address to reach it at, in the machine's own state dir (on a remote,
over the same SSH connection, with this remuda's port forwarded back to the
machine's loopback), and `remuda mcp` there reads the two
files. Settings › Devices lists the keys, one per machine, with a Revoke each.

**Viewer links** sign a screen in to look only. Make one in Settings ›
Devices under a name — "the office TV", a colleague's — and open it where
the viewing happens: that browser gets the sidebar, the chats,
the screens and their timelapses, the usage and Activity, and nothing that types or
changes — no composer, no keys, no question buttons, no Changes lens, no
Jira; the Git lens draws its graph and opens no menu; the terminal lens is a live attach of its own, which only
watches, and the file viewer opens only files inside the machines'
workspace folders — none at the home folder or above it, none of remuda's
own, and never `~/.ssh` or remuda's state folder. Every call past that is refused with "this link is for
viewing only", a viewer's look marks nothing as seen, and the header says
*Viewing only*. The floating terminal is yours alone: a
viewer link does not see it, its screen or its timelapses. It reads the conversation each pane is in, not the earlier
sessions of a folder. The link is shown once; revoking it signs every screen it
opened out at once, and the pairing link opened on such a screen makes it
a device of your own.

### A Windows PC

Claude Code (or Codex, Kimi Code) running natively on a Windows PC — to
build Windows apps — is a machine of the fleet like any other: the cockpit
on your Mac, Linux box or Raspberry Pi reaches it over ssh, and you open it
from the Mac and the phone as usual. remuda never serves the page from
Windows; on the PC it is `remuda.exe`, the helper the cockpit runs there.

Once, on the PC:

1. **Git for Windows** (<https://git-scm.com/download/win>) — Claude Code
   needs it anyway (its Bash tool is Git Bash), and remuda's scripts run in
   it too. Then **Claude Code**: `irm https://claude.ai/install.ps1 | iex`
   in PowerShell, and sign in.
2. **The OpenSSH server**, a Windows optional feature: Settings › System ›
   Optional features › Add a feature › *OpenSSH Server*, or in an
   administrator PowerShell
   `Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0`, then
   `Start-Service sshd; Set-Service sshd -StartupType Automatic`.
3. **Git Bash as the shell ssh runs commands in** — one line, in an
   administrator PowerShell:

   ```powershell
   New-ItemProperty -Path "HKLM:\SOFTWARE\OpenSSH" -Name DefaultShell -Value "C:\Program Files\Git\bin\bash.exe" -PropertyType String -Force
   ```

   remuda never writes this itself and never elevates. Without it, the
   cockpit says so and names this line.
4. **The cockpit's key**: the public key of the machine remuda runs on goes
   into `C:\Users\<you>\.ssh\authorized_keys` — or, for an account in the
   Administrators group (most home PCs), into
   `C:\ProgramData\ssh\administrators_authorized_keys`, readable by
   Administrators and SYSTEM alone:
   `icacls C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"`.
5. **A way to reach it**: Tailscale on the PC is the easy one; add it to the
   cockpit's `~/.ssh/config` as a `Host pc` with its address and user.

Then, from the cockpit, two steps: `remuda setup -host pc` puts remuda-core and
`remuda.exe` there (`~\.local\bin\remuda.exe`) — no service: there is nothing on Windows for it to serve — and **+ PC**
in the sidebar, with that ssh host, adds it to the roster and connects it like the others (the core's own machine list is not read).
A PC added before remuda-core reached it offers **Install remuda-core** in its Updates.
`remuda mcp install -host pc` connects its agents to the roster, the recaps and their progress lines on the cards, and the
Updates panel offers the agents' updates and a newer `remuda.exe` from the release.

What works on a Windows PC: its agents in the sidebar, the chat with its composer and question card, the Changes lens and
the review, the file viewer and uploads, the vitals (memory, disk, load,
the Windows edition), keep-awake while agents work, the search and the
usage report, its agents' door to the roster and the recaps, the restarts after an
update, the worktrees and their leftovers. Its terminal is live like any
machine's — remuda-core attaches there. **No Code mode**
(code-server has no Windows build: open the folder in VS Code there),
**no previews** yet (Windows does not say which folder a listening
process runs in), and the work is not moved to or from a Windows machine
with *Move the work to another machine*. remuda reaches the PC's
remuda-core through `remuda-core.exe connect` over ssh, and every terminal
there is the core's, live like any machine's.

## As a background service on a Mac or Linux box

```bash
make deploy HOST=studio.remote     # the right binary → ~/.local/bin/remuda there
make service HOST=studio.remote    # launchd LaunchAgent (macOS) / systemd --user (Linux):
                                # 127.0.0.1:7317, starts at login, restarts if it exits
make service                    # the same on this machine
```

Logs: `~/Library/Logs/remuda.log` (macOS) or `journalctl --user -u remuda`.
`remuda uninstall` removes the service and the rest (see Uninstall above).

### Backups of the cockpit

Everything the cockpit keeps lives in its state dir: the
schedules, budgets, recipes, scenes, webhooks and settings, the signed-in devices,
the agents' keys, the push keys and its Tailscale node — but not the
cockpit's own token. On a
Raspberry Pi that is an SD card. **Settings › Backups** copies it every
night (at a time you pick, in the cockpit's own zone) to another machine
of your fleet, into that machine's remuda folder under
`backups/<cockpit>/`, the newest 14 kept by default; *Back up now* takes
one at once, and a failed run sends a notification. The databases are
copied through SQLite itself, so a copy is consistent while the cockpit
runs. From a shell:

```bash
remuda backup now                  # through the running service
remuda backup list                 # the copies on the target
remuda restore remuda-20261105T033000Z.tar.gz   # the service stopped first
```

`restore` refuses while a remuda serves the state dir, moves the dir as it
is aside (`…/remuda.before-restore-<time>`) rather than deleting it, and
keeps the backups that machine holds for others. Restored on a new
machine, the cockpit keeps its Tailscale address, so every device stays
signed in — never run the old one and the restored one at the same time.
A backup holds no cockpit token: the copy is written 0600 into a 0700
folder on your own machine, and a restore mints a new token on its next
start, so a page or an API client holding the old one signs in again. It
holds remuda's state dir alone: the
machine's own `~/.ssh` — its key and the hosts it reaches — is not in
it, so a cockpit restored on a new machine needs that machine's key let
in on your other machines again. A server (`-server`, below) keeps no
copies on its own disk; pick one of its machines. The agents' timelapses
(below) stay out of the copies, and a restore on the same machine keeps
them.

### A server that only serves the page

A small box that is always on — a Raspberry Pi — can hold the cockpit
for every browser and phone while the agents run on your other
machines. Run it as a server:

```bash
remuda setup -host pi.remote -server -tailscale   # no remuda-core there; the unit runs remuda -server
```

`-server` (or `REMUDA_SERVER=1`) keeps the machine remuda runs on out of
the cockpit: it is not in the sidebar or any picker, no
workspace starts there, and no remuda-core is installed there. Its
health stands behind **Server** on the rail instead — load, disk,
memory, temperature, the CPU's clock and a Raspberry Pi's throttling
(under-voltage, capped clock; the full firmware word where `vcgencmd`
is readable, the under-voltage alarm alone where it needs root) with the
day's sparklines — and the icon turns amber or red when the box is
warm, throttled or full. Add the machines the agents run on with the +
beside Machines.

A box that already runs remuda keeps its binary through setup, so update
it first — *Download & install* in its Updates — to a release that knows
`-server`; run `remuda setup … -server` from that release too. Setup
refuses a remuda older than the flag and leaves the running service as
it is. A herdr already installed there stays, unused; its Updates offer
remuda's own release alone.

Every machine's ⓘ shows the same body now (memory, temperature, clock,
throttling, and a laptop's battery — how full, on battery or on its
charger, read with `pmset` on a Mac and the power supply class on Linux,
no sudo), and **Update everywhere** in Updates opens every connected
machine's pending updates with a tick each — you untick what you do not
want and run the rest one after another: the agents, code-server,
remuda-core, remuda's release, each command shown first, the cockpit
itself last. Opened from one machine's Updates it lists every update
that machine offers — the ones with something newer ticked, the rest to
tick by hand.

## Docker / Portainer

For a **Linux host**: the container serves the page only and reaches every
machine's remuda-core over ssh (nothing of the agents runs in it):

```bash
cp .env.example .env     # HOST_HOME, UID/GID, optional token and projects root
docker compose up -d     # http://127.0.0.1:7317
```

In Portainer: add the repository as a stack, set the same variables in the
stack environment. The image carries `remuda`, `ssh` and `git` (its home is
still `/home/herdr`, so a stack already running keeps its state and keys); it mounts
the host user's `~/.config` (remuda's state), `~/.claude` (transcripts),
`~/.ssh` (remote machines) and the projects root (file viewer), all at the
same paths as on the host, running as that user's uid.

```bash
docker compose --profile test run --rm test   # go vet + go test + tsc
docker compose --profile dev up dev           # go run on :7317, Vite HMR on :5173
docker build --target runtime -t remuda .   # just the image
```

## Code — VS Code in the browser

The **Code** mode frames [code-server](https://github.com/coder/code-server)
(VS Code served over HTTP, MIT) running on the machine you pick — the editor
for the workspace's folder, or for **every workspace on the machine at
once** (the picker's first row, and the default past one folder: remuda
writes them into one `.code-workspace` on the machine and keeps it in
step as workspaces come and go) — with its own terminal, git and
extensions (from Open VSX). Each machine runs its own copy, bound to `127.0.0.1:7320` with
no auth of its own; remuda is the door: `/code/<machine>/` goes through
the same bearer token, locally to the port, remotely through a port
forwarded over the ssh master the roster already uses. A file from the
files rail, from a row of the Changes lens or from the file viewer (at
its line) opens here — in the editor already on screen when there is
one, through code-server's own command line, so nothing reloads. The
Code bar's **Follow** opens every file the agent on screen finishes
editing, as it happens; **Reload the editor** gives the folder a fresh
frame when the connection was lost. The editor wears the page's own
theme, following the switch, through that theme's own extension, which
remuda installs from Open VSX (Solarized Light is VS Code's own; Tokyo
Night Day wears Tokyo Night's light theme, and Flexoki, which has no
extension there, VS Code's Default Light Modern); and when a
machine's code-server
is older than the release remuda carries, the ⓘ says so and Updates
offers the upgrade. Install it on a
machine with

```sh
remuda code                      # this machine
remuda code -host studio.remote     # a remote one, over ssh
remuda code uninstall            # its service off again; status asks how it is
```

(the binary carries the script, `internal/setup/scripts/install-code.sh`:
it downloads a pinned release, verifies its checksum on all four
platforms, installs a launchd / systemd user service; `make code [HOST=]`
from a checkout is the same thing). The editor stays
mounted behind the other modes, so switching back does not reload it.

One thing to weigh before opening it on a machine: the editor runs inside
remuda's page, as this origin, so whatever runs in it — an extension, a
repository's own workspace settings — can reach remuda's API as you, on
every machine here. remuda keeps its own token from the editor (the
cookie is stripped on the way to code-server), but the editor itself is
as trusted as this page. Open the Code mode only on machines you trust
with everything remuda can do; see SECURITY.md. A port served on the
machine opens from Previews, below, and not from the editor's Ports panel
or a localhost link in it: those would run on this page's origin.

## Previews — what the agents serve

An agent on GOG starts a dev server on `:3000`; **Previews…** in the
workspace's ⋯ menu (or the ⌘K palette) lists the ports the machine's
processes listen on — the workspace's own first (`3000 · node · vite`), the
other workspaces' after, the rest of the machine's folded away — and
**Open** shows one in a tab of its own. With `-tailscale` the port opens on
the cockpit's own tailnet name, the same number when it is free:
`https://remuda.<tailnet>.ts.net:3000`. A port of its own keeps the app's
absolute paths working, its live reload too, and keeps the app's scripts
off remuda's origin. Without `-tailscale` it opens on a port of the host
remuda listens on (`http://127.0.0.1:41000`…), which a browser elsewhere
reaches through a forward of its own. Only the browser signed in to remuda
gets in — a viewer link does not — and remuda's cookie never reaches the
app. Nothing is listened on by itself: a preview opens at your Open and
closes after half an hour unused.

When a pane announces a dev server itself — Vite's `Local: http://localhost:5173/`,
Next's, `python3 -m http.server`'s, uvicorn's, a plain `listening on :3000` —
the corner says so once ("web serves on :5173 · Preview") as soon as the port
really listens; Preview opens it the same way. Nothing opens by itself.

## Triggers — what a pane prints

remuda-core watches what every pane prints and tells remuda the moment a
line matches. Built in: the dev servers above, and **tests that failed** —
go test, jest, vitest, pytest, cargo, mocha, rspec — one push per pane, never
while its agent is still at work on them or while you have its terminal open,
then not again for half an hour. **Triggers…** in a workspace's ⋯ menu (or the
⌘K palette) adds your own: a line to look for — text as written or a regular
expression — everywhere, on one machine or in one folder, and what it does: a
push, a row in the activity, a preview offered, or the task whose agent runs
in that pane moved to a column (`ready for QA` → Testing). Test tries a rule
on a pane's last 500 rows before you save it. A regular expression is read the
way the core's does — `\w`, `\d` and `\b` know every alphabet, Cyrillic too —
and one the core would refuse or read otherwise (`\<`, `\12`, a bare `{`) is
refused when you save it, with what to write instead. A muted workspace's
triggers stay quiet, though a task still moves. The webhooks hear them as
"tests that failed" and "a trigger of yours".

## Timelapse — forty minutes of an agent's work in thirty seconds

While an agent works, the cockpit reads its screen every 4 seconds — the
way a viewer's screen does, without attaching, so the pane is never
resized and no terminal slot is taken — on every machine, whether or not a
page is open, and keeps a frame only when the screen moved. When the turn
ends (the agent at rest, asking you something, its pane closed, its
machine out of reach for two minutes — a laptop asleep) the
recording is written once, gzipped, under the cockpit's state dir in
`timelapse/<machine>/`; a turn still going is written again every ten
minutes, so a power cut loses no more than that. **Timelapse…** in the
View menu of the chat and the terminal (or *Timelapse of this pane…* in the
⌘K palette) plays it back: 10×, 30× or 60× the turn's own time, or a frame
at a time, a scrub bar over the turn, ← → a frame either way, Space to
pause, the pane's recordings and those of the earlier panes in its folder
to pick from — and **Export as GIF**, drawn in the page in your theme's
terminal colours. A turn under a minute is not kept, a recording holds at
most 900 frames and 8 MB of screens while it is recorded (a longer turn,
or one whose screen scrolls, is thinned evenly), each pane keeps its 20
newest and the folder 200 MB, the oldest going first. The recordings are
not in the nightly backups. **Settings › Timelapse** turns recording off
and says how much is kept, with *Delete all*; the player deletes one. A
viewer link plays them; under the screen-sharing mode a hidden folder's
are not shown. A second remuda started beside the real one with
`REMUDA_STATE_DIR` records nothing unless it is given `-record`.

*When did it print `migration failed`?* The player has a **find** of its
own: type a few words and it searches what stood on the screens of the
pane's recordings and its folder's — case-folded, with the colours and
cursor moves taken out — and takes you to the frame where the text first
appeared, paused, the text marked and its row drawn apart; the arrows
beside it (or Enter and Shift+Enter) step to the next place it stood, into
the next recording too. The **Search** panel lists the same over every
recording, above the conversations: each recording's first appearance with
the rows around it, when, how long it stayed and how often it came back, a
click opening the player right there. A search unpacks at most 64 MB of
recordings off the disk and runs at most three seconds, the newest first,
and says how many older ones it did not reach; what it read stays in memory
as text (up to 32 MB), so the next letter you type reads no file and the
same search again goes further. A text that wraps onto a second row is not
found across the break.

## Undo — an agent's turn taken back

The agent rewrote the wrong file, or the whole approach was a dead end:
**Undo this turn** in the ⋯ menu of its answer in the chat — or the undo
button in the Changes lens's head, which offers the folder's last turn
and the ones before it — puts the folder back as the turn found it. It
works for any agent, Codex and Gemini CLI as much as Claude Code, since
remuda watches the folder, not the agent: when the machine says an agent
pane starts working remuda reads the folder's git state on its machine, and
again when the pane comes to rest, and keeps what moved in between on
the cockpit. Reading writes nothing into your repository — no stash, no
object, your index untouched.

The dialog shows each file and what happens to it — put back, brought
back, removed because the turn made it — and the commits the turn made,
offered as reverts: `git revert`, a new commit each, newest first, so
nothing is lost, and said plainly when the branch was pushed already.
Your own uncommitted work from before the turn stays as it was. The
undo is refused while an agent is working in the folder, and refused,
naming the files, when anyone changed one of them after the turn — in
the editor, by hand, or with a commit since. The agent is told nothing;
it finds the files as they are next time it looks.

Each folder keeps its last 10 turns, and the cockpit at most 200 MB of
them in all, the oldest going first; a turn whose changes weigh over
16 MB is listed but cannot be undone. The turns are not in the nightly
backups. A second remuda beside the real one keeps none unless it is
given `-record`.

## Git — the history as a graph

An agent's pane has a fourth lens beside Chat, Terminal and Changes:
**Git**, its checkout's history drawn the way VS Code's Git Graph draws
it (after the git-graph mod for Herdr Desktop). Every branch is a lane
in your theme's terminal colours, a fork or a merge a curve; each row
carries its labels — the checked-out branch first, filled and ticked, a
remote branch of the same name riding on it as `main | origin`, a remote
branch alone with a cloud, tags, a detached HEAD — then the subject, the
date (`now`, `12m`, `3h`, `6d`, `Oct 3`) and, when there is room, the
author and the commit. The labels take at most half the description so
the subject keeps its room; on a phone the lens is narrow, so a row shows
only its first label and a **+N** count of the rest, and every ref stands
in full in the commit's details. HEAD is a ring on a tinted row, merge commits are
muted, and while the tree is dirty **Uncommitted changes (N)** sits on
top, joined to HEAD by a dashed line; a click on it opens the Changes
lens. All branches or the current one, with or without the remotes,
300 commits at a time and 300 more at the end. It follows the checkout
by itself: a commit, a checkout or a new tag from any terminal redraws
it within a few seconds, and reading it never touches your index.

Click a commit for its details under the graph — hash, its refs by their
full names, parents, author, date, the message's body and its files with
their lines — and a file
for its diff, coloured and with the changed words marked. Right-click a
branch, a remote branch, a tag, a commit or the uncommitted row (a ⋯ or
a tap on a label on a phone, or on a ref in the commit's details) for
what git can do there: check out
(a remote branch asks the local name first), create, rename or delete a
branch, merge into the current branch, rebase it, cherry-pick, revert,
reset soft, mixed or hard, add or delete a tag, copy a name or a hash;
double-click a branch's label to check it out. Each asks first in a
small dialog — only a local checkout with nothing uncommitted runs at
once — red where it loses something: a hard reset names the files it
discards (every one, however many), and refuses to run if they changed
after the dialog opened; deleting a branch git calls unmerged asks a
second time.
When git refuses, its own words stay in the dialog. A merge, rebase,
cherry-pick or revert that stops on conflicts is left as it is, and the
lens says so with **Abort** and a way to the Changes lens to resolve
them. Nothing runs while an agent works or waits for an answer in that
checkout — the refusal says who — nor when the branch moved since the
graph was drawn; nothing here fetches, pulls or pushes, and nothing ever
forces. A viewer link sees the graph and no menu.
## GitHub issues — the repository's issues in the cockpit
**GitHub issues…** in the palette opens a repository's issues the way
GitHub lists them:
"GitHub · GOG · owner/repo" over a repository picker (the pane's own
repository by default, the ones you picked lately, the machine's other
checkouts), the **Open** and **Assigned to me** chips, a **Filters**
menu and a search field that both write GitHub's own qualifiers
(`assignee:@me`, `author:@me`, `no:assignee`, `label:`, `sort:`) into
the query you see, 25 issues a page. The panel stays on its repository:
a search naming another one shows only this one's issues. A row shows the number, the title
with its author and labels in their own colours, the assignees (assign or
unassign yourself from there), the state (close as completed or not
planned, or reopen, from there), how long ago it moved, and **Start** —
the New worktree dialog on a branch named after the issue, its agent
told the issue as background only and to wait for your word — or
**Open**, when a workspace's branch is linked to the issue (`git config
branch.<b>.remuda-issue owner/repo#N`) or named after it. The ⋯ copies its
link or reference and makes a task of it. A click opens the issue
itself: its timeline — comments with their writer's badge and reactions,
labels added and removed in one line, a rename, a mention, a commit, a
close — a comment box with Write and Preview, **Comment**, **Close with
comment ▾** and **Reopen** (when GitHub posts the comment but refuses the
close, as it does to anyone who may comment and not close, it says the
comment is posted and lets the box go), and beside it the assignees, labels,
milestone, the pull requests that close it and everyone who took part; a
link to another issue opens there too, with Back.
Everything goes through `gh` on the machine of one of the repository's
checkouts, as you, and only when you press it: remuda keeps what GitHub
answered for a minute, then asks with a conditional request (a 304 costs
none of GitHub's rate limit) for a quarter of an hour, and only then
reads it whole. Without `gh`, signed out, or with an origin elsewhere,
the panel says so in a sentence with what to run. A viewer link and an
agent's key cannot reach it.

## Agents see each other

Any coding agent remuda runs — Claude Code, Codex, Gemini CLI, Kimi Code —
can see what the others are doing through **MCP**: `remuda mcp` is a Model
Context Protocol server over stdio with three tools — `agents_list` (every
agent on every machine, its state and for how long, its last answer, its
pull request, its cost; the agent's own pane marked), `agent_recap`
(what one conversation came to, as the Recap dialog shows it), and
`progress_update` (a short one-line progress update for the agent's own
workspace, shown on its card beside the note you keep — the one thing
written there) — so an agent
looks before it picks up work, tells you when another is already on it and
says what it is doing. To reach another agent, it tells you.

One command registers the server with every agent on a machine, through the
agent's own CLI (`claude mcp add`, `codex mcp add`, `gemini mcp add`; Kimi
when its CLI can):

    remuda mcp install            # on this machine
    remuda mcp install -host gog  # on a remote, over ssh
    remuda mcp status

or the row **Connect the agents** under a machine's ⓘ → Updates. An agent
already running sees the tools once it is restarted.

How the agents get in: the remuda leaves an `agent-key` and an `agent-url`
in remuda's state dir on every machine its agents run on; the key — tied to
its machine — opens a read of the roster and a recap and posts its agents'
progress lines, nothing else, on the cockpit itself or
through its door forwarded over ssh (`REMUDA_AGENT_URL` and
`REMUDA_AGENT_KEY` override them, for a script of your own). When the
connection to a machine drops, the door opens again with the reconnect, on
another port while the old one is still held, and a running agent follows
it. An agent whose CLI cannot register a server gets the lines by hand — a
Claude Code `.mcp.json`:

    { "mcpServers": { "remuda": { "command": "/Users/you/.local/bin/remuda", "args": ["mcp"] } } }

Codex's `~/.codex/config.toml`:

    [mcp_servers.remuda]
    command = "/Users/you/.local/bin/remuda"
    args = ["mcp"]

**Upgrading from a version with remuda's own task list** removes
`tasks.db` from the state dir at the first start: the list moved to your
Jira site, and Settings › Jira plus the Jira place are where it is now.

## From your phone

The simplest way: let remuda join your tailnet by itself.

```bash
remuda -tailscale                      # or: REMUDA_TAILSCALE=1 make service
```

The binary becomes a node of its own (no `tailscaled`, no `tailscale
serve`), gets a MagicDNS name and a real certificate, and serves
`https://remuda.<your-tailnet>.ts.net`. The first start logs a login URL
(the desk's page shows it as a toast too); after that it reconnects on its
own. `-tailscale-hostname` names the node, `TS_AUTHKEY` skips the login
(an auth key from the Tailscale admin console). HTTPS certificates and
MagicDNS must be enabled in the tailnet's DNS settings. The loopback
listener stays for the desk.

Or keep remuda on loopback and bring your own transport:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:7317   # your tailnet only
# or
ssh -L 7317:127.0.0.1:7317 your-mac                       # plain SSH tunnel
```

Either way, open the address in the phone browser, sign in with the token, or a
pairing code from a device already signed in, once, then "Add to Home Screen" — it installs as a PWA.

**Never** expose the port directly to the internet.

## Security model

- Binds `127.0.0.1` by default; remote access is your tunnel's problem
  (Tailscale/SSH), not an auth system invented here. `-tailscale` is that
  tunnel built in: the node is only reachable from your tailnet, and the
  token is still asked for.
- Outbound: nothing, except (unless `-no-version-check`) one request to
  the npm registry and one to GitHub every six hours to learn the newest
  Claude Code, Codex, Gemini CLI, Kimi Code, OpenCode and remuda, so a
  machine can say it wants an update.
- Single bearer token, constant-time compared, no accounts. A signed-in
  browser holds a device cookie (a random secret, hashed on disk), never the
  token: a device is revoked in Settings without touching the others.
- A pairing code (Settings › Devices › **Make a code**) has 40 random bits,
  is kept only as a hash in memory, and works for one sign-in, within ten
  minutes, only while the device that made it is signed in; the newest
  code replaces any before. It is taken only from the sign-in form, never
  from an address — a messenger's link preview would use it up. The paired
  browser gets a device of its own, not the token; without a device store
  no code works.
- An agent's key (hashed on disk too) opens a read of the roster and a
  recap, and posts its agents' progress lines on its own machine's panes;
  it is refused at once anywhere else. One per machine, revocable in

  Settings; a revoked one is replaced when remuda next connects there.
- Cross-origin mutations rejected (`Sec-Fetch-Site`).
- Anyone with the token can type into your terminals — treat it like an SSH
  key.
- remuda changes your project's files only when you press **Undo this
  turn** and confirm: the files the turn changed are put back and its
  commits reverted with new commits — never a reset, never a force. Taking
  the turns' checkpoints writes nothing into the repository.
- remuda signals a process only when you press **Stop** on a port in the
  status bar and confirm: a SIGTERM to the pid that listens there now,
  looked up afresh — never remuda's, the core's, ssh's or Tailscale's own, nor
  an agent's (Claude Code holds a loopback port of its own), nor another
  user's.

A second copy beside the real one (to try `-tailscale`, say) gets its own
token, schedules and push subscriptions with `REMUDA_STATE_DIR=/some/dir`, and
places no agent door of its own, here or on your other machines, so the
agents keep talking to the real one (`-door` opens it anyway, `-no-door`
closes it for any instance). It records no timelapses of your screens and
keeps none of the agents' turns to undo (`-record` does both anyway).

## Development

```bash
make server    # go run, API on :7317
make dev       # vite dev server on :5173, proxies /api and /ws
make typecheck # tsc + go vet
make webtest   # vitest on the page's pure modules
make e2e       # the end-to-end smoke and the display checks: throwaway remuda-core + remuda + headless Chrome
```

When the page stalls — nothing clickable for a moment — the browser
console gets a line like `[remuda] The page stalled 4.2 s in Agents, chat
lens, local w1:p1` with the mode, the lens and the pane it was on, and a stall of
two seconds or more shows a toast saying so; paste the line into an
issue and the cause is half found.

## Status / roadmap

Working today (verified against remuda-core 0.3.0, local + a real remote
machine): multi-machine roster with its agent statuses, live
terminal (one attach per viewer, input, resize, find, touch key bar) on local **and
remote** panes, chat (the exact session file, remote transcripts
fetched by delta over SSH, thinking/tool folding, submit via the core's
`terminal.send`, approval nudge), workspace create/close through its
`remuda` document, add/remove remote
machines, token auth, PWA shell.

Also: new tab / new worktree / close from a workspace's ⋯ menu, tabs in a
strip above the pane, machines added by `remuda setup -host` or **+ PC**, and a
**file viewer** — click any path the agent prints in the terminal or chat to
open the file where it lives (local or remote), its code coloured in its
language, with a **Changes** tab showing its uncommitted `git diff`, coloured
the same way. The File tab marks what changed since the last commit at the
rows' edge — green for lines added, amber for lines changed, a thin red line
where lines were removed — and a click on an amber row or the red line shows
the old lines in place, in red, above the new ones; again hides them. A file
deleted since the last commit opens on its removal. A path is a link when it names a file
(`main.go`, `docs/plan.md`, `.env`), not a folder. A picture the agent
read or wrote — a screenshot it looked at, an icon it drew — shows as a
thumbnail under the call in the chat; a click opens it. **Subagents**: an
agent Claude Code spawns for a task (a fork, an Explore, a custom one)
shows under the call that started it — working, quiet or done, what it
is on this second or the first line of its report, how many tool calls —
and *Open* reads its own conversation.

**The files rail — the inspector:** one contextual area beside the chat and the terminal, in three tabs —
**Agent**, **Project** and **Prompts** — closed until you open it: the **Files** button in the tab strip at a desk
(or *Show the files rail* in the palette) opens it on the files and *Hide the files rail* closes it; an opened rail
stays open after a reload even with no files yet, and its width (drag its edge) is kept on the device, both
following the settings sync. A screen 920 px wide or narrower draws no rail: *Files…* in the View menu (or in ⋯ on
a phone) opens the same area as a sheet from the bottom at a press, never by a reload, and its ×, Escape or a tap
outside closes it without keeping it. **Prompts** is the conversation prompt by prompt (below), enabled while the
chat is on screen; the prompts switches open the inspector on that tab. **Agent** lists every file the agent edited or read
in this conversation, from its own tool calls — newest first, with how
many edits, when it last touched the file and a mark when that last edit
failed. A click opens the file with its uncommitted diff; the code button
opens it in the Code mode, VS Code on that machine. Edits an agent made
through shell commands are not its tool calls: the Changes lens shows
those. **Project** is the workspace's folder as a tree, each folder read
when you open it, folders first: a changed file is coloured and lettered by
what git says of it (green new or added, amber modified, red deleted or in
conflict), a folder holding changes is amber with a dot, what git ignores is
dimmed, a link wears a link mark, and every file and folder its icon from
VS Code's Material Icon Theme (the light ones on a light theme). It reads
itself again every ten seconds while on screen and soon after the agent did
something. A row's ⋯ or a right-click: Open, Open in the editor, Show
changes, Copy relative path, Copy full path, and **Send to agent…** — pick
an agent, say what it should do, and it gets that with the file's path (not
its text, so it reads the file as it is by then) — an agent on another
machine is told which machine the file is on. A folder lists its first
500 entries. Nothing in the tree writes a file. Hidden on a phone.

**Full screen** (View › Full screen, ⌘⇧↵ on a Mac or Ctrl+Shift+↵ elsewhere — from the
terminal and the composer too — or the palette): the header,
the sidebar and the rail go and the lens takes the whole screen — a
terminal on the whole monitor, a chat on the whole phone. The tab strip
stays with its tools (at a desk the lens switch too), now leading with
the count of the other agents that need you and a **Leave full screen**
button; on a phone, or with no pane, that row sits at the top of the pane
area instead. Pressing the count opens the next agent that needs you and
stays in full screen; it never switches, focuses or sends anything by
itself. The terminal and the composer keep their own Esc: the chord, or
the button, leaves; an Esc nothing else took leaves too.

**Chat beside the terminal** (View › Chat beside the terminal, or the
palette): on a screen at least 1180 px wide with a mouse, the chat sits
on the left and the terminal on the right with a draggable edge between
them, so the conversation and the screen are read together. The lens
switch, or a click in either side, picks which one the tools, the find
and the keys serve; Changes still takes the whole area.

**Attachments:** the paperclip, a pasted screenshot (Ctrl/Cmd+V) or a drop
uploads into the pane's folder (`.remuda/uploads/`) and mentions the file
as `@path` in the message — Claude reads the image from there. In the
terminal lens the paths are typed, shell-quoted. Works for remote machines
too (the file goes over your SSH session).

**Push alerts** (🔔 in the header): standard Web Push with remuda's own
VAPID keys — the only third party is your browser vendor's push service.
remuda watches every machine's agents itself, so alerts arrive with the
app closed: *needs you* 10 s after an agent blocks on a question, *finished*
after every turn or only the long ones, as you choose. Answer at the desk
first and nothing is sent, and a finish you were looking at in remuda is
not sent either. **A notification takes itself back** once it no longer
stands — the question answered at the desk or on another device, the
finish looked at, the agent moved on: the Mac app removes it at once,
every open page of remuda closes it in its browser, and a phone with the
page closed has it closed by the next push it gets (a browser takes no
silent push, so nothing else can reach it). While the page is in front the
same alerts show in its corner, with Open and a sound of your choice — a
chime, or a doorbell when an agent needs you and a short rising run when
one finishes — so you see them whatever the system's notification
settings say. The alerts panel says what this
browser is and where it stands: notifications allowed or blocked (and
where to allow them, in the browser and in macOS or Windows), whether it
is subscribed to this cockpit, the last push sent and the last one
received; *Send a test* shows both. The Mac app tells you in its window
when the remuda it points at does not answer, and opens Settings for a
new address.
**A question is answered from the notification itself**: its push names
what is asked ("Bash command · rm -rf build") and carries the first two
choices as buttons in the dialog's own words — *Yes*, *No, and tell
Claude…* — so a permission is granted from the lock screen; before the
keys go, remuda reads the screen again, and a dialog that changed or
closed meanwhile is left alone and the page opens on the pane instead.
A tapped notification opens the pane in its terminal; the alerts panel
can make that the chat, or the lens the page was on, and the Mac app's
menu, an Activity row and Alt+N follow the same choice.
**Quiet hours** keep a device silent between two times of its own clock
(22:00 to 07:00, say); the Activity panel still keeps what happened, so the
morning starts with the list. Needs HTTPS (tailscale serve) or localhost;
on iPhone, the home-screen app. **A machine that drops off** gets a word
too: "GOG is away" with the reason once a remote has been unreachable
for two minutes, "GOG is back" with how long it was gone when it answers
again; a blip says nothing, and Activity keeps both.

**The Mac app** (`make mac` → `bin/remuda.app`, see `macos/README.md`)
is the same page in a window of its own, with what a browser tab cannot
be: a Dock icon with the Needs-me count as its badge, a menu bar item
that says who needs you — the dot in the colour of the most pressing
agent, the list with the first line of what each said, a click opening
its chat — native notifications with the phone's buttons (Open, Send
Esc, the question's own two choices), and ⌥⌘R to show or hide the
window from anywhere. It signs in by itself on the Mac that runs remuda
and is one more device of the alerts above, so quiet hours and the alert
settings apply to it; a remuda elsewhere is paired by its link in
Settings…. Not in it: dictation, a browser API.

**Read aloud** is the same panel's last switch: the browser's own voice
says what an agent answered when it finishes ("api: Tests pass."), that
one is waiting for you, or a watchdog note — while the page is open and
in front, in the voice you pick, a Russian one for a Russian answer.
Nothing passes through remuda; a reload says nothing.

**Webhooks** are the same panel's last section, for a phone without Web
Push or a channel the team reads: a Telegram bot (its token and your chat
id), a Slack incoming webhook, an ntfy topic, or any address that takes
JSON. Each one hears the kinds you tick — a question, a finish, a
watchdog note, a schedule, a task, a budget, a review, a
machine away or back, a backup that failed, a sign-in running out — with
the title, the body and a link back to the pane, built from the address
you set at the top of the section (your tailnet's is offered when there
is one). A Test button on each sends one; the row says when the last one
was delivered or why it failed. Quiet hours apply per webhook. The
secrets stay on the server in `webhooks.json`: the page sees a masked
address and whether a token is set, and nothing is sent anywhere you did
not name here.

**Mute a workspace** when one folder keeps pinging while you work on
another: the workspace's ⋯ menu offers *Mute for an hour* and *Mute until
tomorrow 09:00*. Until then its panes send no push, no webhook and add no
Activity row — a bell-off on the sidebar row says so,
with the time left in its tooltip — and the menu row reads *Unmute · 42
min left*. The mute ends by itself; the page's badge and read-aloud go on
as before, since they read the roster rather than the alerts.

**Changes:** a third lens next to Chat and Terminal shows the workspace's
uncommitted work — what `git diff` shows, plus new files — with what moved
since you last looked marked, and the commits made since. A merge or a
pull brings nothing into the list; only the work in the folder does. The
list stands beside the selected file's diff on a lens at least 720 px wide;
a narrower one shows the diff alone in one column and puts the list behind
the file count in the head. The first file is selected when the lens opens.
Tap a
line of a diff and write what should change; a few of those make a review.
A diff shows in one column or two (the old file on the left, the new on
the right) with the words that changed in a line marked, the code
coloured in the file's language, and the lens
walks by keys: `j` `k` through the files, `↑` `↓` the lines, `n` `p` the
hunks, `c` comments on the line, `o` opens the file there, `s` flips the
columns (a narrow lens is always one). A hunk shows three lines around a change; the `↑` on its `@@`
row unfolds ten more from the file, "all N lines" the whole stretch up to
the previous hunk, and the last hunk unfolds downward to the end of the
file the same way — the unfolded lines walk and take comments like any
other.
**The files sit in git's own groups** — Conflicts (in red), Staged,
Unstaged and Untracked, each with its count and Stage all or Unstage all —
and a file you staged and changed again is in both, each side with its own
counts and its own diff; someone who never stages sees the same lens with
clearer groups. Under the pointer (always on a phone) a row's counts give
way to `+` stage, `−` unstage and `↺` discard; a discard asks first,
naming the file and what cannot come back (an untracked file's discard
deletes that one file). The list can be a tree of folders — *Files as a
tree of folders* in the head's ⋯ menu — a folder holding one folder folded
into one row; that menu also holds *Two columns* (on a wide lens), *Look
again*, *Undo a turn…*, *Second opinion…* and *Mark reviewed*, and on a
narrow lens what the lens compares (on a wide lens that is the menu at the
head's start). At the foot of the list is the commit box: a message, **Commit staged** (or
**Commit all**, which stages the listed files first) and **Amend** behind
its chevron, which loads the last message into an empty box and refuses if
the latest commit moved since. **Skip hooks (--no-verify)** in the same
menu makes the next commit without the repository's pre-commit and
commit-msg hooks — for that commit alone, said under the box until it
lands. The secret check stands before a commit as
before Approve & commit: findings, or text it could not read (over its
size limits), hold the button back and **Commit anyway…** asks first. While it cannot commit — an agent working in
the checkout, nothing staged, an empty message or findings held back — the commit button is quiet, not the filled
one it is when it can, and the reason stands under the box. A failure keeps your message and shows git's own
words. Nothing is written while an agent works, asks or ends a turn in that
checkout — the lens names the agent — and every write is yours alone: a
viewer link or an agent's key reaches none of them. Under the box,
**Committed — not on origin/feature** lists what the remote does not have
yet (for a branch never pushed, against origin's default branch), each
commit opening its files and their diffs, and the top of the list says how
many commits there are to pull, as of the last fetch (remuda never
fetches). The head's scope picker reads the branch's whole work **vs its
base** instead —
the branch it was cut from, found by ancestry, with a pick to pin another —
read only. A conflicted file opens on its conflict blocks alone, yours
beside incoming at their real line numbers; you or an agent resolve it, and
staging it marks it resolved. On every theme a colour too faint on a
diff's green or red row is lifted just enough to read.
Each file can be marked **Viewed** from the head of its diff — kept on this
device for as long as the file's content is the same, and cleared by an
edit; the foot counts *Viewed n of N* over the work's files, the ones
unchanged since the last look count already, and a mark never moves the
saved baseline. Above the diff the lens keeps its warnings in sight: a
possible secret in Claude Code's settings files with the advice behind
**How to fix** (never the value), how many workspaces collide with the
work, and the second opinion's one line; each opens its details on
demand. A file with colliding lines has a one-line note above its diff naming the
lines of the base branch and the other workspace, with *Who lands first* unfolding the order under it; the
second opinion's comments are each one line too — the severity, the text, *Add to my review* and dismiss on one
row, the text opening whole on a press (a high comment starts open). The list and the diff scroll on their own and the foot never covers
a line. On a phone, a file you pick opens at its first change — the
detail alone scrolls the least that shows the first removed and added
lines, the warning stays in sight, and your own scroll is never moved
again; on a phone on its side the whole lens scrolls as one, the file
list behind the picker.
**Approve…** on the foot opens the dialog; approving tells the agent the work is reviewed and it can carry on (a
task it works on can move along) — pick *and ask the agent to commit* and
it is **Approve & commit**: the agent commits the reviewed work and says
so; pick *and ask it to commit, push and open a pull request* and it is
**Approve & open PR**: the agent commits, pushes, opens the pull request
with `gh` and names its link, which a task it works on picks up (a
verdict writes nothing itself; the lens's own Commit, below, does when you
press it); **Reject…** tells it
what to fix and to end the answer that brings the work back with the line
`READY FOR REVIEW` — when it does, the queue lists that workspace first,
marked *ready again*, and a push says so; both take a note and carry
your comments, and both start the next look from now. The comments can also go on their own,
to this agent or any other. "Mark reviewed" just clears the counts — the
agent hears nothing.
**No secret leaves through a commit you asked for.** Pick the commit or
the pull request and remuda first reads exactly what the commit would
carry — every changed line, staged or not, and every new file git does not
ignore; for a pull request also the commits not pushed yet — for private
keys, AWS, GitHub, GitLab, Slack, Stripe, Anthropic, OpenAI, Google,
Telegram, npm, Hugging Face, Groq, xAI, OpenRouter, SendGrid, Vault,
DigitalOcean, Docker Hub, PyPI, Shopify, Linear, Atlassian and age keys
and tokens, JWTs, Bearer and Basic credentials, passwords in addresses
such as `postgres://app:…@db`, and long random values given to a name
like `API_KEY` or `password`, leaving placeholders such as `<your-key>`,
`changeme` or `xxxx` alone. Anything
it finds holds the button back: the dialog lists each one by file and
line with the secret masked, a click shows its row in the diff, marked,
and **Send anyway…** goes only after a confirm that says how many. A check
that cannot run, or could not read all of the work, says so and names the
files (an attribute such as `*.env -diff` hides no text from it, except on
a git older than 2.41 or through the repository's own `.git/info/attributes`,
where a file it marks binary counts as unread), and Send anyway is the way past it too; a plain
Approve, Reject and Mark reviewed never wait. A line ending in
`gitleaks:allow` (or `remuda:allow-secret`) is let through, so a test
fixture can say it is one. The lens's risk strip also warns when Claude Code's
`.claude/settings.local.json` — where its "don't ask again" approvals
go, tokens in the commands included — is tracked by git or not ignored,
or when either settings file holds what looks like a secret, naming the
file and line and keeping what to do behind **How to fix** (never the
value). remuda writes nothing into the repository or `.claude` for
any of it.
**Second opinion** asks another agent — Codex for work Claude Code did,
Claude Code for the rest, or whichever you pick — to review the same
changes in a new tab of the workspace, told to change nothing and to
answer one finding a line. Its one line in the risk strip above the diff
opens the block; its comments come back under the lines they
name, blue beside your own, with how much each matters; *Add to my
review* takes one into your draft, *Add all* every one, *Dismiss* sets it
aside, and the ones on lines the diff no longer shows are listed apart.
Its tab closes once it has answered, unless you say otherwise; a Claude
Code reviewer denies whatever would wait for your permission and goes on
to its answer (a review only reads), unless you switch that off in the
dialog. Should it stop on what it was denied before answering, the block
says so and its tab stays, the denied calls listed there.

**Activity** (the bell in the header) is what happened while you were
away: every finish, question, watchdog note, failed schedule, trigger and
workspace ready for another look, from every machine — the same things the
pushes carry, kept whether or not a device is subscribed. It is an inbox
shared across your devices: every new entry is unread until you mark it
read — a row's own button marks it read or unread, a click opens its pane
and marks that entry read, and opening the panel marks nothing — and the
bell wears a dot while anything unread remains. It groups by time — Today,
Yesterday, then dates, newest first — or by agent: one section per pane,
ordered by its newest event, whose head opens the pane and carries its
unread count and "Mark read"; events that name no pane come last, and a
pane the roster no longer has reads "Closed pane". Chips at the top narrow
the list to a kind — questions, finishes, watchdog notes, triggers,
schedules, budgets, review, machines, what was sent — with an Unread
switch that keeps the unread entries and the questions an agent still
waits on, a select for the grouping, and a select to one machine, each
chip saying how many it holds; the bell's tooltip says when a filter is
on. "Mark all as read" in the panel's head marks everything the filters
show; the ⋯ menu clears the read entries (after a confirm naming the
count) — a question an agent still waits on stays, checked with its core
as the clear runs. The alert settings sit at the panel's foot. Everything typed into an agent through remuda is a
quiet row there as well — "iPhone sent «yes» to api · w3:p1" — so you
can see afterwards what went where from which device; those rows are
born read and light no dot.

**Code is coloured** in the chat's fenced blocks and in the Changes lens's
diffs — Go, TypeScript, Python, shell, JSON, YAML, TOML, CSS, HTML, Rust,
SQL, Makefiles, Dockerfiles — in Catppuccin's own mapping of hues over the
theme you wear, by a small highlighter of remuda's own, no library behind it.

**Diagrams are drawn:** a ```` ```mermaid ```` block an agent writes — a
flowchart, a sequence diagram, a state machine — shows as the diagram in
the chat and in a task's comments, in your theme's colours, with its
source a click away (Source); the file viewer draws a Markdown file and a
`.mmd` diagram too (Preview, beside File and Changes). Mermaid is loaded
only when a diagram is on screen; a block it cannot read stays code with
the reason.

**Between agents:** every assistant turn has a *Forward to another agent…* row in its ⋯ menu that sends its
text, headed "From *workspace*:", to any other agent on any machine — the
same dialog the Jira place uses to send an issue. **Message several agents** (✉ in
the sidebar head, or the palette) sends one text to the agents you tick —
everyone, the working ones, the resting ones, or by hand — each through
the chat's own path in turn, and says how each went; an agent busy with a
question refuses and is shown so, never queued. **Resume** an older conversation of a workspace: the chat lens's session picker lists them, and an older one picked there gets *Resume in a new tab* — a new tab in the same workspace with the agent started on that conversation (`claude --resume`, and the same for Codex, Gemini and Kimi). **Continue with another agent** (View menu, or the palette) hands the conversation to a different agent — Codex's take, a cheaper model, a fresh Claude when this one is stuck: a new tab in the same workspace, the agent you pick started there with the recap of the conversation and its last exchanges in full as its first prompt (how many is yours to say; the whole stays under 60 KB), the old pane left as it is, the handover noted in the activity. **Quick prompts** (⚡ in the composer, or under its ⋯ menu on a phone) are saved texts, for every folder or one, shared by all your devices; `{dir}`, `{branch}` and `{file, the handover noted in the activity. **Fork** a conversation (the View menu, the workspace's ⋯ menu, or the palette): Claude Code or Codex goes on from a copy of it in a new tab — the same history, a second path to try — while this one goes on as it is (`claude --resume … --fork-session`, `codex fork`). **Quick prompts** (⚡ in the composer, or under its ⋯ menu on a phone) are saved texts, the handover noted in the activity. **Move the work to another machine** (the workspace's ⋯ menu, or the palette) carries what an agent is doing to a clone of the same repository on another of your machines — close the laptop, carry on on the desktop: the branch and its commits (as a git bundle through remuda, nothing pushed), the staged and unstaged changes as they were and the new files land in a fresh worktree there, and the agent you pick starts in it with where the work came from and the gist of the conversation; every step shows as it runs, and the work and the agent here stay until you close them. **Quick prompts** (⚡ in the composer, or under its ⋯ menu on a phone) are saved texts}` in one become the pane's folder, its branch and the file you last opened. **↑**
on an empty line brings back what you sent before from this device to
that folder, newest first; ↓ walks forward and back to the line you were
writing.
**Quote**: select a piece of an agent's answer and a *Quote* button
appears beside it (or press Q) — the piece goes into your reply as a
Markdown quote, after whatever you had typed, so you answer one point of a
long answer without retyping it.
**The queue**: an idea for the agent while it is still working? Alt+↵ (or
the inbox button) keeps the text as a note above the box instead of
sending it. The notes are shared by every device signed in to this remuda,
per pane: a note queued on the computer is there on the phone in the same
pane's chat, at once. Each note has its own *Send*, *Send all as one
message* sends them numbered, and a click on a note edits it in place — its
place and its text on every device. Its ⋯ menu moves it up or down, puts it
back in the box or drops it. Nothing in the queue ever goes by itself; Send
goes to the agent the pane runs now, also after `/clear`. A device showing
an old queue is refused and shown the current one; a note whose send may
have gone is marked and cannot be sent again from the queue. After
upgrading, reload every open remuda tab: the notes a device queued before
move into the shared queue the first time that pane's chat opens there.
**A send whose answer was lost** (the connection dropped, the page reloaded, remuda restarted) is followed up over
the composer instead of leaving you to guess: a quiet "Checking whether the agent got it…" turns into "The agent got
it" and clears the draft once the server's receipt or the conversation's own transcript confirms delivery, or into
"did not reach the agent" with *Send again* when it certainly never was typed (or into a warning to look at the
conversation or the terminal before sending again when nothing can tell). Nothing is sent a second time by itself:
an unsubmitted paste is said so without *Send again*, and the attempts stay on this device, per pane, until you
dismiss them or a day passes. The transcript check covers Claude Code and Codex, whose session remuda knows.
**An unsent draft stays**: the text in the box and the files you attached
are kept on this device, per pane, and come back after a reload or a
restart while the agent is still in the same conversation (Claude Code and
Codex); a file that is gone since is marked, and emptying the box drops
the draft. Right after `/clear` or `/resume` remuda may take a moment to
notice the new conversation.
**Export** (View › Export as Markdown on the chat lens, or the palette) saves
the conversation as a Markdown file — the text as it is, thinking and
tool calls folded — to share with someone who is not in remuda.
**A table's cells copy themselves**: hover a cell (or press it for a
moment on a phone) and a copy button appears in its corner, taking the
cell's words as they read — the sure way, since the browser's own table
selection turns into whole rows the moment a drag leaves the cell.
**Find** (⌘F / Ctrl+F on the chat lens, or 🔍 in the tab strip) marks
every place a word occurs in the conversation shown and says "3 of 12";
Enter and Shift+Enter walk them, the current one brought into view, Esc
closes. It works on a transcript opened from the search too, and on the
terminal lens over the terminal's own rows, with the notice that says when
a match is only in older rows this terminal no longer shows — with ⌘F there as
well on a Mac and Ctrl+Shift+F elsewhere, since Ctrl+F belongs to the
shell: this browser's terminal scrolls to each match, alone, the match is marked on the screen, Esc gives it the
focus back, and on a phone the key bar has a search key.
**The timeline** (View › Timeline, on by default with a mouse) is one
track over the whole loaded conversation: every recorded event in time —
the prompts, the calls that read, edited or ran a command, a failed call
and the retry that fixed it, a question, a compaction, an answer
finished — with a long break drawn as ten minutes, so a lunch does not
flatten the day. A mark is coloured by kind and named in words: point at
it, or walk the columns with ← → Home End, and the line under the track
names the stretch in words; the live region speaks only what a press
picked. Enter or a press opens the stretch's events as a list, and the
Events button opens what is worth a look across the conversation —
failures, retries, questions and compactions, newest first; ↑ ↓ walk the
rows and Enter jumps to the turn that holds the event. A tap picks the
nearest column within 16 px so nothing has to be aimed at a tiny mark.
It works on a transcript opened from the search too, and a phone turns
it on from the View menu or the palette.
**The prompts list** (the switch at the timeline's end, View › Prompts,
or the palette) opens the inspector on its Prompts tab — a column beside the
chat at a desk, a sheet on a phone, and on a transcript opened from the
search its one tab — reading the conversation prompt by prompt, newest
first: when each prompt
went, the messages you sent while the agent worked on it, what it came
to ("done 16:02 · 4 min · ↓ 9.1k tokens · 3 files · 6 commands run",
the turn under way saying "working" and ticking), and the start of the
reply. Open a card (a click, or ↑ ↓ and Enter) to read the prompt and the
reply whole with the files it changed; the chat jumps to that turn.
**While Claude Code works**, the line over the composer says what its
own spinner says — "Refactoring… 2 min 14 s · ↓ 6.8k" — read off the
pane's screen with the permission mode. A message you typed while the agent worked shows in the
turn it reached, marked "Sent while it worked"; the search, the recap,
the handover and the export count it as yours. Each run of tool calls
is one card, a line a call: done, failed or running, what it was about,
how long it took, a chevron for its result, its path shown relative to the pane's
folder; the head above an answer says who answered — the agent's mark and name — and what it spent:
"4 min 12 s · ↓ 9.1k · 38k tokens · $0.42", the tokens it wrote as the CLI counts them and the cost at API
prices, with a red word only for a failure it never fixed or a call it repeated. A failure a retry fixed is said
once: in the run's folded line, or on the call's own line when no fold holds it. The ⋯ at the end of the head
opens Forward to another agent…, Copy link to this turn, Pin this turn and Undo this turn…; the person's message
has the same ⋯ beside its bubble with the link and the pin.
**Plan** — when the agent keeps a task list (Claude Code's own
TaskCreate / TaskUpdate, or TodoWrite), a quiet line over the chat says
how far it is and what it is on, in the agent's own words — "Plan 3/7 ·
Building the page" — and unfolds to the list, and in the conversation each change to the list is one
line, not a block of JSON. Read from the transcript, so a remote
machine's agent has it too.
**Dictation** (🎤; under the composer's ⋯ menu on a phone) uses the
browser's own speech recognition — Safari on iPhone, Chrome on the desk;
nothing passes through remuda.

**Type `/` or `@`** in the composer and a list opens over it: `/` as the first character lists the slash commands the pane's agent knows — Claude Code's own, your commands and skills under `~/.claude`, the project's under its `.claude` — and `@` lists the folder's files as git sees them (Codex and Gemini panes get their own command lists); ↑ ↓ walk, ↵ or Tab picks, Esc closes, a tap picks on the phone. **Switch the model** (View menu, or the palette) tells a Claude Code pane `/model` with Opus, Sonnet, Haiku or an id you type: the terminal shows the switch, the next answer's head names the model (its figures' tooltip, the one that explains them), and Claude Code keeps the pick as its default for new sessions, as its own `/model` does.

**Machines** carry the names setup gave them, and every remote one a
hue of its own — the edge of its block in the sidebar, a dot in the
palette — so three machines are told apart at a
glance; the ⋯ beside a machine
renames it for remuda (the Mac you sit at too), copies its SSH host, or
removes one you added here.

**A new workspace** names a machine and a folder; the folder is picked
from the machine's own folders (repositories marked, the workspaces
already there as quick picks) or typed. Under the agent, **Options**
unfolds what else to tell it: the model (Opus, Sonnet or Haiku for
Claude Code, or any model id; an id for Codex, Gemini and Kimi Code),
extra arguments as you would type them after the command
(`--permission-mode plan`), and a first prompt, which remuda hands over
once the agent is up — a trust question Claude Code or Codex asks for the
folder (Codex's hooks and update questions too) is yours to answer first,
and the prompt waits two minutes for it before
giving up with a note in Activity. The model last used for each agent is
remembered on the device. A new tab and a new worktree take the same
options.

**A new worktree comes ready to run.** A worktree has none of the files
git ignores — no `.env`, no local config — so an agent started in one
often cannot run the project. List them in a `.worktreeinclude` at the
repository's root, in `.gitignore`'s syntax (the same file Claude Code
reads):

```gitignore
.env
.env.*
!.env.example
config/local/
```

Every worktree remuda makes — a repository folder's New workspace, or a task's
*Start an agent on it* — gets them copied from the main checkout before
its agent starts, and a toast (or the task's comment) says which. Only
files git ignores are copied, never one the worktree already has, never
anything outside the repository, and nothing at all when the patterns
match more than a thousand files.

**Recipes** save a start you make again and again — the agent, its
model, the extra arguments and the first prompt, under a name like
"Planner" or "Scout", with a folder when the recipe belongs to one.
Pick one in the Recipe field of the New workspace, tab or worktree
dialog and every option fills in (each field stays yours to change);
"Save as recipe…" under the options keeps what you typed; "New agent
from recipe…" in the palette and "Agent from recipe…" in the sidebar's
+ menu start one straight away in a folder — the recipe's own, else the
folder you last started it in, else the one you are looking at. A
recipe also fills the "Start an agent" kind of schedule. Recipes are
kept on this remuda and shared by every device that uses it;
"Recipes…" in the palette edits the list.

**Scenes** are the morning set-up in one press and the evening tidy in
another. A *set-up* is a list of steps across your machines: a folder,
what runs there — an agent with its model, arguments and first prompt, a
recipe, or a plain shell — the tab's name, and if you like the layout of
a workspace's tab as you arranged it ("Capture this workspace's
layout": its splits, their sizes, each pane's folder, label and command,
the agent in the pane it ran in). "Add the workspaces open now" makes a
step of every workspace you have open. Pressing it shows the steps first
— the ones whose machine is away, or whose agent already runs there,
unticked — then starts them one after another: a new tab of the
workspace on that folder, else a new workspace, the first prompt handed
over once the agent is up, and says how each went (started, refused and
why, machine away), with Open on each new pane. A *tidy* is what you
pick of four: close the shells sitting at their prompt, close agents
idle for so many hours (their sessions stay — "Reopen a closed agent"
brings any one back), send `/compact` to idle Claude Codes past a share
of their context, remove the clean leftover worktrees; on every machine
or the ones you name. Pressing it lists every action it would take now,
each with its own tick, and runs only what is ticked, after a fresh look
— never an agent that works, asks you something, or has a finish you
have not looked at. Scenes open from "Scenes…" in the palette and the
sidebar's + menu, each one as "Scene: Morning…" too, and a schedule of
the "Run a scene" kind runs one on a timetable: a set-up as you saved
it, a tidy only while nobody's agent on its machines works or asks (else
the run is skipped and noted). Kept on this remuda like the recipes.

**Machine vitals:** the ⓘ next to each machine shows which Claude Code,
remuda-core and remuda run there, disk and load — and the day they had: a small
chart under each from the readings remuda already takes every fifteen
minutes (kept in `vitals.json`, nothing new is probed), with the limits
drawn as dashed lines, so a disk filling up or a load that never drops
is visible as a trend, not a number. It turns amber when an update
is out (with the right command for how it was installed), a remote
remuda is behind this one, or the disk is nearly full.

**Before something quietly stops working:** a scout at three in the
morning or a queued task dies on an expired login. Claude Code says when
its stored sign-in ends (`claude auth status`, 2.1.318 and up); the
vitals read it every six hours and whenever you press *Read again* —
only the end of the sign-in leaves the machine, never the account's
e-mail or organization. Claude Code also says the sign-in may end up to
three days before that day, and that renewing it moves neither, so
remuda counts to the earlier one: from ten days before the end, the
machine's ⓘ says "Claude Code's sign-in on GOG may end in 6 days, by
21 Nov 2026 at the latest", red from two days before the earliest end
and from then on, with *Open a shell there* for `claude auth login`
(remuda never signs in for you); a push comes three days before the
earliest end, a day before it and once it may end at any time, one each,
never twice across a restart. The
same ⓘ warns of a model or mode being retired: fast mode on Opus 4.8 is
removed on 30 November 2026 (Claude Code 2.1.316: its requests then fail
and do not fall back), so a recipe, an agent schedule, a project's
agents or a pipeline stage set to it — by its model and `--settings
'{"fastMode":true}'`, or by the default model and fast mode saved in
Claude Code's settings on that machine — and a running agent whose last
answer came in fast mode on it are counted there ("set for 1 recipe and
2 running agents here: move to Opus 5.5"), red once the day has come.
Every form that edits a model says the same as you type, with a button
that puts Opus 5.5 in the field.

**Keep awake while agents work:** a laptop that falls asleep in the
middle of a task leaves a dead chat for the morning. The row of that
name in a machine's ⋯ menu (off by default) has remuda hold the machine
awake — `caffeinate -i` on a Mac, `systemd-inhibit` on Linux, started
as you, no sudo — for as long as any agent on it is working, and let it
go two minutes after the last one settled, or when remuda stops. The
display may still sleep. The ⓘ's Awake row says how it stands ("Kept
awake · 2 agents working"), and why it could not hold on a system with
neither tool. The hold's pid is kept in remuda's state dir on the
machine, so a reconnect or a restart finds the one still running
instead of starting another.

**Wake a sleeping machine:** a desktop at home sleeps while the cockpit
runs on a box in the same network and you are away with the phone. Give
the machine its MAC address once (⋯ › MAC address…) and the menu offers
*Wake up* whenever the machine is away: remuda sends the magic packet on
every network it is on itself — never through another machine — and the
usual reconnect, every 15 s, picks the machine up once it answers. The
machine's firmware must allow Wake-on-LAN, and the cockpit must sit on
the same network, since the packet does not route.

**Cost and context:** every agent pane shows how full its context is (a
pill in the header and on the sidebar row from 50% up, red near the edge,
with "Compact now" in the chat from 80%) and what the session has cost so
far at Claude Code's own API prices. Under every answer in the chat, a
quiet line says how long it took, the tokens it used and what it cost
("4 min 12 s · 38k tokens · $0.42"); every tool call in the log ends
with how long it took, a failed one is red, and that line counts the
failed and the repeated calls. An Edit shows what it changed right
under its line — the old and new lines, the words that differ marked,
a long one folded past two dozen lines — so a review of the agent's
work needs no file opened. 📊 opens the report: by day, by
project, by model, by machine, the sessions that cost the most — every
machine reads its own transcripts, nothing is sent anywhere. On a
subscription it is a measure of where the work went, not a bill. Under
the period's chart, **the last year**: a square a day toned by what it
cost (or by its responses), and beside it the favourite model, the
tokens, the sessions and the longest one, the active days and the
streaks, the busiest day. A day that ended is read once and kept, so
the first look on a long history reads in the background ("Reading
365 days…") and every later one reads only today. An idle Claude Code
agent's line also shows about how long its prompt cache still lives
(`~48m`, amber in the last five minutes, gone once it has run out or after
a compaction): an estimate from the start of the last request and the
lifetime of what it cached (1 h or 5 min), not shown when the transcript
does not tell. A prompt after that may have to write part or all of the
context to the cache again, which costs more. "Show the prompt cache
countdown" in Settings › Sidebar turns it off. While the screen is
shared, a hidden folder is left out of the year.

**Budgets:** at the top of that report, a limit per day, week or month
on everything, on one machine or on one of its folders. The usage pill
in the header shows a separate marker when a budget covering the pane is
80 % spent, and redder past the limit; a push comes
once at 80 % and once when the limit is crossed, then not again until
the next period. The spend is read every five minutes from the same
transcripts, at the same API-equivalent prices: on a subscription a
measure, not a bill. opencode's own database is read too, on the machine
where it runs: its answers' tokens and cost join the same report and its
pane's meter.

**Plan limits:** what a subscription really runs out of — read from the
providers themselves, on each machine by that machine's own `remuda
limits`, every five minutes — at the very top of the report, in the
status bar and the usage pill's marker (amber at 80 %, red at the
limit), on the pane's machine alone, and in each machine's ⓘ: "Claude
5 h: 62 %, resets 14:00". **Claude Code:** its 5-hour and weekly
windows, each model-scoped weekly window ("weekly · Fable"), the plan
(Team, Enterprise, …) and, on an Enterprise seat, the monthly extra
usage ($91.23 of $1,500.00), through Anthropic's own usage endpoint
with Claude Code's sign-in as it stands on that machine (its Keychain
item or `~/.claude/.credentials.json`; remuda only reads it, never
refreshes or sends it anywhere but Anthropic). **Codex:** its 5-hour and
weekly windows, asked of its own `codex app-server` with its own
sign-in. **OpenCode Go:** its rolling 5-hour, weekly and monthly
windows through its key in opencode's database. The credentials stay on
their machine; only percentages, resets, a plan's name and a spend
limit's amounts leave it. When an agent cannot be read, remuda says
why — sign-in expired (it renews with the next Claude Code session
there), a locked Keychain, not signed in, the provider's refusal, no
plan, or the provider asking to wait — and keeps what it last read.
Each window is **seen coming**: from its recent readings remuda says
when it runs out at this pace — "runs out ≈ 15:40 at this pace", amber
when that is well before the reset, or "lasts to its reset" — with no
guess from too few readings or a flat line. A push comes at 80 %, when
a window is used up, and once when it is forecast to run out half an
hour or more before its reset. An agent schedule whose agent's window
is nearly spent skips its run and offers it on the other vendor instead
— a toast and a push with the button, run only when you press it. The
status line wrapper is no longer needed; `remuda statusline uninstall`
takes away one installed before, and `remuda statusline install` stays
for anyone who wants the snapshot. When an agent stops on a limit, its sidebar row
says so and the chat offers "Continue after the reset": at the moment
the window resets, remuda says "continue" to it — your booking, called
off with one click, and never sent to an agent that is busy again,
asking a question or on another conversation by then.

**Command palette** (⌘K, Ctrl+K elsewhere): type a few letters and
jump to any agent on any machine — by its name, workspace, folder,
machine or tab — or run what the page has a button for: a mode, a lens,
a new workspace, tab or worktree, a rename, the files
rail, the panels. The liveliest agents come first, the current one is
marked; ↑ ↓ move, ↵ runs, Esc closes. The last row searches every
conversation for what you typed. **?** opens the keyboard sheet: every
key the page answers, in groups. On the lenses (Chat, Terminal, Changes, Git)
**← →**, **Home**
and **End** move the focus and **↵** or **Space** opens the lens. In the
Git lens **↑ ↓** and **Home** / **End** pick a commit and its details
follow, **↵** or **Space** opens or closes them, **Esc** closes them. A running
turn, a question and the finish are announced without reading its ticking
clock. **Alt+N** goes to the next agent that
needs you — the waiting ones first, the longest wait first, as Needs you
lists them, then a finish you have not looked at — round and round, the agent opening
on its chat. Needs you names why each of them waits — Permission, Question,
Stuck, or Reason unknown — and opening one never answers it. **Alt+]** and
**Alt+[** step through every agent, one after another as the sidebar
draws them, the pinned ones first. The browser
tab counts them too: its title reads "(2) remuda" and the favicon wears
a dot in the colour of the most pressing one — red for a question,
amber for a watchdog note, green for a finish — so another tab or the
dock tells you before you switch.

**Search** (🔍, or the palette's last row): full text over every conversation on every
machine — Claude Code's and Codex's session files, and opencode's own database — what you or an
agent said, never tool output — filtered by
machine, folder and period. A hit jumps to the turn in the running pane, or
opens the old transcript read-only. Each machine keeps an index of what was said in its own remuda folder —
the prompts and answers of the conversations a search has covered — and catches it up with what was written
since the last search; anything not yet indexed, and every transcript when the index cannot be used, is
scanned as before. The session folders are `~/.claude/projects` and `~/.codex/sessions` plus the folders its
agents named for themselves (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), remembered once read so an agent that stopped
is still searched (remuda's scanner where the
binary is deployed, grep otherwise), and, where opencode runs, reads its SQLite database for the same words
(a machine without the database or `sqlite3` adds nothing there). Above the conversations, a **Screens**
part lists where the words stood on the agents' recorded screens (see
Timelapse). Every turn of a pane's conversation
has a **Copy link to this turn** row in its ⋯ menu (the person's message has one beside its bubble): the address opens remuda on that
pane, in its chat, scrolled to that turn — for a note, a ticket or a
teammate on the same tailnet. **Pin this turn** in the same menu keeps the turn: a
pinned turn wears a mark in its head, and **Pins…** in the View menu
(or the palette) lists every turn you pinned in that folder's
conversations, newest first — a click opens the conversation there, an
older session of the folder included, so a pin survives a compaction.
Pins travel with your settings when sync is on.

Planned: a remote-machine session picker, incremental transcript parsing for
very long sessions.

## License

MIT
