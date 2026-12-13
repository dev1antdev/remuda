# internal/timelapse

- `internal/timelapse/` — **forty minutes of an agent's work watched in
  thirty seconds** (tested: the recorder on fake snapshots, screens and a
  clock, inline readers and queued ones; the memory a scrolling or a
  flipping screen keeps, by the bytes really held; the store on temp
  dirs; a reader that blocks).
  `Recorder.Observe` hears every `events.Snapshot`: an agent pane the core
  reports working gets a `take` (named `<start>-<6 hex>` by `newID`, its
  workspace, `Dir` — `Snapshot.WorkspaceDir` — and `Folder`, the
  sidebar's folder through `Inputs.Folder` = `roster.FolderOf`, for the
  screen-sharing mode — the agent kind, the title, the widest grid seen)
  and a read of its screen every `Interval` (4 s, one waiting at a time;
  between snapshots — the core's stream brings one only when something
  moved, the poll behind it every 15–20 s — `Recorder.Loop` ticks every
  `TickEvery` 2 s and `Tick` observes each machine's last snapshot again,
  one no older than `TickFor` a minute, `tick.go`, tested), queued to the machine's own reader
  goroutine (`reader.go`: `dispatch` / `drain`, one per machine, in
  order, never on the poll path) that calls `Inputs.Screen` — the
  app's `coreapi.API.PaneScreen` over the machine's client, `terminal.read`
  with `format: "vt"` as the screen view reads it: no attach, no slot, no
  resize, a remote's over its master — and keeps a frame only when the
  screen moved (`take.add`: the rows that did not move shared with the
  frame before, the moved ones `strings.Clone`d so the read is not kept
  alive; a read past `MaxScreen` 256 KB dropped; past `MaxFrames` 900,
  or `MaxHeld` 8 MB of rows held — a screen that scrolls moves every row,
  so a fleet of agents stays within a few dozen megabytes — every other
  frame goes, the first and last staying, and the pace doubles — `thin`,
  which shares a kept row with the same one a kept frame before again,
  in rows of the frame's own, since a checkpoint may be reading the old
  ones). A pane that stops working is read once more (the screen it
  stopped on) and, unless it works again within `Grace` (15 s: the core's
  blink through idle, a permission answered at once), written once with
  the status it rested in as `Ended` (done, idle, blocked); a pane gone
  or no longer an agent's is written at once as `gone`, a removed
  machine's turns too (`Forget`), and those of a machine not heard from
  for `Away` (2 min: out of reach, a laptop asleep; `awayLocked` from
  `Tick`, or the first snapshot after it) as `away` — or as they rested —
  ending where the last snapshot saw them (`seenAt` is the snapshot's own
  time, never a tick's), so no recording spans the absence and the pane
  at work again starts a turn of its own; `Close` — deferred in the app —
  writes the turns still going as `stopped`, and the ones that ended and
  still wait in a reader's queue, or are being written, as they ended,
  leaving the readers nothing more to read. A turn still going is
  written every `CheckpointEvery` (10 min) as `cut`, unlisted while it
  lives (`isLive`), so a crash or a power cut loses at most that and
  leaves a recording that reads "cut short"; the turn's end overwrites
  it. A turn under `MinTurn` (1 min) or of one screen is not kept, its
  checkpoint removed. The file (`store.go`) is
  `<state>/timelapse/<machine>/<id>.json.gz` (`machineFolder`: the id when
  it is a plain name, else `m-` and a hash), 0600 through
  `state.WriteFile`: the `Recording` — `Meta` and `Frames`, each `{at` ms
  after the start, `lines`, `rows` the ones that differ from the frame
  before`}` — as gzipped JSON, the `Meta` also in the gzip header's extra
  field (RFC 1952, subfield `RM`), so `Open` lists the folder by reading
  headers alone (`readMeta`, a header that names another id ignored; the
  atomic writer's leftover `….json.gz.<digits>` removed); after each
  write `pruneLocked` keeps a pane's `KeepPerPane` (20) newest and the
  folder within `MaxTotal` (200 MB), the oldest going first, never a turn
  still going. The switch is `timelapse.json` in the state dir (`off`,
  on by default, carried by the backups; `SetOn(false)` drops the turns
  being recorded, their checkpoints with them, and those waiting in a
  reader's queue — `dropLocked`, which `DeleteAll` shares, waiting for a
  write under way so nothing lands afterwards); a scratch instance
  (`REMUDA_STATE_DIR` without `-record`) is `Scratch()`: it records
  nothing whatever the switch, `Stats.Scratch` says so to Settings, and
  it still lists, plays and deletes what its folder holds. `internal/backup` leaves
  the folder out and a restore carries it over. Routes
  (`internal/server/timelapse.go`): `GET /api/timelapse` (`Stats`: on,
  count, bytes, max), `PUT /api/timelapse {on}`, `DELETE /api/timelapse`
  (every recording, the turns being recorded too, `{deleted, stats}`),
  `GET /api/timelapse/recordings?machine&pane&dir` (the machine through
  `machineFor`; the pane's and the folder's — every earlier pane that
  worked in that `Dir` — newest first, and `on`), `GET
  /api/timelapse/recordings/{id}` (the file as it is, `Content-Encoding:
  gzip`, so a Pi spends nothing; unpacked for a client that takes no
  gzip), `DELETE /api/timelapse/recordings/{id}`, `GET
  /api/timelapse/search` (below); a viewer link may GET the two
  recordings routes and the search (`viewerRoutes`, `viewerPrefixes`),
  an agent key none. The page: `features/terminal/timelapse/` — `TimelapseDialog.tsx`
  (dialog kind `timelapse`: "Timelapse…" in the chat's and the terminal's
  View menu of an agent's pane through `timelapseRows` in `row.ts`, none
  for a shell, the palette's "Timelapse
  of this pane…", a viewer's too), the recordings in a `Select` — this pane's first, an earlier
  pane's named — under the screen-sharing mode none of a hidden folder or
  machine (`shownRecordings`), Delete behind a confirm, never for a
  viewer; `Player.tsx`: the frames through the screen view's own
  `parseAnsi` and `ScreenLines` (exported from `terminal/Screen.tsx` with
  `useFitFont` and `widthOf`), the font fitting the pane's columns and
  the box's height (`fitHeight`), playing at once, play / pause (Space),
  ← → a frame (`playerKey`: never in a field, Space never on a button,
  nothing with Alt, Ctrl or ⌘), a scrub bar over the turn's own time with
  `clockOf` (in `lib/time.ts`), 10× / 30× / 60× / By frame (pref
  `timelapse.speed`, per device), each frame kept as its rows, shared
  with the frames around it, and joined only to be drawn (`screensOf` /
  `screenText`); `GifExport.tsx` → `raster.ts`, **Export as GIF** drawn
  in the page in slices of `SLICE_MS` 30 ms (`slice.ts`, `Slicer`), the
  page's turn between them a message to itself rather than a timer, which
  a tab in the background would hold back, its progress on the button,
  which calls it off: every frame laid out in cells on a canvas in the flavour's
  terminal colours (`cells.ts`: `cellsOf`, `charWidth` a wide character
  two cells, a dim one mixed toward its ground, `rowKey`), only the rows
  that moved drawn again and handed over as one band, each pixel its
  cell's ink or ground (`isInk`, from `INK_FROM` 0.4 of the way), so the
  palette (`palette.ts`: `Tally`, the ground and ink first then the most
  used, at most 256, `indexer` the nearest past that) holds exactly the
  colours the cells wear; `gif.ts` the GIF89a encoder — `lzwEncode` (the
  table cleared at 4096 codes), `subBlocks`, `GifWriter` (a global
  palette, the NETSCAPE loop, each frame a rectangle left in place over
  the one before, its delay) — and `playback.ts` (`screensOf`, `frameAt`,
  `advance`, `stepTo`, `gifDelays` the turn's gaps at the speed, rounded
  on the running total, at least 2 hundredths, the last frame held 2 s),
  `words.ts` (`recordingLabel`, `endedWords`, `gifName`), all pure ones
  tested — the GIF read back through GIF's own decoder in the test. No
  WebM: MediaRecorder records in real time, so a 40-minute turn at 30×
  would take 80 s to export, and the GIF plays everywhere. Settings ›
  Timelapse (`features/settings/TimelapseSection.tsx`, `timelapse.ts`
  `keptWords`, tested): the switch, how much is kept, Delete all; never
  for a viewer. The display suite fakes the recordings routes
  (`fakeTimelapse`) and opens the player in every pass.
  **"When did it print `migration failed`?" — the search over the
  screens** (`search.go`, `plain.go`, tested on temp dirs and a fake
  clock): `Recorder.Search(ctx, SearchQuery{Text, Machine, Pane, Dir,
  Since})` reads the finished recordings of the scope — a machine or
  every one, the pane and the folder as `List` takes them (neither for
  all), the ones that ended after `Since` — newest first, each as plain
  text: `Plain` takes the escapes out exactly as the page's `parseAnsi`
  does (CSI with its final character, OSC to BEL or ESC \, a charset
  designation's byte, every control character but a tab, a whole rune
  where a byte would split one), rows right-trimmed and lower-cased
  beside (`plainOf`). The query is a literal, case-folded by
  `strings.ToLower` (no regex: the conversation search beside it is
  literal and one field drives both), `MinQuery` 2 to `MaxQuery` 200
  runes; a match spanning two rows (a wrapped line) is none. `sight`
  walks the frames keeping the screen and which rows hold the needle,
  each moved row tested once: the text *appears* when a frame shows it
  and the one before did not, and stays until a frame shows it nowhere
  (a scroll that moves its row keeps it standing); a hit
  (`ScreenHit`) is a recording's first appearance — `{frame, at, for,
  line}`, the topmost row when several — the later ones (`Again`, at
  most `MaxAgain` 20, `Times` counting all), and the excerpt at the
  first: the row and `Context` 2 rows either side, blank ones at the
  edges left out, every one cut to `ExcerptWidth` 120 characters around
  the match (`Col` the column they start at, found through
  `scrollback.Find`). The bounds: `SearchBudget` 64 MB of recordings
  unpacked off the disk per query — counted out of the gzip
  (`counted`), since a screen compresses thirty times over and the
  unpacking and the JSON are the cost; the one that crosses it is read
  whole, a recording in the cache costs nothing, and past the budget the
  older ones the cache holds are still searched — `SearchFor` 3 s (the clock looked at between
  recordings and every `checkEvery` 256 frames; a recording cut half way
  is left unread, not half searched), `MaxHits` 100 recordings
  (`More`); what went unread is `Unread` with `Cut` budget or time, and
  the page's request going away (`ctx`) ends it too. The recorder's lock
  is held only to list the scope (`scope`), never while a file is read,
  so a turn being recorded or written never waits on a search (tested:
  the lock free at every look at the clock). `plainCache` keeps
  recordings read as plain text by id and file version (size and
  modification time: a turn's end overwrites its checkpoint), at most
  `MaxPlain` 32 MB, its own lock; room is made only out of what earlier
  queries used, the one used longest ago first, and once a query's own
  recordings fill it the next one is not kept (`begin`, `put(…, since)`:
  a query scans newest first, so plain LRU would throw out, query after
  query, the very recordings the next one reads first); a deletion, a
  prune or Delete all drops their text — so the next letter typed reads
  no file, and a query cut by the budget goes further the next time
  (tested). Route: `GET /api/timelapse/search?q&machine&pane&dir&days`
  (`machine` resolved through `machineFor`, "" or `all` for every
  machine; a pane needs its machine; `Cache-Control: no-store`), a
  viewer's as the recordings are (`viewerRoutes`), an agent key's never.
  The page: `found.ts` (tested: `stepsOf` every appearance as a `Step`
  through the recordings shown in their order, by time within each, none
  of a recording not shown; `stepAt`, `stepFrom` round and round,
  `stepWords` "3 of 12", `stayWords` "on screen for 8 min · appeared 2
  times", `momentOf`, `unreadWords`, `excerptRows`), `mark.ts` (tested:
  `markLines` splits the drawn spans at every case-folded occurrence,
  their colours kept, `mark` on the pieces; a row whose lower-casing
  moves its offsets left unmarked), `useScreenSearch.ts` (the query
  settled 300 ms, the request before it aborted so the server stops),
  `usePlayerFind.ts` and `ScreenFind.tsx` — **the player's find**: a
  field under the recording picker searching the recordings the dialog
  lists, "3 of 12", ↑ ↓ and Enter / Shift+Enter stepping, a step picking
  its recording and taking the player to the frame, paused (`Player`'s
  `jump`), the text marked on every frame that shows it (`.screen .m`,
  the find bar's amber) and the row the step went to drawn apart
  (`ScreenLines`' `current`, `.screen-line.is-current`); a new answer
  moves to its first step on the recording on screen, else the first of
  all; a recording picked by hand drops the step. **The search panel's
  Screens part** (`features/search/ScreenHits.tsx`, `useScreenHits`):
  above the conversations' hits, the screens' over every recording with
  the panel's machine, folder and period — each recording's first
  appearance, its excerpt the matching row marked (`highlight.tsx`, now
  shared with the conversations' hits), when and for how long, three
  shown and "Show N more", the unread note; a hidden folder's or
  machine's left out under the screen-sharing mode (`shownRecordings`,
  which now takes hits too), a machine the fleet no longer has left out;
  a click closes the panel and opens the player at that frame with the
  query in its find (dialog field `found`, `TimelapseFound`; Overlays
  keys the dialog by it). The display suite fakes the search
  (`fakeScreenSearch`, from the fake recording's own frames) and opens
  the player's find, the panel's Screens part and a hit of it in every
  pass.
