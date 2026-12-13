# internal/prefs

- `internal/prefs/` — **settings that follow the person between devices**:
  `prefs.json` in the state dir, `{"<key>": {"value", "at"}}`; `Store.All`,
  `Store.Put` merges a part by key, the newer stamp winning (an equal one
  takes the incoming, a `null` value deletes, a missing stamp reads as
  now), a key any printable text up to `MaxKey` 512 characters (a
  folder's pins travel under `pins:<machine>|<dir>`, whatever the folder
  is called), a value at most 16 KB, the file 1 MB; tested. Routes `GET /api/prefs` (an ETag, 304 when unchanged) and
  `PUT /api/prefs` (the part, the merged whole back). The page decides
  what travels: `lib/syncKeys.ts` (tested) is the allow-list — `theme`,
  `theme.dark`, `theme.light`, `theme.accent`, `density`, `font.mono`, `lang` (not `text.size`:
  a size suits a screen, like `termFont`), `radar`, `review.split`,
  `chat.timeline`, `ribbon`, `footprint`, `usage.heat`, `code.follow`, `sidebar.pins` (the agents pinned atop the sidebar), every `panel.*` and every `pins:*` (a folder's pinned
  turns) — with `merge` / `plan` (apply the
  remote copies that are newer, push the local ones that are, a key one
  side lacks goes to the other, a stampless local one stamped on its way
  up); `features/settings/useSyncPrefs.ts` (called from Shell) does it
  while the per-device switch `prefs.sync` is on: on start, on every
  return into view, every minute while visible, and a write of a shared
  key goes up half a second later (`watchWrites` in prefs.ts; a copy
  applied from the server goes through `applyPref`, which keeps its stamp
  and tells no one). Alerts, the terminal's text size, the prompt history
  and everything `.seen` stay on the device. The row is the last of
  Settings › Look.
