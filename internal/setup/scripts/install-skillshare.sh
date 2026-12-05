#!/bin/sh
# Installs skillshare (github.com/runkids/skillshare, MIT), the one source that
# syncs skills, agents, MCP servers and hooks into every coding agent, or
# updates it:
#   - a pinned release, its checksum verified against the sums below
#   - into ~/.local/bin, where remuda looks for it and PATH already has it:
#     skillshare, or skillshare.exe on Windows
#   - one installed another way (Homebrew, uv, pipx, nix) is left alone: this
#     installer only manages ~/.local/bin/skillshare
#   - one as new as this script's, or newer, is left as it is
#   - nothing else is set up: skillshare init, pull and sync are the person's
#     to run in a terminal
#   - on Windows an old %USERPROFILE%\.config\skillshare folder, which
#     skillshare's next run would move and follow with a rewrite of its config,
#     refuses the update until the person has run skillshare there once
# The binary carries it: the Updates row runs it over the machine's shell.
set -eu

VERSION="${SKILLSHARE_VERSION:-0.37.1}"
BIN="$HOME/.local/bin"
EXE="skillshare"
EXT="tar.gz"
SKILLSHARE_AUTO_UPDATE_CHECK=false
export SKILLSHARE_AUTO_UPDATE_CHECK

# checksums of the release assets this script knows (sha256, as the release's
# checksums.txt lists them); another version needs SKILLSHARE_SHA256 set by hand
case "$(uname -s)-$(uname -m)" in
MINGW*-x86_64 | MSYS*-x86_64 | CYGWIN*-x86_64) ASSET="windows_amd64"; EXE="skillshare.exe"; EXT="zip"; KNOWN="47246f8c916bd62d13bfd54b465d0a483a998544df85ff8e61651a22c35da090" ;;
Darwin-arm64) ASSET="darwin_arm64"; KNOWN="54bf951cfad8382e466c8569f76cfe97f2a2c62c8c6ac203ee9edfea1edf6fdf" ;;
Darwin-x86_64) ASSET="darwin_amd64"; KNOWN="4c1b74812449092a4af050c983aa6b752b95fd3771a316aa2cbade93a683f3c0" ;;
Linux-aarch64 | Linux-arm64) ASSET="linux_arm64"; KNOWN="3dd1265e08c19706e8f5c2e5152276f9a88c69750fd9142e24d549b2d8998f52" ;;
Linux-x86_64) ASSET="linux_amd64"; KNOWN="8236c8015cff32e60f8c56c041debecdbb2dbd4271fcf911e8825c3db6d1809f" ;;
*) echo "skillshare has no build this installer knows for $(uname -s) $(uname -m)"; exit 1 ;;
esac
[ "$VERSION" = "0.37.1" ] || KNOWN=""
SHA="${SKILLSHARE_SHA256:-$KNOWN}"
TARGET="$BIN/$EXE"

# one installed another way is the person's to update: never overwrite it, and
# never write anything before saying so
FOUND="$(command -v skillshare 2>/dev/null || true)"
if [ -n "$FOUND" ] && { [ "$FOUND" != "$BIN/skillshare" ] && [ "$FOUND" != "$BIN/skillshare.exe" ] || [ -L "$TARGET" ]; }; then
    echo "skillshare is installed at $FOUND another way (Homebrew, uv, pipx, nix…): update it that way; this installer only manages $TARGET"
    exit 1
fi

# a Windows machine whose old config folder skillshare would still move: run
# skillshare once there first, where the person sees what it writes
if ss_pending; then
    echo "an old ~/.config/skillshare folder is still on this machine: run skillshare once in a terminal there so it moves it — or remove it, if skillshare already lives in its new folder — then update"
    exit 1
fi

# one install at a time here, held from the first look at what is installed to
# the end: a folder holding its pid, let go however this ends but a kill -9
mkdir -p "$BIN"
LOCK="$BIN/.skillshare-install"
if ! mkdir "$LOCK" 2>/dev/null; then
    echo "another skillshare install runs here (pid $(cat "$LOCK/pid" 2>/dev/null || echo unknown)); if none does, remove $LOCK and try again"
    exit 1
