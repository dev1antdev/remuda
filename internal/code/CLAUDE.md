# internal/code

- `internal/code/` — the **Code mode**: each machine runs its own
  code-server (VS Code in the browser) on `127.0.0.1:7320`, `auth: none`,
  installed by `remuda code [-host H]` (`internal/setup/scripts/
  install-code.sh`, also `make code [HOST=]`: a pinned release, its
  checksum known for all four platforms, launchd / systemd user service). remuda is
  the only door: code-server's routes to any port of the machine stay shut
  (`disable-proxy` in its config, and `portProxy` refusing `/proxy`,
  `/absproxy` and any path that climbs, as it goes upstream, for a machine
  installed before that: a page served through them would run on remuda's
  origin, and a port is opened from Previews), an answer sets no
  cookie of remuda's and clears no site data (`auth.DropSessionHeaders`)
  and a service worker stays under the mount; `/code/<machine>/…` is a `httputil.ReverseProxy` behind the
  token guard — prefix stripped, Host kept, `X-Frame-Options` dropped,
  absolute `Location`s re-prefixed, WebSocket upgrades passed; the target
  is `Machine.CodeAddr(port)`: the port itself locally, a loopback port
  forwarded over the ssh master (`sshx.Conn.ForwardTCP`) remotely, remembered
  per master. `GET /api/code/{machine}` probes `/healthz` (a good answer is
  cached 15s; `?check=1` re-probes) and reads the workbench page for
  the remote authority and code-server's version (`settingOf`, tested),
  which the Code bar shows beside a reload button (a fresh frame for the same folder when the editor lost its connection or shows a stale state). **The editor wears the page's theme**: `POST /api/code/{machine}/theme {theme}` (any of the twenty-two ids, or the bare dark / light a page from before sent, `code.KnownTheme`; else a 400) → `code.Service.Theme`, once per machine and theme while remuda runs — `code.EditorThemeOf(theme)` (`internal/code/themes.go`, tested, and `features/code/themes.test.ts` reads it so it names exactly the page's twenty-two) is the theme's Open VSX extension and its exact `workbench.colorTheme` name: Catppuccin's for its four, Dracula's ("Dracula Theme"), Nord's, jdinhlife's Gruvbox (Dark / Light Medium), enkia's Tokyo Night (and its "Tokyo Night Light" for Tokyo Night Day, which has none of its own), mvllow's Rosé Pine and Rosé Pine Dawn, One Dark Pro, metaphore's "Kanagawa Wave", GitHub's "GitHub Light Default", akamud's "Atom One Light", sainnhe's Everforest Light, teabyii's "Ayu Light Bordered"; Solarized Light is VS Code's own, Flexoki (no extension on Open VSX) wears VS Code's "Default Light Modern", Remuda Graphite, remuda's own, VS Code's "Default Dark Modern", and an unknown word "Default Dark Modern" — `ThemeReadScript` installs the extension when `--list-extensions` lacks it (none for a built-in), then `workbench.colorTheme` is set to its name in code-server's `settings.json` (`WithTheme`, tested: merged as JSON, else the line replaced in a file with comments), which the editor applies as the file changes; `Code.tsx` asks when the frame is up and whenever the page's theme changes; the installer seeds Frappé. **Its version** rides on the vitals (`code_server`, the release the `~/.local/opt/code-server` link names) and `Latest.Code` is `setup.CodeVersion`, the release the installer carries (`health.PinnedCode`, set by the app): the ⓘ says when a machine lags it and Updates offers `what = code`, `remuda code install` on the machine (`updates.Plan`, tested). `web/src/features/code/Code.tsx` is the picker (machine, then a folder from the roster's workspaces — or **All workspaces on the machine**, its first row and the default past one folder: `POST /api/code/{machine}/workspace` writes every folder the core has a workspace in to `~/.config/code-server/remuda.code-workspace` on the machine, `code.Service.Workspace` / `WorkspaceJSON`, tested, and the frame opens `?workspace=` on it; the file is written again whenever the roster's folders change, and the editor, watching it, takes the new folders in place) and the iframe, kept mounted behind the other modes once opened. `actions.openInCode(machine, folder, path, line?)` (the files rail's code button, the Changes lens's per-file button, the file viewer's header button — the last two at a line; store field `codeFile`, a folder of "" keeps the one picked) switches the mode and moves the picker to that machine and folder; **when that editor is already on screen** the file goes to it in place — `POST /api/code/{machine}/open {path, line}` → `code.Service.Open`, code-server's own CLI with `--reuse-window` over its IPC socket (`OpenScript`, tested; `file:line` carries the line; the CLI exits 0 without a listener, so its last line is read for "error") — and nothing reloads; only a first frame mounts with `payload=[["openFile","vscode-remote://<authority>/path"]]`
  (the path escaped per segment), which the workbench opens on load —
  the authority is what code-server's own page states (`Status.Authority`,
  read off `data-settings` by the probe: "remote" since 4.9x, the host
  before; the page's host when the probe found none), or the editor
  answers "Unable to resolve resource"; the frame's address is settled once per request, so
  coming back to the folder later does not open the file again; a path that is the folder itself opens no file (the rail can name it after a Read of the directory). **Follow** (the Code bar's button, pref `code.follow`): while the pane on screen in Agents runs an agent on this machine, its tail is polled every 3 s (`useChat`, `last=4`) and every edit it finishes — `newestEdit` in `code/follow.ts`, tested: the Edit / Write / MultiEdit / NotebookEdit with no error whose result came last (its call's `at` plus `took`, since calls made side by side finish out of order; the order made where a time is missing), named by `tool_id` — opens in the editor the same way; what was already there when Follow began is not news. The flag `-code-port`
  changes the port on every machine at once. **A Windows PC has no
  code-server** (`features/roster/system.ts`, tested: `onWindows` by the
  roster's machine `os`, `editorOption`): the Code mode lists it in the
  machine pick, disabled, "no code-server for Windows", and never picks it
  (`live` leaves it out; with no other machine the page says so); the
  folder's and the card's "Open in the editor", the files rail's code
  button, the Changes lens's per-file one (`Review`'s `editor`) and the
  file viewer's are absent for its panes.
