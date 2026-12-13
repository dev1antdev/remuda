# internal/setup

- **Installing and uninstalling need no checkout** (`internal/setup`: six
  embedded POSIX scripts, and `setup_test.go` drives them in a temp HOME
  with stand-ins for launchctl, systemctl, herdr, brew and ssh first on
  PATH — never against the real machine; a Windows PC's way through
  stand-ins for uname, cygpath and powershell.exe, `windows_test.go` and
  `uninstall_win_test.go`, and against the CI runner itself in
  `live_windows_test.go`). **A Windows host**: `setup -host` asks it
  `uname -s` first (`remoteSystem`: Git Bash's MINGW…, or the
  "is not recognized" of cmd.exe or PowerShell, answered with the
  DefaultShell line), refuses `-server` there, and after remuda-core
  (`install-core.sh`: the `.zip` through Windows' own `tar.exe`) and
  install.sh (MINGW: the `remuda-windows-<arch>.exe` asset at
  `~/.local/bin/remuda.exe`, a running one renamed aside first) installs no
  service; `uninstall.sh` there takes
  remuda.exe and `%APPDATA%\remuda`, and with `-herdr` the package under
  `~/.herdr/packages` (never `~/.herdr/worktrees`), its folders and its
  entry on the account's PATH. `install.sh` is the one line
  people pipe to sh, a release asset (`releases/latest/download/
  install.sh`, uploaded by release.yml): the binary for the OS and CPU,
  checked against `checksums.txt` (no match, no install), put at
  `~/.local/bin/remuda`, then `remuda setup -open`; its work sits in
  `main`, called on the last line, so a download cut off half way runs
  nothing. `REMUDA_INSTALL_VERSION` / `_ONLY` / `_MISSING` / `_BASE` steer
  it, and `setup -host H` runs it on H with ONLY and MISSING (and this
  build's tag when it is a release, `installEnv`), so a remote without
  remuda fetches the binary for its own OS and CPU. Every script `-host`
  sends goes on the ssh session's stdin (`sshx.Remote` / `RemoteWithInput`), its
  variables and arguments inside the script, so a tcsh or fish login shell reads
  the line as it is written and Dropbear's 9000-byte command limit is never
  reached. `-open` waits for
  `/api/health` and opens the page on a Mac at the desk, the address
  handed to `osascript` on stdin (`openPage` in local.go: the token never
  goes on a command line; on Linux the link is only printed). `remuda
  uninstall [-host H] [-data] [-code] [-core] [-herdr] [-all] [-yes] [-n]` is
  `uninstall.sh` behind `setup.Removal`: `plan` prints what would go and
  what stays (exit 10 when nothing would), the person is asked
  (`confirm`: no terminal means no), `run` removes — the service, the
  binary, the log and the ssh masters always; the state dir, code-server,
  remuda-core (the core of every session under its state folder stopped
  first, `RC_SESSION=<s> remuda-core server stop`, every terminal in them
  ending, hidden ones too — nothing of it goes while any remuda-core of the
  account still runs afterwards (`core_running`: `pgrep -x`, `tasklist` on
  Windows; a session on a socket of its own), when that check itself
  fails, or with no binary to stop them — then the binary, its `rc` link (relative, or into the
  bundle), ConPTY on Windows, the app bundles under
  `~/.local/share/remuda-core`, its state and config folders; linger is
  said to stay on) and herdr (its hooks first, then its server stopped, the binary through
  brew or from under HOME, its folders) only by their flags. A folder is
  deleted as the state dir only when remuda's files are in it.
  `Removal.Remove` starts the local script in a session of its own
  (`Setsid`): typed into a herdr pane, `-herdr` stops the server that
  pane lives in, and herdr ends the pane's process group with it (seen in
  a container: the script died right after the stop). A remuda the
  service does not run (`by_hand`: pgrep minus this command and the
  service's pid) is only pointed out — and stopped when herdr goes, since a
  remuda that starts herdr's server would bring it back. `remuda
  code [-host H] [-port N] [install|uninstall|status]` is
  `install-code.sh` (`setup.Code`). **remuda-core** (`remuda core [-host H]
  [install|status]`, `install-core.sh`, `setup.Core`, tested in
  `core_test.go` on stand-ins for uname, curl, loginctl, cygpath and
  Windows' own `tar.exe`; wget alone fetches it, as the release installer
  does): the terminal runtime (dev1antdev/remuda-core), `setup.CoreVersion`
  pinned with the five
  builds' sha256 in the script (another version needs `CORE_SHA256`), into
  `~/.local/bin` — `remuda-core` with an `rc` link when no `rc` is on PATH;
  on Windows `remuda-core.exe` and `conpty/` beside `remuda.exe`, ConPTY
  (`conpty.dll` and `x64/OpenConsole.exe`) staged as `conpty.new` and
  swapped in before the exe, and counted as part of it (an install missing it is
  not current, for the installer or the vitals, and a run puts it back), the zip
  opened by `%SYSTEMROOT%\System32\tar.exe`; on a Mac `remuda core.app` by
  its own `--rc-install-bundle` — the download held in
  `~/.local/remuda-core.XXXXXX` (a noexec `/tmp` could not run the check)
  and removed; one install at a time (`~/.local/bin/.remuda-core-install`,
  a folder holding its pid, let go by the exit trap on any end but a kill
  -9 and never taken over: a second install names it and stops); one installed already is swapped by its own `update --from`
  (its terminals keep running), one as new or newer left alone, a fresh
  one starts nothing; on Linux `loginctl --no-ask-password
  enable-linger` (the service and code-server installers too), said when
  refused.
  `remuda setup` installs it and nothing else (never under `-server`; a
  failure ends setup, since a machine without its runtime is not set up and
  no service comes up to offer it again — CI's Windows job checks it really
  lands there, `live_windows_test.go`); the
  vitals read `remuda_core` and, when the skillshare probe runs,
  `skillshare` (its version), `skillshare_via` (`local` | `brew` | `other`,
  non-empty whenever it is on PATH) and `skillshare_migrate` (a Windows
  machine where `--version` was not run); Updates offers `what = core` ("Install
  remuda-core" / "Update remuda-core") on every machine where it is
  missing or older and a build exists (a Mac or Linux
  on either CPU, Windows on x86-64: `AssetName` less Windows on arm),
  whatever the backend, run as this remuda's own installer
  (`setup.CoreInstaller`, the script `remuda core -host H install` runs)
  over the machine's shell, so no remuda need be there — the command
  shown names it, its version and the script's sha256 (`naming`: an
  installer changed since it was shown makes it stale), the installer
  itself the job's script
  (`Update.script`, never sent back on Run: Update everywhere's request
  for a fleet of installs stays under its 1 MB); Update
  everywhere puts it everywhere before the move — on a remote after its
  remuda release (`remoteOrder`), on the page's own host before it. An
  agent's update on a machine connected without its core moves no chat
  and stands done (`chatsMoved`: `Ready`'s `machines.NoCoreError`).
  **skillshare** (`install-skillshare.sh`, `setup.SkillshareInstaller`,
  `setup.SkillshareVersion = 0.37.1`): the one source that syncs skills,
  agents, MCP servers and hooks into every coding agent (github.com/runkids/
  skillshare, MIT, a Go binary remuda installs and drives, never forks).
  Updates offers `what = skillshare` ("Install skillshare" / "Update
  skillshare") where the vitals find no skillshare on PATH, or one written
  by this installer (`~/.local/bin/skillshare`, not a link) and older than
  the pin, on a machine with a build (the `AssetName` test, less Windows on
  arm); one installed another way (brew, uv, pipx, nix) is refused with its
  words, and so is a Windows machine with a pending migration
  (`ss_pending`, the same `script.SkillsharePending`). The five builds'
  sha256 are in the script (`SKILLSHARE_SHA256` for another version); it
  writes nothing beside another install, holds a lock, checks the sum, runs
  the fresh binary once with every folder of its own inside the temp folder,
  and installs nothing else — `skillshare init`, `push`, `pull` and `sync`
  are the person's in a terminal; remuda runs exactly one skillshare
  command on a machine, `skillshare ui start` from Settings › skillshare
  (`internal/skillshare`), at the person's press, with skillshare's own
  cache, pid and log writes — and nothing else that writes (rev 3: where
  `sync` writes is whatever each machine's config says, and `pull`
  re-resolves its repository and syncs before returning).
  Update everywhere carries it only as an update of this installer's own
  (`pendingUpdate`), after `code`.
