#!/bin/sh
# make e2e — the end-to-end smoke: a throwaway remuda-core on a socket of
# its own, a remuda of its own on top of it and headless Chrome, driven by
# e2e/smoke.mjs over the DevTools protocol, then e2e/display.mjs, every
# screen at two widths in two languages, checked for its place on the
# screen. Nothing of the person's is touched: the core and remuda get a HOME,
# a socket and a state dir under one temp folder, which goes when the run
# passes (E2E_KEEP=1 keeps it).
#
# Env: E2E_PORT (7431), E2E_CDP_PORT (9361), E2E_CODE_PORT (7439: a code-server
# port nothing answers on, so the Code mode never reaches the person's own),
# E2E_BIN (built when unset), E2E_CORE (remuda-core), CHROME_BIN (found when unset), E2E_OUT (screenshots,
# <tmp>/shots when unset), E2E_KEEP, E2E_SMOKE_ONLY (the smoke alone).
# E2E_DEVICES=<IP>:<port> (a literal address, like 192.168.1.9:7432) runs the device fixture instead — a proxy on
# that address serving this run's dressed remuda to a phone for a person's manual check (e2e/devices.mjs); smoke,
# display and Chrome do not run, and Ctrl-C ends it.
# It logs the Chrome build and, where fontconfig is there, the fonts that Roboto, sans-serif and monospace resolve to.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
port=${E2E_PORT:-7431}
cdp=${E2E_CDP_PORT:-9361}
codeport=${E2E_CODE_PORT:-7439}
bin=${E2E_BIN:-$root/bin/remuda}
core=${E2E_CORE:-remuda-core}

say() { printf 'e2e: %s\n' "$1"; }
fail() { say "FAIL: $1"; exit 1; }

