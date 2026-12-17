package search

import (
	"database/sql"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/transcript"
)

func writeAt(t *testing.T, path, body string, mod time.Time) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mod, mod); err != nil {
		t.Fatal(err)
	}
}

func claudeRec(typ, uuid, cwd, ts, text string) string {
	return `{"type":"` + typ + `","uuid":"` + uuid + `","cwd":"` + cwd + `","timestamp":"` + ts + `","message":{"role":"` + typ + `","content":"` + text + `"}}` + "\n"
}

func scanWith(t *testing.T, index string, roots transcript.Roots, q, dir string, since time.Time, limit int) string {
	t.Helper()
	var b strings.Builder
	if err := ScanRoots(index, roots, q, dir, since, limit, &b); err != nil {
		t.Fatalf("ScanRoots: %v", err)
	}
	return b.String()
}

func scanMaintenance(t *testing.T, index string, roots transcript.Roots, q, dir string, since time.Time, limit int, maintenance time.Duration) string {
	t.Helper()
	var b strings.Builder
	if err := scanRoots(index, roots, q, dir, since, limit, &b, maintenance); err != nil {
		t.Fatalf("scanRoots: %v", err)
	}
	return b.String()
}

// againstModes runs one search with no index, with a fresh index (cold), and twice with it (warm), failing
// unless all four outputs are equal, and returns it.
func againstModes(t *testing.T, roots transcript.Roots, q, dir string, since time.Time, limit int) string {
	t.Helper()
	base := scanWith(t, "", roots, q, dir, since, limit)
	index := IndexPath(t.TempDir())
	cold := scanWith(t, index, roots, q, dir, since, limit)
	warm := scanWith(t, index, roots, q, dir, since, limit)
	again := scanWith(t, index, roots, q, dir, since, limit)
	if cold != base || warm != base || again != base {
		t.Fatalf("indexed output differs from the plain scan for %q\ndir %q since %v limit %d\nplain:\n%s\ncold:\n%s\nwarm:\n%s\nagain:\n%s", q, dir, since, limit, base, cold, warm, again)
	}
	return base
}

func openTestDB(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", indexURI(path))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func resolvedPath(t *testing.T, path string) string {
	t.Helper()
	if r, err := filepath.EvalSymlinks(path); err == nil {
		return r
	}
	return path
}

type testFileRow struct {
	offset, skip, size, mtime int64
	head, anchor, skipAnchor  []byte
}

// pathIs says whether an indexed path names the file at target, either as given or as symlinks resolve it (Claude
// Code's listing resolves its root, Codex's does not).
func pathIs(p string, t *testing.T, target string) bool {
	return p == target || p == resolvedPath(t, target)
}

func testFileRowOf(t *testing.T, db *sql.DB, path string) (testFileRow, bool) {
	t.Helper()
	var r testFileRow
	var lastErr error
	for _, p := range []string{path, resolvedPath(t, path)} {
		lastErr = db.QueryRow(`SELECT offset, skip, size, mtime, head, anchor, skip_anchor FROM files WHERE path = ?`, p).
			Scan(&r.offset, &r.skip, &r.size, &r.mtime, &r.head, &r.anchor, &r.skipAnchor)
		if lastErr == nil {
			return r, true
		}
		if lastErr != sql.ErrNoRows {
			break
		}
	}
	if lastErr == sql.ErrNoRows {
		return r, false
	}
	t.Fatalf("file row: %v", lastErr)
	return r, false
}

