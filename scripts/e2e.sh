#!/bin/sh
# make e2e — the end-to-end smoke: a throwaway remuda-core on a socket of
# its own, a remuda of its own on top of it and headless Chrome, driven by
# e2e/smoke.mjs over the DevTools protocol, then e2e/display.mjs, every
# screen at two widths in two languages, checked for its place on the
# screen. Nothing of the person's is touched: the core and remuda get a HOME,
# a socket and a state dir under one temp folder, which goes when the run
# passes (E2E_KEEP=1 keeps it).
#
# Env: E2E_PORT, E2E_CDP_PORT, E2E_JIRA_PORT pin a port; unset, the OS picks a free one and the run
# prints it. E2E_CODE_PORT (7439: a code-server port nothing answers on, so the Code mode never reaches
# the person's own). A pinned port already taken, or a code-server port something answers on, fails the
# run before anything starts, naming the port; each server is checked to be the run's own (remuda by the
# run's token, Chrome and the Jira by their own lines), so two runs at once never reach each other's.
# E2E_BIN (built when unset), E2E_CORE (remuda-core), CHROME_BIN (found when unset), E2E_OUT (screenshots,
# <tmp>/shots when unset), E2E_KEEP, E2E_SMOKE_ONLY (the smoke alone).
# E2E_DEVICES=<IP>:<port> (a literal address, like 192.168.1.9:7432) runs the device fixture instead — a proxy on
# that address serving this run's dressed remuda to a phone for a person's manual check (e2e/devices.mjs); smoke,
# display and Chrome do not run, and Ctrl-C ends it.
# It logs the Chrome build and, where fontconfig is there, the fonts that Roboto, sans-serif and monospace resolve to.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
port=${E2E_PORT:-}
cdp=${E2E_CDP_PORT:-0}
jiraport=${E2E_JIRA_PORT:-0}
codeport=${E2E_CODE_PORT:-7439}
bin=${E2E_BIN:-$root/bin/remuda}
core=${E2E_CORE:-remuda-core}

say() { printf 'e2e: %s\n' "$1"; }
fail() { say "FAIL: $1"; exit 1; }
# taken is true when anything answers or listens on 127.0.0.1:$1: curl exits 7 only when nothing listens.
taken() {
  rc=0
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" >/dev/null 2>&1 || rc=$?
  [ "$rc" -ne 7 ]
}
# free_port asks the OS for an unused 127.0.0.1 port (the idiom of e2e/display.mjs:658).
free_port() {
  node -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });'
}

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

# A pinned port that is already taken fails before the build and anything started: a stranger would answer for it.
if [ -n "${E2E_PORT:-}" ] && taken "$E2E_PORT"; then
  fail "port $E2E_PORT is taken (E2E_PORT) — unset E2E_PORT for a free one, or pin another"
fi
if [ -z "${E2E_DEVICES:-}" ]; then
  if [ -n "${E2E_CDP_PORT:-}" ] && taken "$E2E_CDP_PORT"; then
    fail "port $E2E_CDP_PORT is taken (E2E_CDP_PORT) — unset E2E_CDP_PORT for a free one, or pin another"
  fi
  if [ -n "${E2E_JIRA_PORT:-}" ] && taken "$E2E_JIRA_PORT"; then
    fail "port $E2E_JIRA_PORT is taken (E2E_JIRA_PORT) — unset E2E_JIRA_PORT for a free one, or pin another"
  fi
fi
if taken "$codeport"; then
  fail "port $codeport answers (E2E_CODE_PORT, 7439 unless set) — the Code mode must reach nothing there: set E2E_CODE_PORT to a port nothing listens on"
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

[ -n "$port" ] || port=$(free_port)
say "starting remuda on 127.0.0.1:$port (code-server port $codeport: nothing answers there)"
HOME=$home REMUDA_STATE_DIR=$tmp/state "$bin" -addr "127.0.0.1:$port" -code-port "$codeport" -no-version-check >"$tmp/remuda.log" 2>&1 &
rpid=$!
i=0
while ! curl -sf "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; do
  i=$((i + 1))
  kill -0 "$rpid" 2>/dev/null || fail "remuda exited: $(cat "$tmp/remuda.log")"
  [ "$i" -lt 60 ] || fail "remuda did not answer: $(cat "$tmp/remuda.log")"
  sleep 0.5
