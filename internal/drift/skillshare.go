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
` + checkoutFuncs() + script.SkillshareLocate + `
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
