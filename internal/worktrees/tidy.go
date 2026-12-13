package worktrees

// A closed workspace's worktree taken down after it, and the worktrees closes left behind found again. Only a worktree
// herdr or remuda made — under the machine's ~/.herdr/worktrees — is ever touched, and only once nothing in it would be
// lost: its folder when git status is clean, its branch when git sees it merged or the caller knows its request was.

import (
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/herdrollback"
	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/text"
)

// LeftoverTimeout is how long the look over a machine's worktrees may take: du walks every folder.
var LeftoverTimeout = 90 * time.Second

// Root is where herdr and remuda make worktrees on a machine with this home: %USERPROFILE%\.herdr\worktrees on Windows.
func Root(home string) string {
	if style := rpath.For(home); style.Windows {
		return style.Join(home, ".herdr", "worktrees")
	}
	return strings.TrimRight(home, "/") + "/.herdr/worktrees"
}

// Made says whether a folder is a worktree herdr or remuda made: inside the root, a repository's folder and its own below it.
func Made(home, folder string) bool {
	if home == "" || folder == "" {
		return false
	}
	rest, ok := rpath.For(home).Rel(Root(home), folder)
	return ok && strings.Contains(rest, "/")
}

// Outcome is what became of a worktree after its workspace closed.
type Outcome struct {
	Path          string `json:"path"`
	Branch        string `json:"branch,omitempty"`
	Removed       bool   `json:"removed"`
	BranchDeleted bool   `json:"branch_deleted"`
	Kept          string `json:"kept,omitempty"`        // why the folder stays: uncommitted changes, git's refusal
	BranchKept    string `json:"branch_kept,omitempty"` // why the branch stays, the folder gone: git's line, not merged
}

// Hold is why a worktree must be left as it is: herdr's server still answers on its machine, or a check that cannot
// tell, so its agents there — not the ones this remuda sees — may hold it. "" when there is no endpoint to ask or
// herdr's own status says its server is stopped.
func Hold(host shell.Shell) string {
	moved, ok := host.(interface{ MovedHerdr() (string, string) })
	if !ok {
		return ""
	}
	bin, socket := moved.MovedHerdr()
	if running, err := herdrollback.Serving(host, bin, socket); running || err != nil {
		return "herdr's server may still run there, and its agents are not the ones remuda sees"
	}
	return ""
}

// Tidy takes a worktree down once nothing in it would be lost; what stays, and why, is in the outcome. A machine
// whose herdr server still runs keeps it: herdr's agents there are not the ones this remuda sees, and may hold it —
// asked here, at the removal, so a close, a leftover and a scene's tidy are all held alike.
func Tidy(host shell.Shell, folder string, landed []Landed, busy func(folder string) string) Outcome {
	out := Outcome{Path: folder}
	look, err := LookAt(host, folder)
	if err != nil {
		out.Kept = err.Error()
		return out
	}
	out.Branch = look.Branch
	if look.Dirty > 0 {
		out.Kept = "uncommitted changes (" + look.First + ")"
		return out
	}
	if why := look.keptWhy(); why != "" {
		out.Kept = why
		return out
	}
	// Asked here, at the removal itself: the look above can take half a minute, and an agent or herdr may have
	// started in it since the caller last looked.
	if busy != nil {
		if why := busy(look.Path); why != "" {
			out.Kept = why + ", so it stays"
			return out
		}
	}
	if why := Hold(host); why != "" {
		out.Kept = why
		return out
	}
	said, err := shell.Text(host, RemoveScript(Info{Path: look.Path, Branch: look.Branch, Repo: look.Repo}, landed), Timeout)
	var exit *shell.ExitError
	switch {
	case err == nil:
		out.Removed, out.BranchDeleted = true, look.Branch != ""
	case errors.As(err, &exit) && exit.Code == 5:
		out.Removed, out.BranchKept = true, text.LastLine(said, err.Error())
	default:
		out.Kept = text.LastLine(said, err.Error())
	}
	return out
}