done
token=$(HOME=$home REMUDA_STATE_DIR=$tmp/state "$bin" -print-token)
# Only the remuda this run started accepts this run's token: another one answers 401 (not this remuda's /api/roster 200).
roster=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" "http://127.0.0.1:$port/api/roster" || true)
[ "$roster" = 200 ] || fail "port $port answers for another remuda (/api/roster: $roster with this run's token) — unset E2E_PORT for a free one, or pin another"

if [ -n "${E2E_DEVICES:-}" ]; then
  say "the device fixture: a proxy on http://$E2E_DEVICES (Ctrl-C ends the run)"
  E2E_URL="http://127.0.0.1:$port" E2E_TOKEN=$token E2E_TMP=$tmp E2E_DEVICES=$E2E_DEVICES node "$root/e2e/devices.mjs"
  exit 0
fi

# The Jira of the run's own: a server-flavoured site on this machine, so the Jira mode has a list to read and the
# person's own site is never reached. The smoke runs before the display checks, so it is set up before both.
say "starting a Jira of the run's own"
E2E_JIRA_PORT=$jiraport node "$root/e2e/fakejira.mjs" >"$tmp/jira.log" 2>&1 &
jpid=$!
i=0
while ! grep -q '^fake jira on http://127\.0\.0\.1:[0-9][0-9]*$' "$tmp/jira.log" 2>/dev/null; do
  i=$((i + 1))
  kill -0 "$jpid" 2>/dev/null || fail "the Jira of the run exited: $(cat "$tmp/jira.log")"
  [ "$i" -lt 40 ] || fail "the Jira of the run did not answer: $(cat "$tmp/jira.log")"
  sleep 0.25
done
jiraport=$(sed -n 's|^fake jira on http://127\.0\.0\.1:\([0-9][0-9]*\)$|\1|p' "$tmp/jira.log" | head -n 1)
say "a Jira of the run's own on 127.0.0.1:$jiraport"

say "starting Chrome"
sandbox=
[ -n "${CI:-}" ] && sandbox=--no-sandbox
"$chrome" --headless=new $sandbox --disable-gpu --disable-dev-shm-usage --no-first-run --no-default-browser-check \
  --remote-debugging-port="$cdp" --user-data-dir="$tmp/chrome" about:blank >"$tmp/chrome.log" 2>&1 &
cpid=$!
i=0
while ! grep -q '^DevTools listening on ws://[^/]*/' "$tmp/chrome.log" 2>/dev/null; do
  i=$((i + 1))
  kill -0 "$cpid" 2>/dev/null || fail "Chrome exited: $(cat "$tmp/chrome.log")"
  [ "$i" -lt 60 ] || fail "Chrome did not answer: $(cat "$tmp/chrome.log")"
  sleep 0.5
done
# Chrome's own line names where it listens: when another Chrome holds the port it sits on [::1] instead of 127.0.0.1.
address=$(sed -n 's|^DevTools listening on ws://\([^/]*\)/.*|\1|p' "$tmp/chrome.log" | head -n 1)
cdplisten=
case $address in 127.0.0.1:*) cdplisten=${address#127.0.0.1:} ;; esac
case $cdplisten in ''|*[!0-9]*) cdplisten= ;; esac
if [ -z "$cdplisten" ] || { [ -n "${E2E_CDP_PORT:-}" ] && [ "$E2E_CDP_PORT" != 0 ] && [ "$cdplisten" != "$E2E_CDP_PORT" ]; }; then
  fail "Chrome is not listening on 127.0.0.1${E2E_CDP_PORT:+:$E2E_CDP_PORT} as this run started it (its line says '$address') — the CDP port is taken: unset E2E_CDP_PORT for a free one, or pin another"
fi
cdp=$cdplisten
say "Chrome's DevTools on 127.0.0.1:$cdp"
i=0
while ! curl -sf "http://127.0.0.1:$cdp/json/version" >/dev/null 2>&1; do
  i=$((i + 1))
  kill -0 "$cpid" 2>/dev/null || fail "Chrome exited: $(cat "$tmp/chrome.log")"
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
