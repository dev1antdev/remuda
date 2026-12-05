package drift

import (
	"encoding/json"
	"sort"
	"strconv"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

// SkillshareTimeout bounds the read of skillshare's config and source on one machine.
var SkillshareTimeout = 30 * time.Second

// Skillshare is what the skillshare read found on a machine; a nil field was not read.
type Skillshare struct {
	Projects *int      // project folders its global config writes into (project list --json)
	MCP      []string  // MCP servers it manages globally for the agents (mcp list -g --json); nil when not read
	Source   *Checkout // the source repository, when it is a repository of its own
	Head     string    // the commit the source stands at
}

// locateAwk reads the settings of skillshare's config.yaml that decide which directory its git repository is:
// git_root and source at the top level, sources.skills one level inside sources. It prints "bad" when the file holds
// anything it cannot read for certain — a quoted key, an anchor, alias or merge key, a value that is not a plain or
// single-quoted scalar — and otherwise the three values, fields cut by US.
const locateAwk = `function val(s,   v) {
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

// locate is the shell function locate: it sets ss_conf to skillshare's config.yaml and ss_top to the source's git root
// only when that source is a repository of its own — not a folder inside another checkout — reading nothing else. It
// prints nothing and never fails: a config it cannot read for certain leaves ss_top empty.
var locate = `locate() {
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
  ss_line=$(awk ` + script.Quote(locateAwk) + ` "$ss_conf" 2>/dev/null) || return 0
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

// SkillshareScript reads skillshare's state on a machine with the commands that write nothing of the person's:
// project list --json and mcp list -g --json, the update check off, from the home folder; and the source repository
// with remuda's own ReadGit. It reads no working-tree state: `status` and `diff` can run a tracked file's clean filter
// (Git LFS moves the new content into its object store — a write), so there is no uncommitted-changes cell.
// It runs nothing at all on a Windows machine where an old config folder waits to be
// moved (script.SkillsharePending), nor when skillshare is not on PATH.
func SkillshareScript() string {
	return script.PATH + `
LC_ALL=C; SKILLSHARE_AUTO_UPDATE_CHECK=false; export LC_ALL SKILLSHARE_AUTO_UPDATE_CHECK
` + script.ReadGitAll + `cd "$HOME" || exit 0
command -v skillshare >/dev/null 2>&1 || exit 0
if ` + script.SkillsharePending + `; then exit 0; fi
` + checkoutFuncs() + locate + `
locate
[ -f "$ss_conf" ] || exit 0
printf 'skillshare\037projects\037%s\n' "$(skillshare project list --json 2>/dev/null | tr -d '\r\n')"
printf 'skillshare\037mcp\037%s\n' "$(skillshare mcp list -g --json 2>/dev/null | tr -d '\r\n')"
if [ -n "$ss_top" ]; then
  printf 'skillshare\037source\037%s\n' "$ss_top"
  ( cd "$ss_top" && repo "$ss_top"
    printf 'skillshare\037head\037%s\n' "$(git rev-parse --short=12 HEAD 2>/dev/null)" )
fi
exit 0
`
}

// ReadSkillshare runs SkillshareScript on the machine and reads its answer.
func ReadSkillshare(host shell.Host) (*Skillshare, error) {
	out, err := shell.Text(host, SkillshareScript(), SkillshareTimeout)
	if err != nil {
		return nil, err
	}
	return ParseSkillshare(out), nil
}

// ParseSkillshare reads the script's answer. A part that does not parse is left unread; nil when nothing was read.
func ParseSkillshare(out string) *Skillshare {
	s := &Skillshare{}
	var source string
	for _, line := range script.Lines(out) {
		f := script.Fields(line)
		if len(f) < 3 || f[0] != "skillshare" {
			continue
		}
		switch f[1] {
		case "projects":
			var doc struct {
				Projects []struct{} `json:"projects"`
			}
			if json.Unmarshal([]byte(f[2]), &doc) == nil {
				n := len(doc.Projects)
				s.Projects = &n
			}
		case "mcp":
			var doc struct {
				Changes []struct {
					Name   string `json:"name"`
					Root   string `json:"root"`
					Switch bool   `json:"switch"`
					Action string `json:"action"`
				} `json:"changes"`
			}
			if json.Unmarshal([]byte(f[2]), &doc) == nil {
				seen := map[string]bool{}
				names := []string{}
				for _, c := range doc.Changes {
					if c.Name == "" || c.Root != "" || c.Switch || c.Action == "remove" || seen[c.Name] {
						continue
					}
					seen[c.Name] = true
					names = append(names, c.Name)
				}
				sort.Strings(names)
				s.MCP = names
			}
		case "source":
			source = f[2]
		case "head":
			s.Head = f[2]
		}
	}
	if source != "" {
		for _, line := range script.Lines(out) {
			f := script.Fields(line)
			if len(f) != 9 || f[0] != "repo" || f[1] != source {
				continue
			}
			behind, _ := strconv.Atoi(f[6])
			ahead, _ := strconv.Atoi(f[7])
			fetched, _ := strconv.ParseInt(f[8], 10, 64)
			s.Source = &Checkout{Root: f[1], Origin: f[2], First: f[3], Branch: f[4], Upstream: f[5], Behind: behind, Ahead: ahead, Fetched: fetched, Files: map[string]File{}}
			break
		}
	}
	if s.Projects == nil && s.MCP == nil && s.Source == nil && s.Head == "" {
		return nil
	}
	return s
}
