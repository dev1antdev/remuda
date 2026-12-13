# internal/search

- `internal/search/` — **full-text search** over every transcript on every
  machine (`GET /api/search?q=&machine=&dir=&days=`; the 🔍 in the
  header, or the last row of the ⌘K palette with what was typed there). No index: `ScanRoots` walks the machine's own
  `~/.claude/projects` and `~/.codex/sessions` (and the folders its agents named for themselves, `RootsFor`),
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
