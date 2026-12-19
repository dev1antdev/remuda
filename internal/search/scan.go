package search

import (
	"bufio"
	"bytes"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/transcript"
)

// the two ways a transcript is opened: openTranscript wherever bytes are read (the sieve, the catch-up and the
// index's validation), openOnly for the index's trusted-file check that closes the file without reading a byte.
// Package variables so tests can count opens.
var (
	openTranscript = transcript.OpenSession
	openOnly       = transcript.OpenSession
)

// afterMaintenance lets a test change a file between maintenance and the query. Tests only.
var afterMaintenance = func() {}

// scanFile is one session file to sieve: Claude Code's printed as grep prints them, Codex's with the folder and
// thread id its name does not carry.
type scanFile struct {
	path   string
	mod    time.Time
	format transcript.Format
	rel    string // Claude: "./<project>/<session>.jsonl"
	cwd    string // Codex: the folder the rollout was recorded in
	id     string // Codex: the thread id
	size   int64  // the size when listed
	from   int64  // validated start of the live part by the index; 0 = whole file
	now    int64  // fresh size from refresh; -1 when the stat failed
	nowMod time.Time
	skip   bool // the trusted check's open failed: the file contributes nothing, as a failed open today
}

// ScanRoots writes the records under the session folders one machine knows, including those its agents named for
// themselves, that match q, newest file first and up to limit: Claude Code's as grep -r prints them
// ("./<rel path>:<raw line>"), Codex's as "codex:<cwd>␟<thread id>␟<raw line>". index is the machine's search index
// (IndexPath of its state dir), "" to scan every time. A failing index never fails or changes the search.
func ScanRoots(index string, roots transcript.Roots, q, dir string, since time.Time, limit int, w io.Writer) error {
	return scanRoots(index, roots, q, dir, since, limit, w, indexBudget)
}

func scanRoots(index string, roots transcript.Roots, q, dir string, since time.Time, limit int, w io.Writer, maintenance time.Duration) error {
	var files []scanFile
	for _, projects := range roots[transcript.Claude] {
		found, err := claudeFiles(projects, dir, since)
		if err != nil {
			return err
		}
		files = append(files, found...)
	}
	for _, folder := range roots[transcript.Codex] {
		files = append(files, codexFiles(folder, dir, since)...)
	}
	from := map[string]int64{}
	var indexed []scanHit
	if index != "" {
		idx, err := openIndex(index)
		if err == nil {
			deadline := time.Now().Add(maintenance)
			if maintenance > 0 {
				idx.catchUp(files, deadline)
				idx.purge(files, deadline)
			}
			afterMaintenance()
			refresh(files)
			indexed, from, err = idx.query(files, q, since, limit)
			idx.close()
		}
		if err != nil {
			log.Printf("search: the index %s is not used: %v", index, err)
			indexed, from = nil, map[string]int64{}
			for i := range files {
				files[i].skip = false
			}
		}
	}
	if len(from) > 0 {
		for i := range files {
			files[i].from = from[files[i].path]
		}
	}
	tail := sieve(files, q, since, limit)
	return writeHits(append(indexed, tail...), limit, w)
}

// Scan is ScanHome over Claude Code's project files alone.
func Scan(projects, q, dir string, since time.Time, limit int, w io.Writer) error {
	files, err := claudeFiles(projects, dir, since)
	if err != nil {
		return err
	}
	return writeHits(sieve(files, q, since, limit), limit, w)
}