// Leftover is a worktree under the root that no workspace has open.
type Leftover struct {
	Path   string `json:"path"`
	Repo   string `json:"repo"` // the repository's folder under the root
	Name   string `json:"name"`
	Branch string `json:"branch,omitempty"`
	Dirty  string `json:"dirty,omitempty"`  // the first uncommitted entry, "" when clean
	Broken string `json:"broken,omitempty"` // why it is no worktree git knows any more; such a folder is only named
	KB     int64  `json:"kb"`
}

// LeftoversScript prints a line per folder two levels under the root: the path, the branch (! when the folder holds no
// linked worktree's .git file, ? when git cannot read it), the first line of its status, its size in KB
func LeftoversScript(root string) string {
	return script.PATH + "\nroot=" + script.Quote(root) + "\n" +
		"[ -d \"$root\" ] || exit 0\n" +
		"for dir in \"$root\"/*/*/; do\n" +
		"  [ -d \"$dir\" ] && [ ! -L \"${dir%/}\" ] || continue\n" +
		"  dir=${dir%/}\n" +
		"  if [ ! -f \"$dir/.git\" ]; then branch='!'; dirty=''\n" +
		"  else branch=$(git -C \"$dir\" rev-parse --abbrev-ref HEAD 2>/dev/null) || branch='?'; dirty=$(" + script.ReadGit + " -C \"$dir\" status --porcelain --untracked-files=normal 2>/dev/null | head -1); fi\n" +
		"  kb=$(du -sk \"$dir\" 2>/dev/null | cut -f1)\n" +
		"  printf '%s\\037%s\\037%s\\037%s\\n' \"$dir\" \"$branch\" \"$dirty\" \"${kb:-0}\"\n" +
		"done\n"
}

// ParseLeftovers reads the script's lines, leaving out every folder an open workspace or pane sits in; each path in
// the machine's own spelling, whichever its Git Bash printed.
func ParseLeftovers(root, out string, open []string) []Leftover {
	style := rpath.For(root)
	list := []Leftover{}
	for _, line := range script.Lines(out) {
		fields := script.Fields(strings.TrimRight(line, "\r"))
		if len(fields) != 4 {
			continue
		}
		folder := style.Clean(fields[0])
		rest, ok := style.Rel(root, folder)
		if !ok || rest == "." || inUse(style, folder, open) {
			continue
		}
		repo, name, _ := strings.Cut(rest, "/")
		kb, _ := strconv.ParseInt(strings.TrimSpace(fields[3]), 10, 64)
		left := Leftover{Path: folder, Repo: repo, Name: name, Branch: fields[1], Dirty: strings.TrimSpace(fields[2]), KB: kb}
		switch left.Branch {
		case "!":
			left.Branch, left.Broken = "", "no linked worktree here any more"
		case "?":
			left.Branch, left.Broken = "", "git cannot read it"
		case "HEAD":
			left.Branch = ""
		}
		list = append(list, left)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Path < list[j].Path })
	return list
}

// inUse says whether an open folder is the worktree or lies inside it.
func inUse(style rpath.Style, folder string, open []string) bool {
	for _, dir := range open {
		if dir != "" && style.Within(folder, dir) {
			return true
		}
	}
	return false
}

// Leftovers lists the worktrees under the machine's root that none of the open folders is in.
func Leftovers(host shell.Host, open []string) ([]Leftover, error) {
	root := Root(host.Home())
	out, err := shell.Text(host, LeftoversScript(rpath.For(root).Slash(root)), LeftoverTimeout)
	if err != nil {
		return nil, errors.New(text.LastLine(out, err.Error()))
	}
	return ParseLeftovers(root, out, open), nil
}

// OpenFolders is every folder a workspace or pane of the snapshot has open: what Leftovers leaves out.
func OpenFolders(snap *coreapi.Snapshot) []string {
	open := snap.WorkspaceDirs()
	for i := range snap.Workspaces {
		if tree := snap.Workspaces[i].Worktree; tree != nil && tree.CheckoutPath != "" {
			open = append(open, tree.CheckoutPath)
		}
	}
	for i := range snap.Panes {
		open = append(open, snap.Panes[i].CWD, snap.Panes[i].ForegroundCWD)
	}
	return open
}
