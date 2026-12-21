#!/bin/sh
# Installs remuda-core (rc), the terminal runtime remuda's machines move to
# (github.com/dev1antdev/remuda-core, Apache-2.0), or updates it:
#   - a pinned release, its checksum verified against the sums below
#   - into ~/.local/bin, where remuda looks for it: remuda-core, with `rc`
#     beside it when no rc is there; on Windows remuda-core.exe and Microsoft's
#     ConPTY beside remuda.exe; on macOS as `remuda core.app`, which
#     remuda-core keeps under ~/.local/share/remuda-core itself
#   - one installed already is swapped with its own `update --from`: its core
#     restarts on the new build and its terminals keep running; on macOS the new
#     `remuda core.app` installs itself over the old one (`--rc-install-bundle`,
#     since an older core refuses a release signed with remuda-core's own
#     certificate) and the running core restarts on it (`server restart`)
#   - a fresh one starts nothing: its core starts when something connects
#   - one as new as this script's, or newer, is left as it is
# Usage: install-core.sh [install|status]
# The binary carries it: `remuda core [-host H] [install|status]`;
# `remuda uninstall -core` takes it away.
set -eu

ACTION="${1:-install}"
VERSION="${CORE_VERSION:-0.4.2}"
BIN="$HOME/.local/bin"
EXE="remuda-core"
EXT="tar.gz"

# checksums of the release assets this script knows (sha256, as the release's
# checksums.txt lists them); another version needs CORE_SHA256 set by hand
case "$(uname -s)-$(uname -m)" in
MINGW*-x86_64 | MSYS*-x86_64 | CYGWIN*-x86_64) TARGET="windows-x86_64"; EXE="remuda-core.exe"; EXT="zip"; KNOWN="4f4af91abbe63e3514e7ead97a6d21cf3141c171dc2fd22a28327b219a935bfc" ;;
Darwin-arm64) TARGET="macos-aarch64"; KNOWN="a0f49320f8004f31eb95b8fabf514139b4968a60a1e992ecfeb37d368fe208f4" ;;
Darwin-x86_64) TARGET="macos-x86_64"; KNOWN="18c92f604a9a9fd92691a3ce1a2666f3b0ef1910be7ce7213e3bc549a9feb76f" ;;
Linux-aarch64 | Linux-arm64) TARGET="linux-aarch64"; KNOWN="c8d2754bd84f0b67b2e7c32f8598ee7eff4748a3b7f7a7c7d0d0c638ebb5c0f1" ;;
Linux-x86_64) TARGET="linux-x86_64"; KNOWN="f89d2b421417492c5ce060f4796bc73657551fc29da6ff9ea94da9a0d1e26f17" ;;
*) echo "remuda-core has no build for $(uname -s) $(uname -m)"; exit 1 ;;
esac
[ "$VERSION" = "0.4.2" ] || KNOWN=""
SHA="${CORE_SHA256:-$KNOWN}"
CORE="$BIN/$EXE"
# A Mac bundle whose install succeeded but whose restart did not: the next install finishes the restart.
RESTART="$HOME/.local/share/remuda-core/restart-pending"

# installed is the version of the remuda-core here, nothing when there is none.
installed() { if [ -x "$CORE" ]; then "$CORE" --version 2>/dev/null | sed -n 's/^rc //p' | head -1; fi; }

# whole says whether what remuda-core needs beside its binary is there: ConPTY on Windows, put in place before the binary.
whole() { case "$TARGET" in windows-*) [ -f "$BIN/conpty/conpty.dll" ] && [ -f "$BIN/conpty/x64/OpenConsole.exe" ] ;; *) true ;; esac; }

# conpty puts the release's ConPTY in place whole: copied beside it first, checked, then swapped in.
conpty() {
    rm -rf "$BIN/conpty.new" && cp -R "$TMP/conpty" "$BIN/conpty.new" &&
        [ -f "$BIN/conpty.new/conpty.dll" ] && [ -f "$BIN/conpty.new/x64/OpenConsole.exe" ] &&
        rm -rf "$BIN/conpty" && mv "$BIN/conpty.new" "$BIN/conpty"
}

# older says whether version $1 is older than $2.
older() {
    awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, /[.-]/); split(b, y, /[.-]/)
        for (i = 1; i <= 3; i++) { if (x[i] + 0 < y[i] + 0) exit 0; if (x[i] + 0 > y[i] + 0) exit 1 }
        exit 1 }'
}

case "$ACTION" in
status)
    HAVE="$(installed)"
    if [ -n "$HAVE" ]; then echo "remuda-core $HAVE at $CORE"; else echo "remuda-core is not installed here"; fi
    exit 0
    ;;
install) ;;
*) echo "usage: install-core.sh [install|status]"; exit 2 ;;
esac

