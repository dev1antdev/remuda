// Package gitstage is the Changes lens's git writes, each at the person's press: stage, unstage and discard a file,
// commit what is staged and amend the last commit. A write is refused while an agent works, asks or ends a turn in the
// checkout, never runs two at once in one checkout, skips a conflicted file in a bulk action, and answers git's own
// words when git refuses. Nothing is forced and nothing is cleaned past the one file the person picked.
package gitstage

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/script"

	checkoutlock "github.com/dev1antdev/remuda/internal/checkout"
	"github.com/dev1antdev/remuda/internal/shell"
)

// chunk is how many paths one git command takes, and maxArgs how long their quoted list may grow: a Windows command
// line caps at 32 KB whatever the count.
const (
	chunk   = 200
	maxArgs = 20000
)

// writeGit is how a write calls git: names read literally, so a file called "[a].txt" or "*.go" is that file.
const writeGit = `git --literal-pathspecs -c core.quotepath=off`

// Service runs the writes. Busy names who holds the checkout — the folder the lens shows, and its top folder as git
// names it in the machine's own spelling — nobody for the zero value: a write would land under it.
type Service struct {
	Busy func(machineID string, at checkoutlock.Place) checkoutlock.Holder
	// Advisory says the same for a look at the lens, cheaply: a reader says who is at work, never asks another
	// runtime, and nil reads Busy.
	Advisory func(machineID string, at checkoutlock.Place) checkoutlock.Holder
	// Check is the secret check a commit runs on the folder just before it is made, "" when clear and the words to stop
	// on when not: the page's own scan may be a minute old, and must not be the only thing standing in the way
	Check func(host shell.Host, dir string) (string, error)
}

// holderWords is a write's refusal for the agent that holds the checkout, or for a machine that has not said what its
// agents do yet.
func holderWords(h checkoutlock.Holder) string {
	switch h.Doing {
	case checkoutlock.Working, checkoutlock.Asking:
		return h.Name + " is working in this checkout: wait until it rests, or ask it to stop"
	case checkoutlock.Ending:
		return "an agent is working in this checkout: wait until it rests, or ask it to stop"
	case checkoutlock.NotSaid:
		return checkoutlock.NotSaidWords
	}
	return ""
}

// Refusal is a write remuda will not run, and why; Paths names the files it is about.
type Refusal struct {
	Why   string   `json:"error"`
	Paths []string `json:"paths,omitempty"`
}

func (r *Refusal) Error() string { return r.Why }

// GitError is git's own refusal: its words, which the page shows as they are.
type GitError struct{ Output string }

func (e *GitError) Error() string { return e.Output }

// IsRefusal reports whether err is remuda's own refusal rather than git's or the machine's.
func IsRefusal(err error) bool {
	var refusal *Refusal
	return errors.As(err, &refusal)
}

// checkout is what a write learns of the folder before it runs: its repository's top folder, whether there is a commit
// yet, and the files in conflict, relative to the folder.
type checkout struct {
	top       string
	hasHead   bool
	conflicts map[string]bool
}

// probeScript prints the checkout's top folder, whether HEAD names a commit, and the unmerged files relative to the
// folder, NUL-separated.
const probeScript = `top=$(git rev-parse --show-toplevel 2>/dev/null) || { echo none; exit 0; }; printf '%s\n' "$top"; ` +
	`if git rev-parse -q --verify HEAD >/dev/null 2>&1; then echo head; else echo nohead; fi; ` +
	script.ReadGit + ` -c core.quotepath=off ls-files -u -z -- . 2>/dev/null | tr '\0' '\n' | cut -f2- | ` +
	`while IFS= read -r p; do printf '%s\0' "$p"; done`

// prepare reads the checkout and refuses while an agent is busy there, holding the checkout's lock on success: the
// caller releases it.
func (s *Service) prepare(host shell.Host, dir string) (checkout, func(), error) {
	if !rpath.For(host.Home()).IsAbs(dir) {
		return checkout{}, nil, &Refusal{Why: "an absolute folder is required"}
	}
	output, err := shell.Text(host, script.InDir(dir)+probeScript, 30*time.Second)
	if err != nil {
		return checkout{}, nil, err
	}
	top, rest, _ := strings.Cut(output, "\n")
	if top == "none" || top == "" {
		return checkout{}, nil, &Refusal{Why: "the folder is not a git checkout"}
	}
	head, conflicted, _ := strings.Cut(rest, "\n")
	found := checkout{top: rpath.For(host.Home()).Clean(top), hasHead: head == "head", conflicts: map[string]bool{}}
	for _, path := range strings.Split(conflicted, "\x00") { // ls-files names them from the folder, as the lens does
		if path != "" {
			found.conflicts[path] = true
		}
	}
	if s.Busy != nil {
		if holder := s.Busy(host.ID(), checkoutlock.Place{Top: found.top, Folder: dir}); holder.Held() {
			return checkout{}, nil, &Refusal{Why: holderWords(holder)}
		}
	}
	// the lock every service that writes into a checkout shares: a commit must not land between a merge's check and its run
	release, ok := checkoutlock.TryLock(host.ID(), found.top)
	if !ok {
		return checkout{}, nil, &Refusal{Why: "another change to this checkout is still running"}
	}
	return found, release, nil
}

// checkPaths refuses what must not reach git as a file of the folder: nothing, an absolute path, one climbing out, an
// option.
func checkPaths(paths []string) error {
	if len(paths) == 0 {
		return &Refusal{Why: "no file was named"}
	}
	for _, path := range paths {
		if path == "" || strings.HasPrefix(path, "/") || strings.HasPrefix(path, "-") || strings.Contains(path, "\x00") || strings.Contains(path, "\n") {
			return &Refusal{Why: "a path relative to the folder is required", Paths: []string{path}}
		}
		for _, part := range strings.Split(strings.ReplaceAll(path, `\`, "/"), "/") {
			if part == ".." {
				return &Refusal{Why: "a path inside the folder is required", Paths: []string{path}}
			}
		}
	}
	return nil
}

// quoted is the paths as one shell list.
func quoted(paths []string) string {
	words := make([]string, len(paths))
	for i, path := range paths {
		words[i] = script.Quote(path)
	}
	return strings.Join(words, " ")
}

// inChunks is one command per chunk of paths, each stopping the script at its first failure. A chunk ends at chunk
// paths or at maxArgs of them, whichever comes first.
func inChunks(command string, paths []string) string {
	var out strings.Builder
	for start := 0; start < len(paths); {
		end, size := start, 0
		for end < len(paths) && end-start < chunk {
			if end > start && size+len(paths[end])+3 > maxArgs {
				break
			}
			size += len(paths[end]) + 3
			end++
		}
		fmt.Fprintf(&out, "%s -- %s || exit 1; ", command, quoted(paths[start:end]))
		start = end
	}
	return out.String()
}

// run runs a write script with git's words on its output and answers them as a GitError when it fails.
func run(host shell.Host, dir, body string, timeout time.Duration) (string, error) {
	output, err := shell.Text(host, script.InDir(dir)+"exec 2>&1; "+body, timeout)
	if err == nil {
		return output, nil
	}
	var exit *shell.ExitError
	if errors.As(err, &exit) {
		words := strings.TrimSpace(output)
		if words == "" {
			words = exit.Error()
		}
		return output, &GitError{Output: words}
	}
	return output, err
}