func claudeFiles(projects, dir string, since time.Time) ([]scanFile, error) {
	projects = filepath.Clean(projects)
	if real, err := filepath.EvalSymlinks(projects); err == nil {
		projects = real // WalkDir does not follow a symlinked root
	}
	var files []scanFile
	project := ""
	if dir != "" {
		project = transcript.EncodePath(dir)
	}
	err := filepath.WalkDir(projects, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.IsDir() {
			if d.Name() == "subagents" || (project != "" && filepath.Dir(p) == projects && d.Name() != project) {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(d.Name(), ".jsonl") || !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil || (!since.IsZero() && info.ModTime().Before(since)) {
			return nil
		}
		rel, _ := filepath.Rel(projects, p)
		files = append(files, scanFile{path: p, mod: info.ModTime(), format: transcript.Claude, rel: "./" + filepath.ToSlash(rel), size: info.Size()})
		return nil
	})
	return files, err
}

func codexFiles(sessions, dir string, since time.Time) []scanFile {
	var files []scanFile
	for _, s := range transcript.CodexFiles(sessions) {
		if !since.IsZero() && s.ModTime.Before(since) {
			continue
		}
		cwd := transcript.CodexCwd(s.Path)
		if dir != "" && cwd != dir {
			continue
		}
		files = append(files, scanFile{path: s.Path, mod: s.ModTime, format: transcript.Codex, cwd: cwd, id: s.ID, size: s.Size})
	}
	return files
}

// where is the prefix a hit's line is printed with.
func whereOf(f scanFile) string {
	if f.format == transcript.Codex {
		return "codex:" + f.cwd + script.US + f.id + script.US
	}
	return f.rel + ":"
}

// newer is the one total order of hits: time descending, then the emitted line ascending. A time zero is older
// than any time.
func newer(a, b scanHit) bool {
	if !a.ts.Equal(b.ts) {
		return a.ts.After(b.ts)
	}
	return a.line < b.line
}

// sieve reads each file's bytes from its validated offset (f.from) to the end and keeps the newest limit hits
// whose lines match q. Without an index every from is 0 and each file is read whole.
func sieve(files []scanFile, q string, since time.Time, limit int) []scanHit {
	sort.Slice(files, func(i, j int) bool { return files[i].mod.After(files[j].mod) })
	var pats [][]byte
	seen := map[string]bool{}
	for _, v := range spellings(q) {
		if !seen[v] {
			seen[v] = true
			pats = append(pats, []byte(v))
		}
	}
	// the newest hits are what the page shows, and a transcript's lines come oldest first: a bounded set keeps the
	// newest as it goes instead of stopping at the first limit lines of the oldest session
	kept := make([]scanHit, 0, max(limit, 1))
	for _, f := range files {
		if f.skip {
			continue
		}
		if f.from > 0 {
			info, err := os.Stat(f.path)
			if err != nil || info.Size() <= f.from {
				continue
			}
		}
		fh, err := openTranscript(f.path)
		if err != nil {
			continue
		}
		if f.from > 0 {
			if _, err := fh.Seek(f.from, io.SeekStart); err != nil {
				fh.Close()
				continue
			}
		}
		where := whereOf(f)
		_ = transcript.Lines(fh, lineCap, func(line []byte) { // lines past lineCap are dropped: the parser on the other end reads up to it
			if !anyOf(line, pats) {
				return
			}
			m, ok := matchLine(f.format, line, q)
			if !ok || (!since.IsZero() && m.Ts.Before(since)) {
				return
			}
			kept = append(kept, scanHit{ts: m.Ts, line: where + string(line)})
			if len(kept) > 2*limit {
				sort.Slice(kept, func(i, j int) bool { return newer(kept[i], kept[j]) })
				kept = kept[:limit]
			}
		})
		fh.Close()
	}
	sort.Slice(kept, func(i, j int) bool { return newer(kept[i], kept[j]) })
	if len(kept) > limit {
		kept = kept[:limit]
	}
	return kept
}

// writeHits prints the newest limit hits of the set, one per line.
func writeHits(hits []scanHit, limit int, w io.Writer) error {
	sort.Slice(hits, func(i, j int) bool { return newer(hits[i], hits[j]) })
	if len(hits) > limit {
		hits = hits[:limit]
	}
	out := bufio.NewWriter(w)
	for _, h := range hits {
		out.WriteString(h.line)
		out.WriteByte('\n')
	}
	return out.Flush()
}

// scanHit is one hit as the scan hands it on: when it was said, and the line it prints.
type scanHit struct {
	ts   time.Time
	line string
}

func matchLine(format transcript.Format, line []byte, q string) (transcript.Match, bool) {
	if format == transcript.Codex {
		return transcript.MatchCodexLine(line, q)
	}
	return transcript.MatchLine(line, q)
}

func anyOf(line []byte, pats [][]byte) bool {
	for _, p := range pats {
		if bytes.Contains(line, p) {
			return true
		}
	}
	return false
}

// spellings are the forms a case-folded match can take in the raw JSON: as typed, lower, UPPER and Capitalized.
// grep -i folds ASCII only and a byte sieve folds nothing, so the forms are spelled out.
func spellings(q string) []string {
	out := make([]string, 0, 4)
	for _, v := range []string{q, strings.ToLower(q), strings.ToUpper(q), capitalized(q)} {
		out = append(out, jsonText(v))
	}
	return out
}