# one install at a time here, held from the look at what is installed to the end: a folder holding its pid, let go
# however this ends but a kill -9; never taken over, since telling a dead install from one that just began is a race
mkdir -p "$BIN"
LOCK="$BIN/.remuda-core-install"
if ! mkdir "$LOCK" 2>/dev/null; then
    echo "another remuda-core install runs here (pid $(cat "$LOCK/pid" 2>/dev/null || echo unknown)); if none does, remove $LOCK and try again"
    exit 1
fi
TMP=""
trap 'rm -rf "$LOCK" ${TMP:+"$TMP"}' EXIT
trap 'exit 1' INT TERM HUP
echo $$ > "$LOCK/pid"

HAVE="$(installed)"
if [ -n "$HAVE" ] && ! older "$HAVE" "$VERSION" && whole; then
    case "$TARGET" in
    macos-*)
        if [ -f "$RESTART" ]; then
            "$CORE" server restart || { echo "remuda-core $HAVE is in place, but its running core did not restart on it: run $CORE server restart"; exit 1; }
            rm -f "$RESTART"
            echo "remuda-core $HAVE at $CORE: its core restarted on it"
            exit 0
        fi
        ;;
    esac
    echo "remuda-core $HAVE already at $CORE"
    exit 0
fi
[ -n "$SHA" ] || { echo "no known checksum for remuda-core $VERSION $TARGET — set CORE_SHA256"; exit 1; }
# beside the target rather than in /tmp: a noexec temp mount could not run the check below
TMP="$(mktemp -d "$HOME/.local/remuda-core.XXXXXX")"
ARCHIVE="$TMP/core.$EXT"
URL="https://github.com/dev1antdev/remuda-core/releases/download/remuda-v$VERSION/remuda-core-$TARGET.$EXT"
echo "downloading $URL"
# either fetcher: a host with wget alone (the release installer's own rule) gets its core too
if command -v curl >/dev/null 2>&1; then
    curl -fsSL -o "$ARCHIVE" "$URL"
elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$ARCHIVE" "$URL"
else
    echo "curl or wget is needed to download remuda-core"; exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then GOT=$(sha256sum "$ARCHIVE" | cut -d' ' -f1); else GOT=$(shasum -a 256 "$ARCHIVE" | cut -d' ' -f1); fi
[ "$GOT" = "$SHA" ] || { echo "checksum mismatch: got $GOT, want $SHA"; exit 1; }
echo "checksum ok"
case "$TARGET" in
windows-*) "$(cygpath -u "$SYSTEMROOT")/System32/tar.exe" -xf "$ARCHIVE" -C "$TMP" ;; # Windows' own tar opens a zip, Git Bash's cannot
*) tar -xzf "$ARCHIVE" -C "$TMP" ;;
esac
case "$TARGET" in
macos-*) NEW="$TMP/remuda core.app/Contents/MacOS/remuda-core"; FROM="$TMP/remuda core.app" ;;
*) NEW="$TMP/$EXE"; FROM="$NEW" ;;
esac
"$NEW" --version >/dev/null 2>&1 || { echo "the downloaded remuda-core does not run on this machine"; exit 1; }

if [ -n "$HAVE" ] && older "$HAVE" "$VERSION"; then
    case "$TARGET" in
    macos-*)
        "$NEW" --rc-install-bundle "$NEW" "$CORE" || exit 1
        mkdir -p "${RESTART%/*}" && : > "$RESTART" || exit 1
        "$CORE" server restart || { echo "remuda-core $VERSION is in place, but its running core did not restart on it: run $CORE server restart"; exit 1; }
        rm -f "$RESTART"
        ;;
    *) "$CORE" update --from "$FROM" ;;
    esac
    echo "remuda-core updated from $HAVE to $VERSION: its terminals kept running"
elif [ -n "$HAVE" ]; then
    conpty
    echo "remuda-core $HAVE at $CORE: its ConPTY put back"
else
    case "$TARGET" in
    macos-*) "$NEW" --rc-install-bundle "$NEW" "$CORE" ;;
    windows-*) conpty && cp "$NEW" "$CORE.new" && mv -f "$CORE.new" "$CORE" || exit 1 ;;
    *) cp "$NEW" "$CORE.new" && chmod 755 "$CORE.new" && mv -f "$CORE.new" "$CORE" || exit 1 ;;
    esac
    echo "remuda-core $VERSION installed at $CORE"
fi
case "$TARGET" in
windows-*) ;;
*) command -v rc >/dev/null 2>&1 || [ -e "$BIN/rc" ] || ln -s remuda-core "$BIN/rc" ;;
esac
# linger: without it systemd ends the core with the last login, an ssh session's too
if [ "$(uname -s)" = Linux ] && command -v loginctl >/dev/null 2>&1; then
    loginctl --no-ask-password enable-linger "$(id -un)" 2>/dev/null || echo "warning: loginctl enable-linger was refused, so the core stops when your last login ends; run sudo loginctl enable-linger -- $(id -un) on this machine once"
fi
"$CORE" --version
