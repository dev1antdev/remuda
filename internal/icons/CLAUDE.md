# internal/icons

- `internal/icons/` — **the icon the person gave a folder of the
  sidebar** (tested): an emoji or a small picture, kept in `icons.json`
  in the state dir (0600; a damaged file is logged once and read as
  none) by `machine|folder` — the folder the sidebar groups by, which
  the roster names as `session.folder`: the repository's main checkout
  (the core's `repo_root`, else the folder holding the shared `.git` of
  `repo_key`), else the workspace's own folder; `roster.FolderOf`.
  `Store.Of` / `SetEmoji` / `SetImage` / `Clear` / `Image`; an emoji is
  checked by `CheckEmoji` (at most 32 bytes, no letters, digits but a
  keycap's, no control characters), a picture by `ParseImage` (a
  `data:image/…;base64,` URL of PNG, JPEG, GIF, WebP, SVG or ICO, at
  most `MaxImage` 256 KB, the bytes sniffing as what the URL says; an
  SVG text holding `<svg`), stored by its sha256 and dropped once no
  icon names it. The roster carries `session.icon` — `{emoji}` or
  `{image: <hash>}` — so the ETag moves with it. Routes
  (`internal/server/icons.go`): `GET /api/icons/{hash}` (the bytes,
  `Cache-Control: private, max-age=31536000, immutable`, a sandbox CSP
  of their own; a viewer link may read them), `PUT /api/folder-icons
  {machine, folder, emoji | image}` and `DELETE /api/folder-icons
  {machine, folder}` (a machine the fleet knows, an absolute folder;
  `rosterMoved` after), `POST /api/folder-icons/favicon {url}` →
  `{data, from}`: `Favicon` fetches the site once at the person's word
  — a bare host read as https, http and https only, `Client` ten
  seconds and five redirects that stay on the address fetched (the
  same scheme, host and port, or https on that host), every dial
  refusing loopback, link-local, private and metadata addresses, the
  page's first megabyte read for its
  `<link rel="…icon">` tags (mask-icon skipped, a `data:` href taken as
  it is), ranked apple-touch first, then a declared size of 32 or more,
  then an SVG, then the rest, `/favicon.ico` last (and alone when the
  page does not answer), the best `MaxIconLinks` 6 of the page's links
  tried, the whole search within `FaviconTimeout` 30 s, the first that
  answers a picture `ParseImage` takes returned as a data URL; 400 for an address that is no web page,
  502 with why, naming the host alone. Nothing is remembered from the
  fetch and nothing is fetched again: the person keeps the picture by
  saving it as the icon. **The icons a project already has**
  (`candidates.go`, tested on `shell.Local` in a temp repo, `shell.Fake`
  and `httptest`): `POST /api/folder-icons/candidates {machine, folder}`
  → `Candidates` runs one script on the folder's machine — the `origin`
  remote, then, in `./`, `public/`, `static/`, `assets/`, `app/`,
  `src/`, `web/public/` and `docs/`, the `favicon`, `apple-touch-icon`,
  `logo` and `icon` files of a picture's extension, then the two largest
  app icons that fit (`AppIcon.appiconset/*.png`, `ic_launcher*`, found
  past `node_modules`, `.git`, `Pods`, `build`, `dist` and `vendor`),
  each in base64 — links and anything over `MaxImage` skipped, at most
  `MaxCandidates` 8 kept, each through `kindOf` and `ParseImage`, the
  same picture once; then the owner's avatar from the remote
  (`originOf`: scp-like or a URL): GitHub's
  `<GitHubBase>/<owner>.png?size=128` fetched by this server, anything
  else asked of `glab api --hostname <host>` on the machine — the
  project's `/avatar`, else its group's — when glab is there. The answer
  `{candidates: [{data, from, kind: file|github|gitlab}], looked,
  notes}` says where it looked and why no avatar came; nothing is kept
  until the person picks one, which `PUT /api/folder-icons` saves.
