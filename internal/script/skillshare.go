package script

// skillshareLocateAwk reads the settings of skillshare's config.yaml that decide which directory its git repository is:
// git_root and source at the top level, sources.skills one level inside sources. It prints "bad" when the file holds
// anything it cannot read for certain — a quoted key, an anchor, alias or merge key, a value that is not a plain or
// single-quoted scalar — and otherwise the three values, fields cut by US.
const skillshareLocateAwk = `function val(s,   v) {
  v = s
  sub(/^[^:]*:/, "", v)
  sub(/^[ \t]+/, "", v)
  sub(/[ \t]+$/, "", v)
  if (v == "") return ""
  if (substr(v, 1, 1) == "\"" || substr(v, 1, 1) == "|" || substr(v, 1, 1) == ">" || substr(v, 1, 1) == "{" || substr(v, 1, 1) == "[" || substr(v, 1, 1) == "&" || substr(v, 1, 1) == "*" || substr(v, 1, 1) == "!") { bad = 1; return "" }
  if (substr(v, 1, 1) == "'") {
    if (v !~ /^'[^']*'$/) { bad = 1; return "" }
    return substr(v, 2, length(v) - 2)
  }
  sub(/[ \t]+#.*$/, "", v)
  return v
}
BEGIN { top = -1; child = -1; inside = 0; bad = 0; gr = ""; src = ""; ssk = "" }
{
  match($0, /^[ \t]*/); n = RLENGTH
  body = substr($0, n + 1)
  if (body == "" || substr(body, 1, 1) == "#" || body == "---") next
  c = substr(body, 1, 1)
  if (c == "\"" || c == "'") bad = 1
  if (body ~ /(^|[ \t])[&*][A-Za-z0-9_]+/) bad = 1
  if (body ~ /^<</) bad = 1
  if (top < 0) { top = n; if (n != 0) bad = 1 }
  if (inside) {
    if (n <= top) { inside = 0 }
    else {
      if (child < 0) child = n
      if (n == child && body ~ /^skills[ \t]*:/) { ssk = val(body); inside = 0; next }
      next
    }
  }
  if (n == top && body ~ /^sources[ \t]*:/) {
    if (body ~ /^sources[ \t]*:[ \t]*$/) inside = 1
    else bad = 1
    next
  }
  if (n == top && body ~ /^git_root[ \t]*:/) { gr = val(body); next }
  if (n == top && body ~ /^source[ \t]*:/) { src = val(body); next }
}
END {
  if (bad) { print "bad"; exit }
  printf "%s\037%s\037%s\n", gr, src, ssk
}`

// SkillshareLocate is the shell function locate: it sets ss_conf to skillshare's config.yaml and ss_top to the source's git root
// only when that source is a repository of its own — not a folder inside another checkout — reading nothing else. It
// prints nothing and never fails: a config it cannot read for certain leaves ss_top empty.
var SkillshareLocate = `locate() {
  ss_conf=""; ss_top=""
  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ss_windows=1 ;; *) ss_windows=0 ;; esac
  if [ -n "${SKILLSHARE_CONFIG:-}" ]; then
    ss_conf="$SKILLSHARE_CONFIG"
    [ "$ss_windows" = 0 ] || ss_conf=$(cygpath -u "$ss_conf" 2>/dev/null) || { ss_conf=""; return 0; }
    return 0
  fi
  if [ "$ss_windows" = 1 ]; then
    if [ -n "${XDG_CONFIG_HOME:-}" ]; then ss_base=$(cygpath -u "$XDG_CONFIG_HOME" 2>/dev/null) || return 0
    else ss_base=$(cygpath -u "${APPDATA:-}" 2>/dev/null) || return 0; fi
    ss_base="$ss_base/skillshare"
  elif [ -n "${XDG_CONFIG_HOME:-}" ]; then
    ss_base="$XDG_CONFIG_HOME/skillshare"
  else
    ss_base="$HOME/.config/skillshare"
  fi
  ss_conf="$ss_base/config.yaml"
  [ -f "$ss_conf" ] || return 0
  ss_line=$(awk ` + Quote(skillshareLocateAwk) + ` "$ss_conf" 2>/dev/null) || return 0
  [ "$ss_line" != "bad" ] || return 0
  ss_gr=$(printf '%s' "$ss_line" | cut -d"$(printf '\037')" -f1)
  ss_src=$(printf '%s' "$ss_line" | cut -d"$(printf '\037')" -f2)
  ss_sk=$(printf '%s' "$ss_line" | cut -d"$(printf '\037')" -f3)
  if [ "$ss_gr" = "root" ]; then
    ss_root="$ss_base"
  elif [ -z "$ss_gr" ] || [ "$ss_gr" = "skills" ]; then
    ss_root="${ss_sk:-$ss_src}"
    [ -n "$ss_root" ] || ss_root="$ss_base/skills"
  else
    return 0
  fi
  case "$ss_root" in "~") ss_root="$HOME" ;; "~/"*) ss_root="$HOME/${ss_root#\~/}" ;; esac
  case "$ss_root" in [A-Za-z]:[\\/]*) ss_root=$(cygpath -u "$ss_root" 2>/dev/null) || return 0 ;; esac
  case "$ss_root" in /*) ;; *) return 0 ;; esac
  ss_t=$(git -C "$ss_root" rev-parse --show-toplevel 2>/dev/null) || return 0
  ss_r=$(cd "$ss_root" 2>/dev/null && pwd -P) || return 0
  ss_p=$(cd "$ss_t" 2>/dev/null && pwd -P) || return 0
  [ "$ss_r" = "$ss_p" ] || return 0
  ss_top="$ss_p"
  return 0
}`
