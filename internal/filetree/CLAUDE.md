# internal/filetree

- `internal/filetree/` — **the project tree of the files rail** (tested on
  real temp repositories through `shell.Local` — new, staged, modified,
  deleted, ignored, a conflict, links, a root inside its checkout, a name with
  a line break, the cap, the index never rewritten — on `shell.Fake` for a
  Windows folder and the cache, and on the CI runner's Windows,
  `tree_windows_test.go`): `Service.List(host, root, rel)` is one folder of
  the tree rooted at the workspace folder — `rel` relative to it with forward
  slashes, `Folder` refusing `..`, `.`, an empty part and a backslash on
  Windows (`ErrOutside`) — through `listScript` (one POSIX script, the folder
  in `rpath.Slash`: folders then files, `kind US name NUL` so any name is read
  whole, `l` before a link followed for its kind, `.git` never listed, at most
  `PerFolder` 500 then `more`) and `ParseListing`, sorted folders first by
  name case aside; then the checkout's status, read **once per tree root for
  `StatusFor` 4 s** however many folders ask (`Service.status`: one read in
  flight per key, the others wait for it; a minute unasked drops it) —
  `statusScript`: `rev-parse --show-prefix` (so every path is the tree's own,
  a root inside its repository too) and `git --no-optional-locks -c
  core.fsmonitor=false status --porcelain=v1 -z --no-renames
  --ignored=matching --untracked-files=normal`, cut at 4 MB, its stderr kept
  as `Git`; `ParseStatus` / `Status.Apply` (`markOf`: `?` untracked, `U` a
  conflict, `D` deleted, `A` added — a file `git add -N` named too — `M` the
  rest; an untracked folder marks what is in it `?`, an ignored one ignores
  it, the tree's own root among them; `Changes` on every folder
  holding a mark; a file git says was deleted from the folder listed back as
  `Gone`, a folder gone with its files likewise, unless the listing was cut).
  Nothing is written. Route `GET /api/fs/tree?machine&dir&path`
  (`internal/server/files.go`, the `trees` field of the server, ready at its
  zero value): a viewer's within its reach alone (`viewer.Reach`, see the
  viewer links; `viewerRoutes`) — on a remote machine the path is resolved there first (`Machine.RealPath`): its
  folder followed by `pwd -P`, a final link refused, so a `leak -> ~/.ssh/…` in a repository reaches nothing — an
  agent key never. The page: the files rail's **Project**
  tab — `app/FilesRail.tsx` (the rail: its two tabs, `fv-tabs`, pref
  `footprint.tab` per device, Agent `features/chat/AgentFiles.tsx` — the files
  the agent touched as before, their icons now, its count "…" while read — or
  Project; only the tab on screen reads) over `features/files/tree/`:
  `ProjectTree.tsx` (the open folders kept per machine|folder while the page
  stands; a tick every `REFRESH_EVERY` 10 s while on screen and the page
  visible and `CHAT_PAUSE` 3 s after the pane's `chat` event, `watchPane`;
  the menu's actions; Send to agent through `SendToAgent`'s `ask` / `about` /
  `compose` — the instruction then `File: <absolute path>`, never the text,
  and to an agent on another machine which machine the file is on — `compose`
  hears the agent picked — through `/api/submit`, a toast after, naming a
  hidden folder's workspace by its neutral name), `TreeFolder.tsx` (one folder's
  `useQuery`, read when opened and again at each tick, a loading shape of
  three bars, its empty and error sentences, "Showing the first 500", an open
  folder under it nested under a guide line at its parent's chevron),
  `TreeRow.tsx` (26 px: chevron, `FileIcon`, the name in git's colour — green
  `?`/`A`, amber `M` and a folder holding changes, red `D`/`U` — the link
  mark, the letter, the 6 px dot, ignored at 50 %, a gone one struck through;
  ⋯ under the pointer, always on a touch screen, and a right-click opening
  the same `Menu`, now holdable from outside: `open` / `onOpenChange`),
  `tree.ts` the pure part, tested: `childOf`, `absoluteOf` / `relativeOf` in
  the folder's own separators, `toneOf`, `markWords`, `rowTitle`,
  `rowActions` (Open, Open in the editor — never on a Windows PC or for a
  viewer — Show changes for a file with a diff, the two copies, Send to
  agent… — never for a viewer), `fileMessage`.
