// Package search finds what was said across every transcript on every machine: Claude Code's
// and Codex's. Each machine keeps an index of the candidate records of the transcripts a search lists
// (index.go) in its own state dir, catches it up at the start of each search and answers from it, with the
// unindexed remainder—and everything when the index cannot be used—scanned on demand in-process here and
// through the remuda deployed on a remote (`remuda search`), else a plain grep over Claude Code's files.
package search

import (
	"bufio"
	"bytes"
	"encoding/json"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/transcript"
	"github.com/dev1antdev/remuda/internal/version"
)

type Hit struct {
	Machine string    `json:"machine"`
	Agent   string    `json:"agent,omitempty"` // codex for a rollout's record; "" for Claude Code's
	Project string    `json:"project"`         // the project directory's name: EncodePath of the folder the agent was started in
	Dir     string    `json:"dir"`             // the folder at that moment (a cd moves it)
	Session string    `json:"session"`
	UUID    string    `json:"uuid"`
	Ts      time.Time `json:"ts"`
	Role    string    `json:"role"` // user | assistant
	Snippet string    `json:"snippet"`
}

type Result struct {
	Hits   []Hit             `json:"hits"`
	Errors map[string]string `json:"errors,omitempty"` // per machine that could not be searched
	More   bool              `json:"more"`             // cut at the limit
}

const (
	perMachine = 400
	limit      = 200
	lineCap    = 300000   // a record longer than this is a tool result, cut
	outputCap  = 20 << 20 // bytes per machine
	timeout    = 45*time.Second + indexBudget + 2*time.Second
)

// Search runs on the given machines at once; dir narrows to one project folder, since to records after a time.
// index is the local machine's search index (IndexPath of the state dir), "" to scan every time; a remote machine
// uses its own.
func Search(index string, hosts []shell.Host, q, dir string, since time.Time) Result {
	res := Result{Hits: []Hit{}, Errors: map[string]string{}}
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, host := range hosts {
		wg.Add(1)
		go func(host shell.Host) {
			defer wg.Done()
			hits, err := one(host, index, q, dir, since)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				res.Errors[host.ID()] = err.Error()
			}
			res.Hits = append(res.Hits, hits...)
		}(host)
	}
	wg.Wait()
	sort.Slice(res.Hits, func(i, j int) bool { return res.Hits[i].Ts.After(res.Hits[j].Ts) })
	if len(res.Hits) > limit {
		res.Hits = res.Hits[:limit]
		res.More = true
	}
	if len(res.Errors) == 0 {
		res.Errors = nil
	}
	return res
}

func one(host shell.Host, index, q, dir string, since time.Time) ([]Hit, error) {
	roots := transcript.RootsFor(host)
	var out string
	if host.Local() {
		var b strings.Builder
		if err := ScanRoots(index, roots, q, dir, since, perMachine, &b); err != nil {
			return nil, err
		}
		if err := ScanOpencode(host, q, dir, since, perMachine, &b); err != nil {
			return nil, err
		}
		out = b.String()
	} else {
		var err error
		if out, err = shell.Text(host, remoteScriptRoots(roots, host.Home(), q, dir, since), timeout); err != nil {
			return nil, err
		}
	}
	var hits []Hit
	seen := map[string]bool{} // a scanner that failed half-way is followed by grep: no doubles
	sc := bufio.NewScanner(strings.NewReader(out))
	sc.Buffer(make([]byte, 64*1024), 2*lineCap)
	for sc.Scan() {
		line := sc.Bytes()
		if hit, ok := opencodeHit(host.ID(), line); ok {
			if !seen["opencode"+hit.Session+hit.UUID] {
				seen["opencode"+hit.Session+hit.UUID] = true
				hits = append(hits, hit)
			}
			continue
		}
		// ./<project>/<session>.jsonl:<record>, or codex:<cwd>␟<thread id>␟<record>
		i := bytes.IndexByte(line, ':')
		if i <= 0 {
			continue
		}
		path, rec := string(line[:i]), line[i+1:]
		if path == "codex" {
			if hit, ok := codexHit(host.ID(), rec, q, dir, since); ok && !seen[hit.Session+hit.UUID] {
				seen[hit.Session+hit.UUID] = true
				hits = append(hits, hit)
			}
			continue
		}
		project := projectOf(path)
		if project == "" || strings.Contains(path, "/subagents/") || (dir != "" && project != transcript.EncodePath(dir)) {
			continue
		}
		m, ok := transcript.MatchLine(rec, q)
		if !ok || (!since.IsZero() && m.Ts.Before(since)) || seen[path+m.UUID] {
			continue
		}
		seen[path+m.UUID] = true
		hits = append(hits, Hit{
			Machine: host.ID(), Project: project, Dir: m.Cwd, Session: transcript.SessionID(path),
			UUID: m.UUID, Ts: m.Ts, Role: m.Role, Snippet: m.Snippet,
		})
	}
	// grep prints in directory order; the newest are the ones to keep
	sort.Slice(hits, func(i, j int) bool { return hits[i].Ts.After(hits[j].Ts) })
	if len(hits) > perMachine {
		hits = hits[:perMachine]
	}
	return hits, sc.Err()
}

