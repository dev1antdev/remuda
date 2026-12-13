# internal/notes

- `internal/notes/` — **a note per checkout**, after Orca's worktree notes
  (tested): one free-text note by machine and folder, kept in `notes.json`
  in the state dir (0600, a damaged file logged once and read as none)
  after the workspace closes, so a folder opened again finds it; the
  folder cleaned in its machine's spelling (`Clean`, `rpath`: a Windows
  folder spelt either way finds its note) and refused unless absolute;
  `Text` keeps line breaks as `\n`, trims the ends and refuses past
  `MaxText` 4 KB or any control character but a line break and a tab.
  `Of` is what the roster carries as `session.note`; routes
  (`internal/server/notes.go`, the person's alone — neither a viewer link
  nor an agent key writes one): `PUT /api/notes {machine, dir, text}`
  (saved empty, removed; the text as kept back), `DELETE /api/notes
  {machine, dir}`, a 404 for a machine the fleet does not know, the
  roster moved after either. The page: the card's note icon and hover
  card section and the Note dialog (see `internal/radar/CLAUDE.md`).
