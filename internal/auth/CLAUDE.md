# internal/auth

- `internal/auth/` — single bearer token, no accounts. **The token never
  lives in a cookie**: a sign-in (the `?token=` pairing link or the login
  form) mints a **device** (`devices.go`: `Devices` at
  `<state>/devices.json`, 0600 — id, the sha256 of a random 32-byte
  secret, a name read off the user agent by `DeviceName`, "Chrome on
  macOS", created, last seen, ip) and the HttpOnly cookie `remuda_token`
  carries `d.<id>.<secret>`; `Devices.Check` compares the hash in constant
  time and bumps `last_seen` at most once a minute. `Authorization:
  Bearer <token>` still passes with no device (API clients, the e2e); a legacy cookie holding the raw token passes once and
  is upgraded to a device cookie on that very response, so a browser
  signed in before devices keeps working. A revoked device's cookie is
  dropped and refused at once (no 500 ms wait: a page of the person's own
  must not be slowed; logged once per id), its live terminal socket is
  closed at the next write or within the 5 s recheck (`callerStands`), and
  a wrong token still waits.
  A revoke or rename the file could not keep is undone and answered as an error, as is a key's removal and the old key
  a replaced one dropped; a restart therefore never brings a signed-out device or a revoked key back. The same holds
  for a note (`notes.Set` keeps the old one on a failed write) and for the push subscriptions, whose file one writer
  at a time takes (`saveMu`), so an older snapshot never lands after a newer one.
  `auth.DeviceID(ctx)` is the caller's device in a handler.
  `internal/server/devices.go`: `GET /api/devices` (each with `this` for
  the caller's own, never the hash), `PATCH /api/devices/{id} {name}`,
  `DELETE /api/devices/{id}` (the caller's own too: signed out, the cookie
  dropped), `DELETE /api/devices?others=1`. Settings' last section
  (`features/settings/DevicesSection.tsx`, `devices.ts` tested) lists
  them — the name edits in place, Revoke behind a confirm, "Sign out every
  other device". **Pairing codes** (`pairing.go`): `Guard.Pairing` keeps one
  code at a time in memory — `PairingTTL` 10 minutes, only the sha256 of
  `rand.Text()[:8]` shown `ABCD-EFGH`, its id, expiry and the device that
  made it (`""` for the bearer token) — and remembers each sign-in it gave by
  issuance id for `PairingTTL` after the sign-in, untouched by a replacement
  (pruned lazily). A code is used up by one sign-in, matched after
  normalization (case, dashes, blanks ignored; `0` read as `O`, `1` as `I`;
  eight characters of base32). `Pairing.Redeem` holds `Pairing.mu` while it
  checks the code and calls the mint (lock order `Pairing` → `Devices`), and
  the mint is `Devices.MintPaired` (issuer check under `Devices.mu`), so a
  revoke or "sign out every other device" serializes with a redemption: a
  revoked issuer's code signs nobody in. The form's `HandleLogin` tries the
  token, then the code — never from an address (a link preview would use it
  up), never without a device store (403 "wrong token or code (a code works
  once, within ten minutes)"; 500 when the device cannot be kept, the code
  then used up). `internal/server/devices.go`: `POST /api/pairing-code` →
  `{id, code, seconds}` once, `GET /api/pairing-code/{id}` → `{state,
  device?}` (waiting, used with the device's name, expired, gone) and
  `DELETE /api/pairing-code/{id}` → `{cancelled, state, device?}` under the
  same lock as the cancel (a sign-in that beat the Cancel still reads
  `used`); viewers and agent keys get the guard's 403, and all three 503
  without a device store. Settings › Devices' `features/settings/PairDevice.tsx`
  (`pairing.ts` tested: `countdown`, `pairingOutcome`, `afterCancel` with no
  clock input) shows the code once while it polls the issuance's state and
  never infers a sign-in from the device list; the countdown never ends the
  row, the poll pauses while a Cancel is in flight, and Make a code is
  disabled while a code shows. **Agent keys** (`keys.go`): `Keys` at
  `<state>/agent-keys.json`, one per machine, `Mint(machine, name)`
  replaces the key of that machine id (`Key.Machine`, not of another machine with the same label; a key from before
  keys named their machine is replaced by its name); only the sha256 is kept; `Check` in
  constant time, `last_used` bumped at most once a minute; `Key.Is(key)` says whether a key in clear is this record's);
  a bearer that reads `rk_…` is a key and `Key.Allows(method, path)` keeps it to a GET of
  `/api/roster` and `/api/recap` (`readRoutes`: what the agents are doing,
  so a scout sees who is on what) and a `PUT /api/progress` (`progressRoute`: the calling agent's own progress line) —
  anything else is a 403 "this key is for reading the roster and a recap, and for its agents' progress updates" at
  once, logged once an hour per key (`strayedKey`); the key's scope stays `"tasks"` on disk, as the
  placed files were made with it. The key's name is `auth.CallerName(ctx)` and its record `auth.CallerKey(ctx)` (never
  the key itself) in a handler ("an agent" for a key of a machine with no name, never "",
  which is the person's; a viewer gets neither). No per-pane capability: the key file is 0600 for the machine's user,
  who can already drive its terminals through remuda-core; `internal/server/progress.go` accepts a remote's write only
  with `Machine.DoorKey()`. `EnsureDoor(dir, keys, machine, name, url)` re-mints when the file's key is another
  machine's or another name's. **Viewer links** (the same `Keys` store,
  scope `viewer`, prefix `rv_…`, `MintViewer(name)` — several side by
  side, named for whose screen it is): a read-only sign-in for the TV in
  the office or a colleague watching a run. **remuda's own workspace, the
  floating terminal's shell, does not exist for it**
  (`internal/server/viewerown.go`, tested): the roster it gets leaves them
  out under an ETag of its own, `viewerOwnGuard` answers 404 to an `/api/`
  request naming their pane or folder (and to a pane the roster has not
  shown, on the routes that read a pane by its id). **A viewer reads the
  conversation a pane on its roster reports it is in and no other**: a
  session is found by its id in every project folder and nothing says whose
  it was — a copy restored into another project has the same id — so a file
  resolved outside the pane's own project is refused (`Reader.OwnsSession`:
  Claude's encoded projects folder, Gemini's hash of the folder; Codex keeps
  no per-project copies), and the chat and the recap read a session id only
  through the pane that is in it (`viewerSessionPane`, a compacted
  conversation's later file counting as the pane's; the request is rewritten
  to that pane), refuse any other,
  answer nothing for a pane whose own session cannot be found
  (`chat.OpenOwn`), and list no folder's sessions;
  their timelapses are left out of
  the list, the search and the id (`ownRecording`: `Meta.Own`, set when the
  take begins; an older one only from a folder the viewer reaches now and
  under neither name those workspaces are made with), the usage report lists only the folders it
  reaches and no session (its totals still count the rest), the feed goes
  by the `Own` a row was written with and hides a row without one whose pane
  is gone (and a standup digest kept from before the standup went, by its kind), and its event
  stream watches none of them; a floating terminal just ended stays hidden
  (`scratch.Store.Ended`) while the last snapshot shows it. `ViewerAllows(method, path)`
  is a GET of `viewerRoutes` — the roster, the chat, the screen, the
  scrollback, a recap, the feed, a file, its stat and a folder of the project tree (kept
  by `internal/viewer`, tested: `Reach` is the machine's workspace folders
  by the watcher's snapshot, remuda's own and any at a home or above one
  left out (`rpath.HoldsAHome`), `~/.ssh`, the state dir the machine's probe
  names and the usual ones closed inside them whatever the case, the state
  dir's credential files (`token`, `agent-key*`, `webhooks.json`, …) by
  name anywhere, and any folder holding a
  `serve.lock` (`Machine.InStateDir`, a state dir wherever it was put);
  symlinks followed on this machine, a file opened inside its folder and
  answered only if it is the one authorised (`OpenLocal`), the path checked
  as `Machine.EffectivePath` spells it before anything touches it, and
  that file alone (`LookAt`), with no search for a name that misses; a
  commit's patch showing a secret's name or a `.ssh` or `remuda` folder is
  refused (`viewer.PatchAllowed`):
  the token file or an ssh key read through the file viewer
  would open what the link must not; 403 "the file is outside the
  workspaces", and a stat's `dir` and candidates are kept the same way),
  the health, the push public key, the question, the usage, the folders'
  icon pictures (`/api/icons/…`, `viewerPrefixes`), a pane's timelapses,
  one of them and the search over them (`/api/timelapse/recordings`,
  `…/recordings/{id}`, `/api/timelapse/search`: a screen as it was, as
  the screen itself is — never the switch or a deletion), a checkout's
  history in the Git lens (`/api/git/log`, `/api/git/state`,
  `/api/git/commit`, `/api/git/diff`, a workspace's own folder only:
  `gitTarget`), and the
  upgrades of `/ws/events` and of `/ws/pane` (a live terminal only watched,
  on a machine on remuda-core alone: the core's answers 403, and
  `viewerOwnGuard` keeps it to a pane of the viewer's roster by its `id`; a
  plain GET of `/ws/pane`, the page's own proxy probe, is 426 before anything
  attaches) —
  or of the page itself and its files (anything outside
  `/api/`, `/ws/` and the code-server proxy `/code/`); never the HTTP
  terminal, a submit, a key, the Jira issues or any change: 403 "this link is for
  viewing only". A page opened with
  `?viewer=rv_…` (`Guard.viewerLink`) mints a **viewer device**
  (`Device.Viewer`, `Device.Key` the link's id; `Kind()` "viewer · Chrome
  on macOS"; a browser already signed in keeps its device, and the
  pairing link `?token=` opened on a viewer's screen signs it in as a
  device of the person's own) whose cookie
  passes the same routes; a revoked link takes its screens with it
  (`Devices.RevokeByKey`, and `authenticate` reads a viewer device whose
  key is gone as stale). `auth.IsViewer(ctx)` is the flag in a handler:
  the roster answer carries the header `X-Remuda-Viewer: 1` (a header,
  so the shared body and its ETag stand), and `GET /api/chat` marks
  nothing seen for a viewer. `internal/server/viewerkeys.go`: `GET /api/
  viewer-keys`, `POST /api/viewer-keys {name}` → the link, shown this
  once, `DELETE /api/viewer-keys/{id}` (the screens signed out counted);
  `GET /api/agent-keys` leaves the viewer links out. The page: `useRoster().
  viewOnly` from that header, `app/viewOnly.ts` (`viewerPlaces`, tested)
  keeps the rail to Agents, Usage, Activity and a server's
  Server place (its panel hides Read again and the updates), the header
  wears "Viewing only" and no search, Changes is shut, the Git lens draws
  its graph and opens no menu, the terminal lens is the live terminal only
  watched (`/ws/pane` is a viewer's
  route; `handlePaneWS` opens it `Observe`, drops what the page sends, and asks
  again right before every write (a frame gathers at most `maxFrame` 256 KB,
  so a terminal that never stops printing is asked about that often) and
  every `viewerRecheck` 5 s on a quiet terminal
  whether the link still stands (`Guard.StillViewer`: its key, or the viewer
  device it signed in, not revoked), closing with "this link was revoked"
  — tested on a throwaway core; the page's
  `TerminalLens` `readOnly`: the pane's own grid, xterm's `disableStdin`, no
  key bar, nothing sent),
  the chat has no composer, keys or question buttons, the
  tab strip no + or ×, the sidebar no menus and its ⓘ the vitals alone —
  no update, Resume, read-again or All updates, `concerns(…, viewOnly)`
  leaves the updates off — the file viewer no Changes
  tab or Code button, the Usage panel no budget to add or edit (the budget
  dialog says so if reached), Activity no way to the alert settings, the
  alerts panel only the voice and the lens a row opens
  (`features/alerts/sections.ts`, tested); `Shell` registers no push,
  syncs no prefs and sends no seen mark for a viewer; the palette keeps
  moving about, the lenses' views, the reports and the look
  (`viewerCommand`), the corner's toasts offer no Resume, no install and
  no Tailscale login (`viewerToasts`), a card's PR menu keeps its Open
  (`viewerMenu`), the files rail's code button opens the file
  viewer, and an empty pane area offers no Start (all tested in
  `app/viewOnly.test.ts`). Settings › Devices ends with **Viewer
  links** (`features/settings/ViewerKeys.tsx`, `viewerLinks.ts` tested):
  make one under a name, Copy the link shown once, Revoke. **The door** (`door.go`): `EnsureDoor(dir,
  keys, name, url)` keeps the cockpit's own `agent-key` / `agent-url`
  files (a key of the local machine's label, minted when the file is
  missing or its key no longer passes; the url `LoopbackURL(-addr)`), the
  files `remuda mcp` reads; a remote machine's are
  placed by `internal/machines` (`door.go` there). `internal/server/
  keys.go`: `GET /api/agent-keys` (never the hash or the key), `DELETE
  /api/agent-keys/{id}` — `/api/keys` itself is the chat's keystroke
  route; Settings' Devices section ends with the keys
  (`features/settings/AgentKeys.tsx`, `keys.ts` tested), a Revoke each.