fi
TMP=""
trap 'rm -rf "$LOCK" ${TMP:+"$TMP"}' EXIT
trap 'exit 1' INT TERM HUP
echo $$ > "$LOCK/pid"

# installed is the version of the skillshare here, nothing when there is none.
installed() { if [ -x "$TARGET" ]; then "$TARGET" --version 2>/dev/null | sed -n 's/^skillshare v\{0,1\}//p' | head -1; fi; }

# older says whether version $1 is older than $2.
older() {
    awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, /[.-]/); split(b, y, /[.-]/)
        for (i = 1; i <= 3; i++) { if (x[i] + 0 < y[i] + 0) exit 0; if (x[i] + 0 > y[i] + 0) exit 1 }
        exit 1 }'
}

HAVE="$(installed)"
if [ -n "$HAVE" ] && ! older "$HAVE" "$VERSION"; then
    echo "skillshare $HAVE already at $TARGET"
    exit 0
fi
[ -n "$SHA" ] || { echo "no known checksum for skillshare $VERSION $ASSET — set SKILLSHARE_SHA256"; exit 1; }

# beside the target rather than in /tmp: a noexec temp mount could not run the check below
TMP="$(mktemp -d "$HOME/.local/skillshare.XXXXXX")"
ARCHIVE="$TMP/skillshare.$EXT"
URL="https://github.com/runkids/skillshare/releases/download/v$VERSION/skillshare_${VERSION}_${ASSET}.$EXT"
echo "downloading $URL"
# either fetcher: a host with wget alone gets its skillshare too
if command -v curl >/dev/null 2>&1; then
    curl -fsSL -o "$ARCHIVE" "$URL"
elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$ARCHIVE" "$URL"
else
    echo "curl or wget is needed to download skillshare"; exit 1
fi
if command -v sha256sum >/dev/null 2>&1; then GOT=$(sha256sum "$ARCHIVE" | cut -d' ' -f1); else GOT=$(shasum -a 256 "$ARCHIVE" | cut -d' ' -f1); fi
[ "$GOT" = "$SHA" ] || { echo "checksum mismatch: got $GOT, want $SHA"; exit 1; }
echo "checksum ok"
case "$ASSET" in
windows_*) "$(cygpath -u "$SYSTEMROOT")/System32/tar.exe" -xf "$ARCHIVE" -C "$TMP" ;; # Windows' own tar opens a zip, Git Bash's cannot
*) tar -xzf "$ARCHIVE" -C "$TMP" ;;
esac

# a fresh skillshare runs once with every folder of its own inside the temp
# folder, so its startup maintenance cannot touch the person's
TMPHOME="$TMP/home"
mkdir -p "$TMPHOME"
TMPWIN="$(cygpath -w "$TMP" 2>/dev/null || printf '%s' "$TMP")"
if ! HOME="$TMPHOME" USERPROFILE="$TMPWIN/home" APPDATA="$TMPWIN/appdata" XDG_CONFIG_HOME="$TMPHOME/config" XDG_DATA_HOME="$TMPHOME/data" XDG_STATE_HOME="$TMPHOME/state" XDG_CACHE_HOME="$TMPHOME/cache" "$TMP/$EXE" --version >/dev/null 2>&1; then
    echo "the downloaded skillshare does not run on this machine"; exit 1
fi

case "$ASSET" in
windows_*) cp "$TMP/$EXE" "$TARGET.new" && mv -f "$TARGET.new" "$TARGET" || exit 1 ;;
*) cp "$TMP/$EXE" "$TARGET.new" && chmod 755 "$TARGET.new" && mv -f "$TARGET.new" "$TARGET" || exit 1 ;;
esac
if [ -n "$HAVE" ]; then
    echo "skillshare updated from $HAVE to $VERSION"
else
    echo "skillshare $VERSION installed at $TARGET"
fi
"$TARGET" --version