core=$(command -v "$core") || fail "no remuda-core on PATH (E2E_CORE names one)"
case $core in /*) ;; *) core=$PWD/$core ;; esac
command -v node >/dev/null 2>&1 || fail "no node on PATH"
command -v curl >/dev/null 2>&1 || fail "no curl on PATH"
chrome=${CHROME_BIN:-}
if [ -z "${E2E_DEVICES:-}" ]; then
  if [ -z "$chrome" ]; then
    for candidate in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" google-chrome google-chrome-stable chromium chromium-browser; do
      if command -v "$candidate" >/dev/null 2>&1; then chrome=$candidate; break; fi
    done
  fi
  [ -n "$chrome" ] || fail "no Chrome found: set CHROME_BIN"
  say "chrome: $("$chrome" --version 2>/dev/null || echo unknown)"
  if command -v fc-match >/dev/null 2>&1; then
    say "fonts: Roboto → $(fc-match -f '%{family}' Roboto), sans-serif → $(fc-match -f '%{family}' sans-serif), monospace → $(fc-match -f '%{family}' monospace)"
  fi
fi

if [ -z "${E2E_BIN:-}" ]; then
  say "building bin/remuda"
  (cd "$root" && make -s build >/dev/null) || fail "make build"
fi

# A unix socket path must stay short, so the run lives under /tmp, not the system's long temp dir.
tmp=$(mktemp -d /tmp/e2e.XXXXXX)
tmp=$(cd "$tmp" && pwd -P) # a physical path: the core reports one, and /tmp is a link on macOS
home=$tmp/home
out=${E2E_OUT:-$tmp/shots}
mkdir -p "$home" "$tmp/ws" "$tmp/state" "$tmp/chrome" "$out"
# the core's whole world under the run's folder, as internal/core/coretest starts one, exported so that every
# remuda-core command of the run, remuda's own `remuda-core connect` too, reaches this core and never the person's;
# RC_LAUNCHD_DIRECT names this shell, the core's parent, so macOS does not hand the core to launchd
mkdir -m 700 "$tmp/run" "$tmp/xdg-state" "$tmp/xdg-config"
# no herdr answers under these: the move at the person's press asks it, and it must not reach the person's
export HERDR_SOCKET_PATH=$tmp/herdr.sock HERDR_SOCKET=$tmp/herdr.sock
export RC_SESSION=e2e RC_SOCKET=$tmp/rc.sock XDG_RUNTIME_DIR=$tmp/run XDG_STATE_HOME=$tmp/xdg-state XDG_CONFIG_HOME=$tmp/xdg-config RC_LAUNCHD_DIRECT=$$

# The agents' CLIs are stand-ins, first on every PATH the run's scripts build ($HOME/.local/bin leads remuda's own PATH
# line): the vitals probe runs `claude --version` and `claude auth status`, and the person's real Claude Code would
# reach their account through the macOS keychain, which no throwaway HOME hides — nor may a real codex, gemini, kimi or
# opencode run.
mkdir -p "$home/.local/bin"
for agent in claude codex gemini kimi opencode; do
  printf '#!/bin/sh\n# the e2e stand-in for %s: a version, nothing else\n[ "$1" = --version ] && echo "0.0.0 (e2e stand-in)"\nexit 0\n' "$agent" >"$home/.local/bin/$agent"
  chmod +x "$home/.local/bin/$agent"
done
export PATH="$home/.local/bin:$PATH"
# one binary serves, connects and stops: remuda looks for remuda-core by that name, first on this PATH
ln -s "$core" "$home/.local/bin/remuda-core"
core=$home/.local/bin/remuda-core

stop() {
  status=$?
  trap - EXIT INT TERM
  [ -n "${cpid:-}" ] && kill "$cpid" 2>/dev/null || true
  [ -n "${jpid:-}" ] && kill "$jpid" 2>/dev/null || true
  # remuda goes first and is waited for: a remuda still up reaches for its runtime again, and `remuda-core connect`
  # starts a core where none answers
  if [ -n "${rpid:-}" ]; then
    kill "$rpid" 2>/dev/null || true
    wait "$rpid" 2>/dev/null || true
  fi
  HOME=$home "$core" server stop >/dev/null 2>&1 || true
  [ -n "${corepid:-}" ] && kill "$corepid" 2>/dev/null || true
  wait 2>/dev/null || true
  chrome_gone
  if [ "$status" -ne 0 ]; then
    say "logs in $tmp (core.log, remuda.log, chrome.log), screenshots in $out"
  elif [ -z "${E2E_KEEP:-}" ]; then
    rm -rf "$tmp" 2>/dev/null || rm -rf "$tmp" 2>/dev/null || say "left $tmp behind"
  fi
  exit "$status"
}
# Chrome's helpers outlive the pid that was killed and keep writing the profile for a moment; the rm raced them once.
chrome_gone() {
  i=0
  while [ "$i" -lt 40 ] && pgrep -f -- "--user-data-dir=$tmp/chrome" >/dev/null 2>&1; do sleep 0.25; i=$((i+1)); done
}
trap stop EXIT INT TERM

say "starting a throwaway remuda-core at $RC_SOCKET"
HOME=$home "$core" serve >"$tmp/core.log" 2>&1 </dev/null &
corepid=$!
up() { [ -S "$RC_SOCKET" ]; }
i=0
while ! up; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || fail "the core did not start: $(cat "$tmp/core.log")"
  sleep 0.5
done

say "starting remuda on 127.0.0.1:$port"
HOME=$home REMUDA_STATE_DIR=$tmp/state "$bin" -addr "127.0.0.1:$port" -code-port "$codeport" -no-version-check >"$tmp/remuda.log" 2>&1 &
rpid=$!
i=0
while ! curl -sf "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || fail "remuda did not answer: $(cat "$tmp/remuda.log")"
  sleep 0.5
done
token=$(HOME=$home REMUDA_STATE_DIR=$tmp/state "$bin" -print-token)

if [ -n "${E2E_DEVICES:-}" ]; then
  say "the device fixture: a proxy on http://$E2E_DEVICES (Ctrl-C ends the run)"
  E2E_URL="http://127.0.0.1:$port" E2E_TOKEN=$token E2E_TMP=$tmp E2E_DEVICES=$E2E_DEVICES node "$root/e2e/devices.mjs"
  exit 0
fi

# The Jira of the run's own: a server-flavoured site on this machine, so the Jira mode has a list to read and the
# person's own site is never reached. The smoke runs before the display checks, so it is set up before both.
jiraport=${E2E_JIRA_PORT:-7441}
say "starting a Jira of the run's own on 127.0.0.1:$jiraport"
E2E_JIRA_PORT=$jiraport node "$root/e2e/fakejira.mjs" >"$tmp/jira.log" 2>&1 &
jpid=$!
i=0
while ! curl -sf -o /dev/null -H 'Authorization: Bearer e2e' "http://127.0.0.1:$jiraport/rest/api/2/myself"; do
  i=$((i + 1))
  [ "$i" -lt 40 ] || fail "the Jira of the run did not answer: $(cat "$tmp/jira.log")"
  sleep 0.25
done

say "starting Chrome"
sandbox=
[ -n "${CI:-}" ] && sandbox=--no-sandbox
"$chrome" --headless=new $sandbox --disable-gpu --disable-dev-shm-usage --no-first-run --no-default-browser-check \
  --remote-debugging-port="$cdp" --user-data-dir="$tmp/chrome" about:blank >"$tmp/chrome.log" 2>&1 &
cpid=$!
i=0
while ! curl -sf "http://127.0.0.1:$cdp/json/version" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || fail "Chrome did not answer: $(cat "$tmp/chrome.log")"
  sleep 0.5
done

E2E_URL="http://127.0.0.1:$port" E2E_CDP="http://127.0.0.1:$cdp" E2E_TOKEN=$token E2E_OUT=$out E2E_WS_DIR=$tmp/ws E2E_JIRA="http://127.0.0.1:$jiraport" \
  node "$root/e2e/smoke.mjs"
if [ -z "${E2E_SMOKE_ONLY:-}" ]; then
  say "the display checks: every screen at a desk's width and a phone's, in English and Russian"
  E2E_URL="http://127.0.0.1:$port" E2E_CDP="http://127.0.0.1:$cdp" E2E_TOKEN=$token E2E_OUT=$out E2E_TMP=$tmp E2E_JIRA="http://127.0.0.1:$jiraport" \
    node "$root/e2e/display.mjs"
fi
if grep -q '^WRITE ' "$tmp/jira.log"; then
  fail "remuda wrote to Jira: $(grep '^WRITE ' "$tmp/jira.log" | head -3)"
fi
say "Jira read only"
say "ok"
