# internal/search

- `internal/search/` — **full-text search** over every transcript on every
  machine (`GET /api/search?q=&machine=&dir=&days=`; the 🔍 in the
  header, or the last row of the ⌘K palette with what was typed there). Each machine keeps an
  **index** of its own sessions in its remuda state dir, at `IndexPath(<state dir>)` =
  `<state dir>/search/index.db` (`index.go`, SQLite through `modernc.org/sqlite`, already linked;
  WAL, `busy_timeout(250)`, schema `PRAGMA user_version` 1 — another version is dropped and
  recreated inside `BEGIN IMMEDIATE`). It holds the raw JSONL line of every record for which
  `matchLine(line, "")` is ok — the records with a prompt or an answer text, never tool output,
  thinking or sidechains — plus `ts` and the line's byte offset (`lines`, primary key
  `(file, at)`), and per file its `offset` (bytes up to the last complete line processed), a
  `skip`/`skip_anchor` cursor for an over-long record cut by the deadline, and `size`/`mtime`,
  `head` (first ≤1024 bytes), `anchor` (the ≤64 bytes ending at `offset`) and the
  predecessor boundary `prev_offset`/`prev_anchor` (the offset the last chunk was committed
  from and its anchor, and `prev_skip_offset`/`prev_skip_anchor` when it resumed from a skip
  cursor, so a rewrite of the indexed prefix or of the skipped region during that commit is
  caught by the next validation). **Every
  fingerprint is taken from the bytes the rows came from** (`head` before the chunk's lines,
  `anchor`/`skip_anchor` from `completeLines`' rolling window — never re-read before `COMMIT`).
  **Only the files a search lists are indexed** (today's `claudeFiles`/`codexFiles` with its
  `dir` and `since`; nothing else is enumerated; a filtered search indexes only what it lists).
  `ScanRoots(index, …)` lists, and with an index path (`""` = none) runs **maintenance**
  under `indexBudget` 5 s: `catchUp` (files newest first, per file `BEGIN IMMEDIATE` that
  re-reads its row; unchanged `(size, mtime)` skips the open; otherwise opens through
  `transcript.OpenSession` and validates the prefix — size ≥ offset, the head equal to the
  file's current first bytes and the bytes ending at offset equal to `anchor` — resets an
  invalid file, keeps `skip`
  only while its anchor still matches, reads `[offset, size)` in 8 MiB chunks through
  `completeLines`, inserts candidate lines, Stats the descriptor at open and before `COMMIT`
  and rolls back if its size or mtime moved meanwhile, and stores
  the fingerprints from the bytes it read; busy or error skips the file / ends the pass) and
  `purge` (rows of indexed files gone from disk). The **query** takes one fresh `os.Stat` per
  listed file after maintenance: a file whose fresh `(size, mtime)` equals its row is
  **trusted** — opened with `openOnly` and closed without reading (a failed open means the
  file contributes nothing, as today's failed open), else it is opened and the prefix
  validated; a valid file's rows below `offset` are read in one read snapshot
  (`json_each` of the files' ids, `ts` filter in SQL), checked with the same byte sieve
  (`spellings`) and `matchLine`, and the rows above the limit are cut in **one total order**,
  `ts` descending then the emitted line ascending, reading on through ties at the limit. The
  **live tail** then sieves each listed file from its validated `offset` (or 0) to EOF with
  today's `transcript.Lines` (a fresh `os.Stat` skips a `from > 0` file whose size ≤ `from`, so
  a warm search reads no transcript content; a torn last line, a file the budget did not
  reach and an append after the listing are all found there). Every index failure logs one
  line (`log.Printf`, stderr) and the search scans every file as before (`""`): an index never
  fails or changes a search; **a corrupt index is never deleted automatically** — the remedy
  is deleting `<state dir>/search/` while no search runs. Concurrent searches (two tabs, or
  the machine's own cockpit and a remote cockpit's `remuda search`) are safe: serialised
  writes, `INSERT OR IGNORE` on `(file, at)`, each query its own snapshot with rows below the
  validated offset. Snapshots exclude `search/` (`internal/backup`); a scratch instance
  (`REMUDA_STATE_DIR`) gets no index for its local machine (`app.searchIndex`); the remote
  search timeout is `45 s + indexBudget + 2 s`. The **accepted limits**: a transcript
  replaced on disk with the same size and nanosecond mtime is trusted without validation,
  and one whose first 1024 bytes and 64 anchor bytes are unchanged is not detected.
  `ScanRoots` walks the machine's own `~/.claude/projects` and `~/.codex/sessions` (and the folders its
  agents named for themselves, `RootsFor`),
  newest-first,
  sieves lines by four spellings of the query (as typed, lower, UPPER,
  Capitalized — a byte search folds nothing), then `transcript.MatchLine`
  (`MatchCodexLine` for a rollout) parses the candidates: only user/assistant texts count (a message sent while the agent worked, an attachment record, as the person's), never tool
  output, thinking or sidechains; a Codex hit is printed as
  `codex:<cwd>␟<thread id>␟<record>`, since the rollout's name carries
  neither, and comes back with `agent: "codex"` (the search panel draws
  Codex's mark on it). **opencode's sessions are a database**: `ScanOpencode` asks
  `transcript.Reader.OpencodeSearch` for the prompts and answers since, and writes each match as
  `opencode␟<dir>␟<session>␟<message>␟<role>␟<time>␟<snippet>` (`opencodeHit`), with no tool output, as the files count none;
  a machine without the database or `sqlite3` adds nothing. Locally the scan runs in-process; on a
  remote the script runs `~/.local/bin/remuda search …` (the same Scan,
  a hidden subcommand — `make deploy` puts the binary there; 400 MB scan
  in well under a second) and falls back to a four-pattern grep when the
  binary is missing (BSD grep: seconds per hundred MB). The files print
  `./<project>/<session>.jsonl:<raw line>`, one parser reads either form. A
  hit carries `project` (the project dir name = `EncodePath` of the
  folder the agent started in; a `cd` in the session moves the record's
  `cwd` but not the file) — the UI matches it to a pane by
  `encodePath(session.dir|pane.cwd)` and jumps (`jump` prop on Chat →
  `data-ids~=uuid` → scroll + `.turn-hit`, then `actions.clearJump`, so a
  later mount of the pane starts at the bottom in its live session), else opens the transcript on
  its own: `GET /api/chat?dir=&session=` without a pane is read-only
  (`Turn.IDs` carry the record uuids; `sessionIDRe` guards the id).
  Above the conversations' hits the panel lists the **Screens** part —
  where the text stood on the recorded screens, `GET
  /api/timelapse/search` (see `internal/timelapse/CLAUDE.md`), each hit opening the
  timelapse player at its frame; "No conversation says it." when only
  the screens answer.