func testFilePaths(t *testing.T, db *sql.DB) []string {
	t.Helper()
	rows, err := db.Query(`SELECT path FROM files ORDER BY path`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			t.Fatal(err)
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func testLineCount(t *testing.T, db *sql.DB) int {
	t.Helper()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM lines`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func testLinesText(t *testing.T, db *sql.DB) string {
	t.Helper()
	rows, err := db.Query(`SELECT CAST(line AS TEXT) FROM lines`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatal(err)
		}
		out = append(out, line)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return strings.Join(out, "\n")
}

func testDuplicateRows(t *testing.T, db *sql.DB) int {
	t.Helper()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM (SELECT file, at FROM lines GROUP BY file, at HAVING COUNT(*) > 1)`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestIndexedScanMatchesThePlainScan(t *testing.T) {
	home := t.TempDir()
	old := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	fresh := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	projects := filepath.Join(home, ".claude", "projects")
	at := func(rel string) string { return filepath.Join(projects, filepath.FromSlash(rel)) }
	writeAt(t, at("-p-a/old.jsonl"), claudeRec("user", "o1", "/p/a", "2026-09-01T00:00:00Z", "Needle in September"), old)
	writeAt(t, at("-p-b/b.jsonl"), claudeRec("user", "b1", "/p/b/sub", "2026-10-06T00:00:00Z", "NEEDLE elsewhere, after a cd"), fresh.Add(-time.Hour))
	writeAt(t, at("-p-b/b/subagents/agent-1.jsonl"), claudeRec("user", "s1", "/p/b", "2026-10-06T00:00:00Z", "needle in a subagent"), fresh)
	writeAt(t, at("-p-c/c.jsonl"), claudeRec("user", "c1", "/p/c", "2026-10-07T01:00:00Z", "needle in a record far too long "+strings.Repeat("x", lineCap)), fresh)
	newBody := claudeRec("user", "n1", "/p/a", "2026-10-07T00:00:00Z", "needle in October") +
		claudeRec("user", "n2", "/p/a", "2026-10-07T00:01:00Z", "no match") +
		`{"type":"user","uuid":"n3","cwd":"/p/a","message":{"role":"user","content":[{"type":"tool_result","content":"needle"}]}}` + "\n"
	writeAt(t, at("-p-a/new.jsonl"), newBody, fresh)
	rollout := rolloutHead +
		codexMessage("msg_env", "user", "<environment_context>needle in the envelope</environment_context>", "2026-10-08T09:00:01.000Z") +
		codexMessage("msg_u1", "user", "A Needle for Codex", "2026-10-08T09:00:02.000Z") +
		codexMessage("msg_a1", "assistant", "No needle here, said the agent.", "2026-10-08T09:00:05.000Z")
	writeAt(t, filepath.Join(home, ".codex", "sessions", "2026", "10", "08", "rollout-2026-10-08T09-00-00-01a1-0000-7000-8000-c0dec0dec0de.jsonl"), rollout, fresh)
	roots := transcript.RootsOf(home)

	out := againstModes(t, roots, "needle", "", time.Time{}, 10)
	lines := strings.Split(strings.TrimSpace(out), "\n")
	if len(lines) != 5 {
		t.Fatalf("want 5 hits, got %d:\n%s", len(lines), out)
	}
	if !strings.HasPrefix(lines[0], "codex:/p/a") || !strings.Contains(lines[0], "msg_a1") {
		t.Fatalf("first hit: %q", lines[0])
	}
	if !strings.HasPrefix(lines[1], "codex:/p/a") || !strings.Contains(lines[1], "msg_u1") {
		t.Fatalf("second hit: %q", lines[1])
	}
	if !strings.HasPrefix(lines[2], "./-p-a/new.jsonl:") || !strings.Contains(lines[2], `"n1"`) {
		t.Fatalf("third hit: %q", lines[2])
	}
	if !strings.HasPrefix(lines[3], "./-p-b/b.jsonl:") || !strings.Contains(lines[3], `"b1"`) {
		t.Fatalf("fourth hit: %q", lines[3])
	}
	if !strings.HasPrefix(lines[4], "./-p-a/old.jsonl:") || !strings.Contains(lines[4], `"o1"`) {
		t.Fatalf("fifth hit: %q", lines[4])
	}

	got := againstModes(t, roots, "needle", "/p/b", time.Time{}, 10)
	if n := strings.Count(got, "\n"); n != 1 || !strings.Contains(got, `"b1"`) {
		t.Fatalf("dir filter: %q", got)
	}
	got = againstModes(t, roots, "needle", "", time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC), 10)
	if n := strings.Count(got, "\n"); n != 4 {
		t.Fatalf("since filter: %d lines\n%s", n, got)
	}
	got = againstModes(t, roots, "needle", "", time.Time{}, 1)
	if n := strings.Count(got, "\n"); n != 1 || !strings.HasPrefix(got, "codex:/p/a") || !strings.Contains(got, "msg_a1") {
		t.Fatalf("limit: %q", got)
	}

	// The four spellings of a Cyrillic query.
	ru := claudeRec("user", "lower", "/p/ru", "2026-10-07T10:00:00Z", "давай подключим задачи") +
		claudeRec("user", "upper", "/p/ru", "2026-10-07T10:00:01Z", "ДАВАЙ ПОДКЛЮЧИМ") +
		claudeRec("user", "capital", "/p/ru", "2026-10-07T10:00:02Z", "Давай подключим") +
		`{"type":"user","uuid":"tool","cwd":"/p/ru","timestamp":"2026-10-07T10:00:03Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"давай"}]}}` + "\n"
	writeAt(t, at("-p-ru/s.jsonl"), ru, fresh)
	for _, q := range []string{"давай", "ДАВАЙ", "Давай", "дАвАй"} {
		got := againstModes(t, roots, q, "", time.Time{}, 10)
		for _, uuid := range []string{"lower", "upper", "capital"} {
			if !strings.Contains(got, `"uuid":"`+uuid+`"`) {
				t.Errorf("%q missed %s:\n%s", q, uuid, got)
			}
		}
		if strings.Contains(got, `"uuid":"tool"`) {
			t.Errorf("%q matched tool output:\n%s", q, got)
		}
	}
}

func TestIndexedScanHonoursMtimeAndRecordTimeAsThePlainScan(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	since := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	// a: old file, record after since; b: fresh file, record before since; c: both after.
	writeAt(t, filepath.Join(projects, "-p-a", "a.jsonl"), claudeRec("user", "a1", "/p/a", "2026-10-05T00:00:00Z", "needle after since in an old file"), since.Add(-time.Hour))
	writeAt(t, filepath.Join(projects, "-p-a", "b.jsonl"), claudeRec("user", "b1", "/p/a", "2026-09-15T00:00:00Z", "needle before since in a fresh file"), since.Add(time.Hour))
	writeAt(t, filepath.Join(projects, "-p-a", "c.jsonl"), claudeRec("user", "c1", "/p/a", "2026-10-05T00:00:00Z", "needle in both"), since.Add(time.Hour))
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	// A first, unfiltered search indexes all three, so the filtered warm search sees rows for a and b too.
	_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	base := scanWith(t, "", roots, "needle", "", since, 10)
	cold := scanWith(t, IndexPath(t.TempDir()), roots, "needle", "", since, 10)
	warm := scanWith(t, index, roots, "needle", "", since, 10)
	if base != cold || base != warm {
		t.Fatalf("filtered search:\nplain:\n%s\ncold:\n%s\nwarm:\n%s", base, cold, warm)
	}
	if strings.Count(base, "\n") != 1 || !strings.Contains(base, `"c1"`) {
		t.Fatalf("want only c1, got %q", base)
	}
}

func TestTiesAtTheLimitAreTheSameInEveryMode(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	ts := "2026-10-07T12:00:00Z"
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	f1 := filepath.Join(projects, "-p-a", "f1.jsonl")
	f2 := filepath.Join(projects, "-p-a", "f2.jsonl")
	f3 := filepath.Join(projects, "-p-a", "f3.jsonl")
	writeAt(t, f1, claudeRec("user", "u1", "/p/a", ts, "needle one"), mod)
	writeAt(t, f2, claudeRec("user", "u2", "/p/a", ts, "needle two"), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	_ = scanWith(t, index, roots, "needle", "", time.Time{}, 50) // f1 and f2 indexed
	writeAt(t, f3, claudeRec("user", "u3", "/p/a", ts, "needle three"), mod)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 2)
	// With maintenance off, f3 is only in the live tail while f1 and f2 come from the index.
	got := scanMaintenance(t, index, roots, "needle", "", time.Time{}, 2, 0)
	all := strings.Split(strings.TrimSpace(scanWith(t, "", roots, "needle", "", time.Time{}, 50)), "\n")
	sort.Strings(all)
	want := strings.Join(all[:2], "\n") + "\n"
	if base != want || got != want {
		t.Fatalf("tie at the limit:\nwant:\n%s\nplain:\n%s\nmixed:\n%s", want, base, got)
	}
}

func TestWarmSearchReadsNoTranscript(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	f1 := filepath.Join(projects, "-p-a", "a.jsonl")
	f2 := filepath.Join(projects, "-p-a", "b.jsonl")
	writeAt(t, f1, claudeRec("user", "a1", "/p/a", "2026-10-07T00:00:00Z", "needle in a"), mod)
	writeAt(t, f2, claudeRec("assistant", "b1", "/p/a", "2026-10-07T00:01:00Z", "needle in b"), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	first := scanWith(t, index, roots, "needle", "", time.Time{}, 10)

	origContent, origOnly := openTranscript, openOnly
	defer func() { openTranscript, openOnly = origContent, origOnly }()
	var mu sync.Mutex
	contentOpens := map[string]int{}
	onlyOpens := map[string]int{}
	openTranscript = func(path string) (*os.File, error) {
		mu.Lock()
		contentOpens[path]++
		mu.Unlock()
		return origContent(path)
	}
	openOnly = func(path string) (*os.File, error) {
		mu.Lock()
		onlyOpens[path]++
		mu.Unlock()
		return origOnly(path)
	}
	second := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	if second != first {
		t.Fatalf("warm output:\n%s\nfirst:\n%s", second, first)
	}
	if len(contentOpens) != 0 {
		t.Fatalf("warm search read transcript content: %v", contentOpens)
	}
	if len(onlyOpens) != 2 || onlyOpens[resolvedPath(t, f1)] != 1 || onlyOpens[resolvedPath(t, f2)] != 1 {
		t.Fatalf("want one open-only check per listed file, got %v", onlyOpens)
	}
}

func TestFilteredSearchListsOnlyWhatThePlainSearchLists(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	sessions := filepath.Join(home, ".codex", "sessions")
	since := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	a := filepath.Join(projects, "-p-a", "a.jsonl")
	b := filepath.Join(projects, "-p-b", "b.jsonl")
	writeAt(t, a, claudeRec("user", "a1", "/p/a", "2026-10-07T00:00:00Z", "needle in a"), since.Add(time.Hour))
	writeAt(t, b, claudeRec("user", "b1", "/p/b", "2026-10-07T00:00:00Z", "needle in b"), since.Add(time.Hour))
	oldRollout := filepath.Join(sessions, "2026", "09", "01", "rollout-2026-09-01T09-00-00-01a1-0000-7000-8000-c0dec0dec0de.jsonl")
	recentRollout := filepath.Join(sessions, "2026", "10", "08", "rollout-2026-10-08T09-00-00-01a1-0000-7000-8000-c0dec0dec0de.jsonl")
	writeAt(t, oldRollout, rolloutHead+codexMessage("msg_old", "user", "needle old rollout", "2026-09-01T09:00:02.000Z"), since.Add(-48*time.Hour))
	writeAt(t, recentRollout, rolloutHead+codexMessage("msg_new", "user", "needle new rollout", "2026-10-08T09:00:02.000Z"), since.Add(time.Hour))
	roots := transcript.RootsOf(home)

	origContent, origOnly := openTranscript, openOnly
	defer func() { openTranscript, openOnly = origContent, origOnly }()
	var mu sync.Mutex
	opened := map[string]int{}
	count := func(path string) {
		mu.Lock()
		opened[path]++
		mu.Unlock()
	}
	openTranscript = func(path string) (*os.File, error) { count(path); return origContent(path) }
	openOnly = func(path string) (*os.File, error) { count(path); return origOnly(path) }

	baseSince := scanWith(t, "", roots, "needle", "", since, 10)
	indexSince := IndexPath(t.TempDir())
	coldSince := scanWith(t, indexSince, roots, "needle", "", since, 10)
	warmSince := scanWith(t, indexSince, roots, "needle", "", since, 10)
	if coldSince != baseSince || warmSince != baseSince {
		t.Fatalf("since search:\nplain:\n%s\ncold:\n%s\nwarm:\n%s", baseSince, coldSince, warmSince)
	}
	if opened[resolvedPath(t, oldRollout)] != 0 {
		t.Fatalf("a since search opened the old rollout: %v", opened)
	}
	db := openTestDB(t, indexSince)
	for _, p := range testFilePaths(t, db) {
		if pathIs(p, t, oldRollout) {
			t.Fatalf("the old rollout got an index row: %v", testFilePaths(t, db))
		}
	}
	if _, ok := testFileRowOf(t, db, recentRollout); !ok {
		t.Fatalf("the recent rollout has no index row: %v", testFilePaths(t, db))
	}

	opened = map[string]int{}
	baseDir := scanWith(t, "", roots, "needle", "/p/a", time.Time{}, 10)
	indexDir := IndexPath(t.TempDir())
	if got := scanWith(t, indexDir, roots, "needle", "/p/a", time.Time{}, 10); got != baseDir {
		t.Fatalf("dir search:\nplain:\n%s\nindexed:\n%s", baseDir, got)
	}
	if opened[resolvedPath(t, b)] != 0 {
		t.Fatalf("a dir search opened the other folder's file: %v", opened)
	}
	dbDir := openTestDB(t, indexDir)
	for _, p := range testFilePaths(t, dbDir) {
		if pathIs(p, t, b) {
			t.Fatalf("the other folder's file got an index row: %v", testFilePaths(t, dbDir))
		}
	}
}

func TestAppendedRecordsAreFoundAndIndexedOnce(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	path := filepath.Join(projects, "-p-a", "a.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	writeAt(t, path, claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle one"), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	first := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	if !strings.Contains(first, `"u1"`) {
		t.Fatalf("first: %q", first)
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(claudeRec("user", "u2", "/p/a", "2026-10-07T00:01:00Z", "needle two")); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if err := os.Chtimes(path, mod.Add(time.Minute), mod.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	second := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if second != base || !strings.Contains(second, `"u1"`) || !strings.Contains(second, `"u2"`) {
		t.Fatalf("append:\nindexed:\n%s\nplain:\n%s", second, base)
	}
	info, _ := os.Stat(path)
	db := openTestDB(t, index)
	row, ok := testFileRowOf(t, db, path)
	if !ok || row.offset != info.Size() || testLineCount(t, db) != 2 || testDuplicateRows(t, db) != 0 {
		t.Fatalf("row %+v (ok %v), size %d, lines %d", row, ok, info.Size(), testLineCount(t, db))
	}
}

func TestAppendedRecordsAreFoundWithMaintenanceOff(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	path := filepath.Join(projects, "-p-a", "a.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	writeAt(t, path, claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle one"), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(claudeRec("user", "u2", "/p/a", "2026-10-07T00:01:00Z", "needle two")); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if err := os.Chtimes(path, mod.Add(time.Minute), mod.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	got := scanMaintenance(t, index, roots, "needle", "", time.Time{}, 10, 0)
	if got != base || strings.Count(got, "\n") != 2 {
		t.Fatalf("maintenance-off append:\nindexed:\n%s\nplain:\n%s", got, base)
	}
	db := openTestDB(t, index)
	info, _ := os.Stat(path)
	row, _ := testFileRowOf(t, db, path)
	if row.offset == info.Size() || testLineCount(t, db) != 1 {
		t.Fatalf("maintenance off should not have indexed the append: row %+v size %d lines %d", row, info.Size(), testLineCount(t, db))
	}
	// The next ordinary search indexes it.
	next := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	row, _ = testFileRowOf(t, db, path)
	if next != base || row.offset != info.Size() || testLineCount(t, db) != 2 {
		t.Fatalf("catch-up after maintenance off: row %+v size %d lines %d", row, info.Size(), testLineCount(t, db))
	}
}

func TestTornLastLineIsFoundLiveAndStoredOnlyOnceTerminated(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	path := filepath.Join(projects, "-p-a", "a.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	first := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle one")
	second := claudeRec("user", "u2", "/p/a", "2026-10-07T00:01:00Z", "needle two")
	writeAt(t, path, first+strings.TrimSuffix(second, "\n"), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if got != base || !strings.Contains(got, `"u1"`) || !strings.Contains(got, `"u2"`) {
		t.Fatalf("torn line:\nindexed:\n%s\nplain:\n%s", got, base)
	}
	db := openTestDB(t, index)
	row, _ := testFileRowOf(t, db, path)
	if testLineCount(t, db) != 1 || row.offset != int64(len(first)) || row.skip != 0 {
		t.Fatalf("before the newline: row %+v lines %d (first len %d)", row, testLineCount(t, db), len(first))
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	f.WriteString("\n")
	f.Close()
	if err := os.Chtimes(path, mod.Add(time.Minute), mod.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	got = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	row, _ = testFileRowOf(t, db, path)
	if got != base || !strings.Contains(got, `"u2"`) || testLineCount(t, db) != 2 || row.offset != int64(len(first)+len(second)) {
		t.Fatalf("after the newline: row %+v lines %d\n%s", row, testLineCount(t, db), got)
	}
}

func TestDeletedTranscriptLeavesHitsAndIndex(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	gone := filepath.Join(projects, "-p-a", "gone.jsonl")
	kept := filepath.Join(projects, "-p-a", "kept.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	writeAt(t, gone, claudeRec("user", "g1", "/p/a", "2026-10-07T00:00:00Z", "needle gone"), mod)
	writeAt(t, kept, claudeRec("user", "k1", "/p/a", "2026-10-07T00:01:00Z", "needle kept"), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	before := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	if !strings.Contains(before, "gone") || !strings.Contains(before, "kept") {
		t.Fatalf("before: %q", before)
	}
	if err := os.Remove(gone); err != nil {
		t.Fatal(err)
	}
	got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if got != base || strings.Contains(got, `"g1"`) || !strings.Contains(got, `"k1"`) {
		t.Fatalf("after delete:\nindexed:\n%s\nplain:\n%s", got, base)
	}
	db := openTestDB(t, index)
	for _, p := range testFilePaths(t, db) {
		if pathIs(p, t, gone) {
			t.Fatalf("deleted file still has a row")
		}
	}
	if testLineCount(t, db) != 1 {
		t.Fatalf("lines after purge: %d", testLineCount(t, db))
	}
}

func replaceFile(t *testing.T, path, body string, mod time.Time) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mod, mod); err != nil {
		t.Fatal(err)
	}
}

func TestRewrittenTranscriptsReturnOnlyCurrentRecords(t *testing.T) {
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	setup := func(t *testing.T, body string) (string, transcript.Roots, string) {
		home := t.TempDir()
		path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
		writeAt(t, path, body, mod)
		return path, transcript.RootsOf(home), IndexPath(t.TempDir())
	}
	expect := func(t *testing.T, index string, roots transcript.Roots, wantOld, wantNew string) {
		t.Helper()
		got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
		if got != base {
			t.Fatalf("indexed:\n%s\nplain:\n%s", got, base)
		}
		if strings.Contains(got, wantOld) || !strings.Contains(got, wantNew) {
			t.Fatalf("want only %s and no %s:\n%s", wantNew, wantOld, got)
		}
	}

	t.Run("truncated shorter", func(t *testing.T) {
		path, roots, index := setup(t, claudeRec("user", "old1", "/p/a", "2026-10-07T00:00:00Z", "needle old"))
		_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		replaceFile(t, path, claudeRec("user", "new1", "/p/a", "2026-10-07T00:02:00Z", "needle new"), mod.Add(time.Hour))
		expect(t, index, roots, "old1", "new1")
	})
	t.Run("longer different head", func(t *testing.T) {
		path, roots, index := setup(t, claudeRec("user", "old1", "/p/a", "2026-10-07T00:00:00Z", "needle old"))
		_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		body := claudeRec("user", "new2", "/p/a", "2026-10-07T00:02:00Z", "needle new") +
			claudeRec("user", "pad", "/p/a", "2026-10-07T00:03:00Z", "filler")
		replaceFile(t, path, body, mod.Add(time.Hour))
		expect(t, index, roots, "old1", "new2")
	})
	t.Run("same first 1024 bytes, longer", func(t *testing.T) {
		oldBody := claudeRec("user", "old1", "/p/a", "2026-10-07T00:00:00Z", "needle old "+strings.Repeat("x", 1200))
		if len(oldBody) <= 1100 {
			t.Fatalf("fixture too short: %d", len(oldBody))
		}
		path, roots, index := setup(t, oldBody)
		_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		newBody := oldBody[:1024] + strings.Repeat("z", 300) + "\n" + claudeRec("user", "new3", "/p/a", "2026-10-07T00:02:00Z", "needle new")
		if len(newBody) <= len(oldBody) || newBody[:1024] != oldBody[:1024] {
			t.Fatalf("bad replacement fixture")
		}
		replaceFile(t, path, newBody, mod.Add(time.Hour))
		expect(t, index, roots, "old1", "new3")
	})
	t.Run("replaced between maintenance and the query", func(t *testing.T) {
		path, roots, index := setup(t, claudeRec("user", "old1", "/p/a", "2026-10-07T00:00:00Z", "needle old"))
		_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		orig := afterMaintenance
		defer func() { afterMaintenance = orig }()
		replaced := false
		afterMaintenance = func() {
			if !replaced {
				replaced = true
				replaceFile(t, path, claudeRec("user", "new4", "/p/a", "2026-10-07T00:02:00Z", "needle new"), mod.Add(time.Hour))
			}
		}
		got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
		if got != base || strings.Contains(got, "old1") || !strings.Contains(got, "new4") {
			t.Fatalf("replaced between maintenance and query:\nindexed:\n%s\nplain:\n%s", got, base)
		}
	})
	t.Run("rewritten in place during a chunk", func(t *testing.T) {
		oldBody := claudeRec("user", "old1", "/p/a", "2026-10-07T00:00:00Z", "needle old "+strings.Repeat("o", 400))
		newBody := claudeRec("user", "new5", "/p/a", "2026-10-07T00:00:00Z", "needle new "+strings.Repeat("n", 400))
		if len(oldBody) != len(newBody) {
			t.Fatalf("fixture lengths differ: %d vs %d", len(oldBody), len(newBody))
		}
		path, roots, index := setup(t, oldBody)
		orig := afterChunkRead
		defer func() { afterChunkRead = orig }()
		rewritten := false
		afterChunkRead = func() {
			if !rewritten {
				rewritten = true
				replaceFile(t, path, newBody, mod.Add(time.Hour))
			}
		}
		got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
		if got != base || strings.Contains(got, "old1") || !strings.Contains(got, "new5") {
			t.Fatalf("rewritten during chunk:\nindexed:\n%s\nplain:\n%s", got, base)
		}
		// The rows committed from the old version were not certified: a plain next search resets them.
		got = scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		if got != base || strings.Contains(got, "old1") || !strings.Contains(got, "new5") {
			t.Fatalf("after the next search:\n%s", got)
		}
		db := openTestDB(t, index)
		if text := testLinesText(t, db); strings.Contains(text, "old1") || !strings.Contains(text, "new5") || testLineCount(t, db) != 1 {
			t.Fatalf("lines table after reset: %q (%d)", text, testLineCount(t, db))
		}
	})
	t.Run("prefix rewritten during an appended chunk", func(t *testing.T) {
		oldText := strings.Repeat("x", 1200) + " oldmark"
		newText := strings.Repeat("x", 1200) + " newmark"
		oldBody := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", oldText)
		newBody := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", newText)
		if len(oldBody) != len(newBody) || len(oldBody) < 1100 {
			t.Fatalf("bad fixtures: %d vs %d", len(oldBody), len(newBody))
		}
		path, roots, index := setup(t, oldBody)
		first := scanWith(t, index, roots, "oldmark", "", time.Time{}, 10)
		if !strings.Contains(first, `"u1"`) {
			t.Fatalf("first: %q", first)
		}
		// Append a record; the catch-up of that append will read the suffix. During it, rewrite the indexed prefix
		// (after the first 1024 bytes, keeping the appended suffix intact and the length the same): the old rows
		// must not be certified with the suffix's new anchor.
		suffix := claudeRec("user", "u2", "/p/a", "2026-10-07T00:01:00Z", "suffix")
		if err := os.WriteFile(path, []byte(oldBody+suffix), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, mod.Add(time.Hour), mod.Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
		orig := afterChunkRead
		defer func() { afterChunkRead = orig }()
		rewritten := false
		afterChunkRead = func() {
			if !rewritten {
				rewritten = true
				if err := os.WriteFile(path, []byte(newBody+suffix), 0o644); err != nil {
					t.Fatal(err)
				}
				if err := os.Chtimes(path, mod.Add(2*time.Hour), mod.Add(2*time.Hour)); err != nil {
					t.Fatal(err)
				}
			}
		}
		gotOld := scanWith(t, index, roots, "oldmark", "", time.Time{}, 10)
		baseOld := scanWith(t, "", roots, "oldmark", "", time.Time{}, 10)
		if gotOld != baseOld || gotOld != "" {
			t.Fatalf("stale indexed record survived:\nindexed:\n%s\nplain:\n%s", gotOld, baseOld)
		}
		gotNew := scanWith(t, index, roots, "newmark", "", time.Time{}, 10)
		baseNew := scanWith(t, "", roots, "newmark", "", time.Time{}, 10)
		if gotNew != baseNew || !strings.Contains(gotNew, `"u1"`) {
			t.Fatalf("rewritten record not found:\nindexed:\n%s\nplain:\n%s", gotNew, baseNew)
		}
	})
	t.Run("prefix rewritten after the final stat before commit", func(t *testing.T) {
		oldText := strings.Repeat("x", 1200) + " oldmark"
		newText := strings.Repeat("x", 1200) + " newmark"
		oldBody := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", oldText)
		newBody := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", newText)
		if len(oldBody) != len(newBody) || len(oldBody) < 1100 {
			t.Fatalf("bad fixtures: %d vs %d", len(oldBody), len(newBody))
		}
		path, roots, index := setup(t, oldBody)
		if first := scanWith(t, index, roots, "oldmark", "", time.Time{}, 10); !strings.Contains(first, `"u1"`) {
			t.Fatalf("first: %q", first)
		}
		suffix := claudeRec("user", "u2", "/p/a", "2026-10-07T00:01:00Z", "suffix")
		if err := os.WriteFile(path, []byte(oldBody+suffix), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, mod.Add(time.Hour), mod.Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
		orig := afterStatBeforeCommit
		defer func() { afterStatBeforeCommit = orig }()
		rewritten := false
		afterStatBeforeCommit = func() {
			if !rewritten {
				rewritten = true
				if err := os.WriteFile(path, []byte(newBody+suffix), 0o644); err != nil {
					t.Fatal(err)
				}
				if err := os.Chtimes(path, mod.Add(2*time.Hour), mod.Add(2*time.Hour)); err != nil {
					t.Fatal(err)
				}
			}
		}
		gotOld := scanWith(t, index, roots, "oldmark", "", time.Time{}, 10)
		baseOld := scanWith(t, "", roots, "oldmark", "", time.Time{}, 10)
		if gotOld != baseOld || gotOld != "" {
			t.Fatalf("stale indexed record survived a rewrite during commit:\nindexed:\n%s\nplain:\n%s", gotOld, baseOld)
		}
		gotNew := scanWith(t, index, roots, "newmark", "", time.Time{}, 10)
		baseNew := scanWith(t, "", roots, "newmark", "", time.Time{}, 10)
		if gotNew != baseNew || !strings.Contains(gotNew, `"u1"`) {
			t.Fatalf("rewritten record not found:\nindexed:\n%s\nplain:\n%s", gotNew, baseNew)
		}
		db := openTestDB(t, index)
		if text := testLinesText(t, db); strings.Contains(text, "oldmark") || !strings.Contains(text, "newmark") {
			t.Fatalf("lines table still holds the old version: %q", text)
		}
	})
	t.Run("unreadable", func(t *testing.T) {
		if runtime.GOOS == "windows" || os.Geteuid() == 0 {
			t.Skip("chmod 000 is not meaningful here")
		}
		path, roots, index := setup(t, claudeRec("user", "old1", "/p/a", "2026-10-07T00:00:00Z", "needle old"))
		first := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		if !strings.Contains(first, "old1") {
			t.Fatalf("first: %q", first)
		}
		if err := os.Chmod(path, 0); err != nil {
			t.Fatal(err)
		}
		defer os.Chmod(path, 0o644)
		got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
		base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
		if got != base || strings.Contains(got, "old1") {
			t.Fatalf("unreadable transcript still in results:\nindexed:\n%s\nplain:\n%s", got, base)
		}
	})
}

func TestUnavailableIndexFallsBackToThePlainScan(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	writeAt(t, path, claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle one"), time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)

	t.Run("parent is a regular file", func(t *testing.T) {
		dir := t.TempDir()
		blocker := filepath.Join(dir, "blocked")
		if err := os.WriteFile(blocker, []byte("not a folder"), 0o644); err != nil {
			t.Fatal(err)
		}
		index := filepath.Join(blocker, "search", "index.db")
		if got := scanWith(t, index, roots, "needle", "", time.Time{}, 10); got != base {
			t.Fatalf("got %q want %q", got, base)
		}
	})

	t.Run("garbage file is left in place", func(t *testing.T) {
		index := IndexPath(t.TempDir())
		if err := os.MkdirAll(filepath.Dir(index), 0o700); err != nil {
			t.Fatal(err)
		}
		garbage := []byte("this is not a sqlite database at all, not even close")
		if err := os.WriteFile(index, garbage, 0o600); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			if got := scanWith(t, index, roots, "needle", "", time.Time{}, 10); got != base {
				t.Fatalf("call %d: got %q want %q", i, got, base)
			}
		}
		after, err := os.ReadFile(index)
		if err != nil || string(after) != string(garbage) {
			t.Fatalf("the corrupt index was changed: %v %q", err, after)
		}
	})

	t.Run("other schema version is recreated and used", func(t *testing.T) {
		index := IndexPath(t.TempDir())
		if err := os.MkdirAll(filepath.Dir(index), 0o700); err != nil {
			t.Fatal(err)
		}
		db, err := sql.Open("sqlite", indexURI(index))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec("PRAGMA user_version = 7"); err != nil {
			t.Fatal(err)
		}
		db.Close()
		if got := scanWith(t, index, roots, "needle", "", time.Time{}, 10); got != base {
			t.Fatalf("cold: got %q want %q", got, base)
		}
		if got := scanWith(t, index, roots, "needle", "", time.Time{}, 10); got != base {
			t.Fatalf("warm: got %q want %q", got, base)
		}
		check := openTestDB(t, index)
		var version int
		if err := check.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != schemaVersion {
			t.Fatalf("user_version %d, %v", version, err)
		}
		if _, ok := testFileRowOf(t, check, path); !ok {
			t.Fatalf("the recreated index was not used: %v", testFilePaths(t, check))
		}
	})
}

func TestMaintenanceOffAndChunkedCatchUp(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	var body strings.Builder
	for i := 0; i < 20; i++ {
		body.WriteString(claudeRec("user", "u"+string(rune('a'+i)), "/p/a", "2026-10-07T00:00:00Z", "needle line"))
	}
	writeAt(t, path, body.String(), time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 50)

	index := IndexPath(t.TempDir())
	if got := scanMaintenance(t, index, roots, "needle", "", time.Time{}, 50, 0); got != base {
		t.Fatalf("maintenance off:\nindexed:\n%s\nplain:\n%s", got, base)
	}
	db := openTestDB(t, index)
	if rows := testFilePaths(t, db); len(rows) != 0 {
		t.Fatalf("maintenance off indexed files: %v", rows)
	}

	orig := indexChunk
	indexChunk = 64
	defer func() { indexChunk = orig }()
	info, _ := os.Stat(path)
	for i := 0; i < 3; i++ {
		got := scanWith(t, index, roots, "needle", "", time.Time{}, 50)
		if got != base {
			t.Fatalf("chunked call %d differs from the scan", i)
		}
		row, ok := testFileRowOf(t, db, path)
		if !ok || row.offset != info.Size() || row.skip != 0 {
			t.Fatalf("chunked call %d: row %+v", i, row)
		}
	}
	if n := testLineCount(t, db); n != 20 {
		t.Fatalf("lines %d", n)
	}
}

func TestHeldWriteLockRespectsTheBudget(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	writeAt(t, path, claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle one"), time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	index := IndexPath(t.TempDir())
	_ = scanWith(t, index, roots, "needle", "", time.Time{}, 10)

	locker, err := sql.Open("sqlite", indexURI(index))
	if err != nil {
		t.Fatal(err)
	}
	defer locker.Close()
	if _, err := locker.Exec("BEGIN IMMEDIATE"); err != nil {
		t.Fatal(err)
	}
	maintenance := 300 * time.Millisecond
	start := time.Now()
	got := scanMaintenance(t, index, roots, "needle", "", time.Time{}, 10, maintenance)
	elapsed := time.Since(start)
	if _, err := locker.Exec("ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	if got != base {
		t.Fatalf("locked:\nindexed:\n%s\nplain:\n%s", got, base)
	}
	if elapsed > maintenance+time.Second {
		t.Fatalf("with the write lock held the call took %v (budget %v + 1 s)", elapsed, maintenance)
	}
	// Once the lock is gone a search catches up: append a record and find it from the index.
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	f.WriteString(claudeRec("user", "u2", "/p/a", "2026-10-07T00:01:00Z", "needle two"))
	f.Close()
	next := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	if !strings.Contains(next, "u2") {
		t.Fatalf("not caught up after the lock: %q", next)
	}
}

func TestRecordLargerThanTheChunkIsIndexedInOneCall(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	rec := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle "+strings.Repeat("x", 200000))
	writeAt(t, path, rec, time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	orig := indexChunk
	indexChunk = 64
	defer func() { indexChunk = orig }()
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if got := scanWith(t, index, roots, "needle", "", time.Time{}, 10); got != base {
		t.Fatalf("got %q want %q", got, base)
	}
	info, _ := os.Stat(path)
	db := openTestDB(t, index)
	row, ok := testFileRowOf(t, db, path)
	if !ok || row.offset != info.Size() || testLineCount(t, db) != 1 {
		t.Fatalf("row %+v ok %v lines %d", row, ok, testLineCount(t, db))
	}
}

func TestOverlongRecordResumesAcrossCalls(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	giant := claudeRec("user", "u0", "/p/a", "2026-10-07T00:00:00Z", strings.Repeat("A", lineCap+200000))
	msg := claudeRec("user", "u1", "/p/a", "2026-10-07T00:01:00Z", "needle after the giant record")
	writeAt(t, path, giant+msg, time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	if len(giant) <= 6*65536 || len(giant) >= lineCap+220000 {
		t.Fatalf("bad giant fixture length %d", len(giant))
	}
	roots := transcript.RootsOf(home)
	files, err := claudeFiles(projects, "", time.Time{})
	if err != nil || len(files) != 1 {
		t.Fatalf("listing: %v %v", files, err)
	}
	index := IndexPath(t.TempDir())
	x, err := openIndex(index)
	if err != nil {
		t.Fatal(err)
	}
	defer x.close()
	base := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	deadline := base.Add(30 * time.Second)
	var calls, allow int
	x.now = func() time.Time {
		calls++
		if calls > allow {
			return deadline.Add(time.Second)
		}
		return base
	}
	// Call 1: allow six now() calls, so the stop fires after the fifth 64 KiB fragment, when the record is already
	// over lineCap and skipping is on; the skip cursor is saved.
	allow = 6
	calls = 0
	x.catchUp(files, deadline)
	db := openTestDB(t, index)
	row, ok := testFileRowOf(t, db, path)
	if !ok || row.offset != 0 || row.skip == 0 || len(row.anchor) != 0 || len(row.skipAnchor) == 0 {
		t.Fatalf("after the first call: row %+v ok %v", row, ok)
	}
	if testLineCount(t, db) != 0 {
		t.Fatalf("lines after the first call: %d", testLineCount(t, db))
	}
	firstSkip := row.skip

	// Call 2: until the newline ends the giant record, then the following message is indexed.
	allow = 1000
	calls = 0
	x.catchUp(files, deadline)
	row, ok = testFileRowOf(t, db, path)
	info, _ := os.Stat(path)
	if !ok || row.skip != 0 || row.offset != info.Size() || row.size != info.Size() {
		t.Fatalf("after the second call: row %+v ok %v size %d (first skip %d)", row, ok, info.Size(), firstSkip)
	}
	if text := testLinesText(t, db); !strings.Contains(text, `"u1"`) || strings.Contains(text, `"u0"`) || testLineCount(t, db) != 1 {
		t.Fatalf("lines after the second call: %q", text)
	}
	x.close()
	got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	plain := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if got != plain || !strings.Contains(got, `"u1"`) || strings.Contains(got, `"u0"`) {
		t.Fatalf("indexed:\n%s\nplain:\n%s", got, plain)
	}
}

func TestStaleSkipCursorIsCleared(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	firstLine := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle first "+strings.Repeat("p", 1100))
	if len(firstLine) <= 1024 {
		t.Fatalf("first line too short: %d", len(firstLine))
	}
	giant := claudeRec("user", "u0", "/p/a", "2026-10-07T00:00:00Z", strings.Repeat("A", lineCap+200000))
	writeAt(t, path, firstLine+giant, mod)
	roots := transcript.RootsOf(home)
	files, err := claudeFiles(projects, "", time.Time{})
	if err != nil || len(files) != 1 {
		t.Fatalf("listing: %v %v", files, err)
	}
	index := IndexPath(t.TempDir())
	x, err := openIndex(index)
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	deadline := base.Add(30 * time.Second)
	var calls, allow int
	x.now = func() time.Time {
		calls++
		if calls > allow {
			return deadline.Add(time.Second)
		}
		return base
	}
	allow = 6
	x.catchUp(files, deadline)
	x.close()
	db := openTestDB(t, index)
	row, ok := testFileRowOf(t, db, path)
	if !ok || row.offset != int64(len(firstLine)) || row.skip <= row.offset || len(row.skipAnchor) == 0 {
		t.Fatalf("after the first call: row %+v ok %v (offset %d)", row, ok, len(firstLine))
	}
	oldSkip := row.skip

	// Rewrite the tail: same first line (so the prefix at offset is valid), a matching record right after it,
	// then a filler long enough that the new file passes the old skip position with different bytes there.
	repaired := claudeRec("user", "u2", "/p/a", "2026-10-07T00:02:00Z", "needle repaired")
	filler := claudeRec("user", "f1", "/p/a", "2026-10-07T00:03:00Z", strings.Repeat("B", lineCap+120000))
	newBody := firstLine + repaired + filler
	if int64(len(newBody)) <= oldSkip {
		t.Fatalf("replacement too short: %d <= old skip %d", len(newBody), oldSkip)
	}
	writeAt(t, path, newBody, mod.Add(time.Hour))

	got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	plain := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if got != plain || strings.Contains(got, `"u0"`) || !strings.Contains(got, `"u2"`) {
		t.Fatalf("stale skip was honoured:\nindexed:\n%s\nplain:\n%s", got, plain)
	}
	row, ok = testFileRowOf(t, db, path)
	info, _ := os.Stat(path)
	if !ok || row.skip != 0 || row.offset != info.Size() {
		t.Fatalf("after the rewrite: row %+v ok %v size %d (old skip %d)", row, ok, info.Size(), oldSkip)
	}
	if text := testLinesText(t, db); !strings.Contains(text, `"u2"`) || strings.Contains(text, `"u0"`) {
		t.Fatalf("lines: %q", text)
	}
}

func TestSkipResumeRewriteDuringCommitIsDetected(t *testing.T) {
	home := t.TempDir()
	projects := filepath.Join(home, ".claude", "projects")
	path := filepath.Join(projects, "-p-a", "a.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	firstLine := claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle first "+strings.Repeat("p", 1100))
	giant := claudeRec("user", "u0", "/p/a", "2026-10-07T00:00:00Z", strings.Repeat("A", lineCap+200000))
	oldBody := firstLine + giant
	writeAt(t, path, oldBody, mod)
	roots := transcript.RootsOf(home)
	files, err := claudeFiles(projects, "", time.Time{})
	if err != nil || len(files) != 1 {
		t.Fatalf("listing: %v %v", files, err)
	}
	index := IndexPath(t.TempDir())
	x, err := openIndex(index)
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	deadline := base.Add(30 * time.Second)
	var calls, allow int
	x.now = func() time.Time {
		calls++
		if calls > allow {
			return deadline.Add(time.Second)
		}
		return base
	}
	// First call stops inside the giant record with the skip cursor saved.
	allow = 6
	x.catchUp(files, deadline)
	x.close()
	db := openTestDB(t, index)
	row, ok := testFileRowOf(t, db, path)
	if !ok || row.offset != int64(len(firstLine)) || row.skip <= row.offset || len(row.skipAnchor) == 0 {
		t.Fatalf("after the first call: row %+v ok %v (offset %d)", row, ok, len(firstLine))
	}
	oldSkip := row.skip
	if int64(len(oldBody)) <= oldSkip {
		t.Fatalf("fixture: file %d not past the skip %d", len(oldBody), oldSkip)
	}
	// The rewrite during the catch-up that resumes the skip and completes the record: same length, first line
	// unchanged, a valid matching message placed before the old skip, different bytes at the old skip, and the
	// last 64 bytes unchanged.
	repaired := claudeRec("user", "u3", "/p/a", "2026-10-07T00:02:00Z", "hiddenmark repaired")
	oldTail := oldBody[len(oldBody)-64:]
	fillLen := len(oldBody) - len(firstLine) - len(repaired) - len(oldTail)
	if fillLen < 1000 || int64(len(firstLine)+len(repaired)) >= oldSkip {
		t.Fatalf("bad rewrite fixture: filler %d, prefix %d, skip %d", fillLen, len(firstLine)+len(repaired), oldSkip)
	}
	newBody := firstLine + repaired + strings.Repeat("B", fillLen) + oldTail
	if len(newBody) != len(oldBody) {
		t.Fatalf("length changed: %d vs %d", len(newBody), len(oldBody))
	}
	seg := newBody[oldSkip-int64(len(row.skipAnchor)) : oldSkip]
	if string(seg) == string(row.skipAnchor) {
		t.Fatalf("fixture did not change the skip anchor")
	}
	orig := afterStatBeforeCommit
	defer func() { afterStatBeforeCommit = orig }()
	rewritten := false
	afterStatBeforeCommit = func() {
		if !rewritten {
			rewritten = true
			if err := os.WriteFile(path, []byte(newBody), 0o644); err != nil {
				t.Fatal(err)
			}
			if err := os.Chtimes(path, mod.Add(time.Hour), mod.Add(time.Hour)); err != nil {
				t.Fatal(err)
			}
		}
	}
	got := scanWith(t, index, roots, "hiddenmark", "", time.Time{}, 10)
	plain := scanWith(t, "", roots, "hiddenmark", "", time.Time{}, 10)
	if got != plain || !strings.Contains(got, `"u3"`) {
		t.Fatalf("a message written before the old skip during commit was missed:\nindexed:\n%s\nplain:\n%s", got, plain)
	}
	// The next ordinary search resets and reindexes the rewritten transcript.
	after := scanWith(t, index, roots, "hiddenmark", "", time.Time{}, 10)
	if after != plain || !strings.Contains(testLinesText(t, db), "hiddenmark") {
		t.Fatalf("after the next search:\n%s\nlines: %q", after, testLinesText(t, db))
	}
}

func TestConcurrentSearchesAndAppendsKeepTheIndexSound(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	mod := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	var body strings.Builder
	for i := 0; i < 20; i++ {
		body.WriteString(claudeRec("user", "u"+string(rune('a'+i)), "/p/a", "2026-10-07T00:00:00Z", "needle line "+string(rune('a'+i))))
	}
	writeAt(t, path, body.String(), mod)
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())

	var wg sync.WaitGroup
	var mu sync.Mutex
	outputs := []string{}
	failures := []string{}
	for g := 0; g < 4; g++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 6; i++ {
				var b strings.Builder
				err := ScanRoots(index, roots, "needle", "", time.Time{}, 100, &b)
				mu.Lock()
				if err != nil {
					failures = append(failures, err.Error())
				} else {
					outputs = append(outputs, b.String())
				}
				mu.Unlock()
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			mu.Lock()
			failures = append(failures, err.Error())
			mu.Unlock()
			return
		}
		defer f.Close()
		for i := 0; i < 10; i++ {
			if _, err := f.WriteString(claudeRec("user", "z"+string(rune('a'+i)), "/p/a", "2026-10-07T00:01:00Z", "needle appended")); err != nil {
				mu.Lock()
				failures = append(failures, err.Error())
				mu.Unlock()
				return
			}
			time.Sleep(time.Millisecond)
		}
	}()
	wg.Wait()
	if len(failures) != 0 {
		t.Fatalf("failures: %v", failures)
	}
	finalBase := scanWith(t, "", roots, "needle", "", time.Time{}, 100)
	if strings.Count(finalBase, "\n") != 30 {
		t.Fatalf("want 30 records, got %d", strings.Count(finalBase, "\n"))
	}
	allowed := map[string]bool{}
	for _, line := range strings.Split(strings.TrimSpace(finalBase), "\n") {
		allowed[line] = true
	}
	for _, out := range outputs {
		for _, line := range strings.Split(strings.TrimSpace(out), "\n") {
			if line != "" && !allowed[line] {
				t.Fatalf("a concurrent search returned an unexpected line: %q", line)
			}
		}
	}
	final := scanWith(t, index, roots, "needle", "", time.Time{}, 100)
	if final != finalBase {
		t.Fatalf("final indexed search differs from the scan:\nindexed:\n%s\nplain:\n%s", final, finalBase)
	}
	db := openTestDB(t, index)
	if testDuplicateRows(t, db) != 0 || testLineCount(t, db) != 30 {
		t.Fatalf("lines %d, duplicate rows %d", testLineCount(t, db), testDuplicateRows(t, db))
	}
}

func TestSearchOnALocalHostWithAnIndexEqualsThePlainSearch(t *testing.T) {
	home := t.TempDir()
	own := filepath.Join(home, "profile")
	projects := filepath.Join(own, "projects", "-p-named")
	writeAt(t, filepath.Join(projects, "s.jsonl"),
		claudeRec("user", "n1", "/p/named", "2026-10-07T10:00:00Z", "a needle of its own folder 7f3a"),
		time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	roots[transcript.Claude] = append(roots[transcript.Claude], filepath.Join(own, "projects"))
	host := rootedHost{Host: shell.Local{Name: "local"}, roots: roots}
	index := IndexPath(t.TempDir())
	plain := Search("", []shell.Host{host}, "needle of its own folder 7f3a", "", time.Time{})
	indexed := Search(index, []shell.Host{host}, "needle of its own folder 7f3a", "", time.Time{})
	if len(plain.Hits) != 1 || indexed.Hits[0].Session != "s" || indexed.Hits[0].Project != transcript.EncodePath("/p/named") {
		t.Fatalf("hits: %+v / %+v", plain, indexed)
	}
	if !reflect.DeepEqual(indexed, plain) {
		t.Fatalf("indexed result:\n%+v\nplain:\n%+v", indexed, plain)
	}
	warm := Search(index, []shell.Host{host}, "needle of its own folder 7f3a", "", time.Time{})
	if !reflect.DeepEqual(warm, plain) {
		t.Fatalf("warm result differs:\n%+v", warm)
	}
}

func TestIndexURIBuildsFileURLs(t *testing.T) {
	cases := map[string]string{
		"C:/Users/me/x/index.db":  "file:///C:/Users/me/x/index.db?_pragma=",
		"/home/me/x/index.db":     "file:///home/me/x/index.db?_pragma=",
		"/home/me/a#b?c/index.db": "file:///home/me/a%23b%3Fc/index.db?_pragma=",
	}
	for in, want := range cases {
		if got := indexURI(in); !strings.HasPrefix(got, want) {
			t.Errorf("indexURI(%q) = %q, want prefix %q", in, got, want)
		}
	}
}