// opencodeHit reads one line the opencode scan wrote: folder, session, message, role, time and snippet, US-separated.
func opencodeHit(machine string, line []byte) (Hit, bool) {
	prefix := []byte("opencode" + script.US)
	if !bytes.HasPrefix(line, prefix) {
		return Hit{}, false
	}
	fields := bytes.SplitN(line[len(prefix):], []byte(script.US), 6)
	if len(fields) != 6 {
		return Hit{}, false
	}
	ts, err := time.Parse(time.RFC3339, string(fields[4]))
	if err != nil {
		return Hit{}, false
	}
	return Hit{
		Machine: machine, Agent: "opencode", Project: transcript.EncodePath(string(fields[0])), Dir: string(fields[0]),
		Session: string(fields[1]), UUID: string(fields[2]), Role: string(fields[3]), Ts: ts, Snippet: string(fields[5]),
	}, true
}

// codexHit reads one line the Codex scan printed: the folder, the thread id and the record, US-separated.
func codexHit(machine string, rec []byte, q, dir string, since time.Time) (Hit, bool) {
	fields := bytes.SplitN(rec, []byte(script.US), 3)
	if len(fields) != 3 {
		return Hit{}, false
	}
	cwd, id := string(fields[0]), string(fields[1])
	if dir != "" && cwd != dir {
		return Hit{}, false
	}
	m, ok := transcript.MatchCodexLine(fields[2], q)
	if !ok || (!since.IsZero() && m.Ts.Before(since)) {
		return Hit{}, false
	}
	return Hit{Machine: machine, Agent: "codex", Project: transcript.EncodePath(cwd), Dir: cwd, Session: id, UUID: m.UUID, Ts: m.Ts, Role: m.Role, Snippet: m.Snippet}, true
}

// remoteScriptRoots runs the scan on a remote machine, with the session folders the machine's agents named for
// themselves: remuda's own scanner where `make deploy` put it (Claude Code's files and Codex's), else grep over
// Claude Code's alone.
// The grep takes the four spellings as they sit in the JSON (grep -i folds ASCII only); BSD grep is seconds per hundred MB.
func remoteScriptRoots(roots transcript.Roots, home, q, dir string, since time.Time) string {
	seen := map[string]bool{}
	var pats []string
	for _, v := range spellings(q) {
		if !seen[v] {
			seen[v] = true
			pats = append(pats, "-e "+script.Quote(v))
		}
	}
	bin, guard := script.Remuda(home, version.Build)
	args := "search -q " + script.Quote(q) + " -limit " + strconv.Itoa(perMachine)
	if dir != "" {
		args += " -dir " + script.Quote(dir)
	}
	if !since.IsZero() {
		args += " -since " + script.Quote(since.UTC().Format(time.RFC3339))
	}
	args += transcript.RootFlags(roots, home)
	return "if " + guard + " && " + bin + " " + args + "; then exit 0; fi; " +
		"cd " + script.Quote(home+"/.claude/projects") + " 2>/dev/null || exit 0; " +
		"grep -raF --include='*.jsonl' " + strings.Join(pats, " ") + " . 2>/dev/null | " +
		"cut -b1-" + strconv.Itoa(lineCap) + " | head -c " + strconv.Itoa(outputCap) + "; exit 0"
}

// jsonText is s as it appears inside a JSON string, without the quotes and without HTML escaping.
func jsonText(s string) string {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(s)
	out := strings.TrimSpace(b.String())
	return out[1 : len(out)-1]
}

// projectOf is the first directory of "./<project>/<session>.jsonl".
func projectOf(path string) string {
	rest := strings.TrimPrefix(path, "./")
	project, _, ok := strings.Cut(rest, "/")
	if !ok {
		return ""
	}
	return project
}

func capitalized(s string) string {
	r, n := utf8.DecodeRuneInString(s)
	if n == 0 {
		return s
	}
	return string(unicode.ToUpper(r)) + strings.ToLower(s[n:])
}
