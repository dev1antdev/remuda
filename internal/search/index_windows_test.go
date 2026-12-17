package search

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/transcript"
)

// TestOnWindowsTheSearchIndexOpensUnderADrivePath opens the index in a temp dir under the runner's drive letter:
// indexURI must write file:///C:/… or SQLite refuses the URI's authority and the index would never be used.
func TestOnWindowsTheSearchIndexOpensUnderADrivePath(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	writeAt(t, path, claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle on windows"), time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if !strings.Contains(base, `"u1"`) {
		t.Fatalf("plain scan: %q", base)
	}
	if got := scanWith(t, index, roots, "needle", "", time.Time{}, 10); got != base {
		t.Fatalf("indexed:\n%s\nplain:\n%s", got, base)
	}
	if _, err := os.Stat(index); err != nil {
		t.Fatalf("the index file was not created at a drive path: %v", err)
	}
	x, err := openIndex(index)
	if err != nil {
		t.Fatalf("openIndex under a drive path: %v", err)
	}
	x.close()
	db := openTestDB(t, index)
	if _, ok := testFileRowOf(t, db, path); !ok {
		t.Fatalf("no files row for the session: %v", testFilePaths(t, db))
	}
	if testLineCount(t, db) != 1 {
		t.Fatalf("lines rows: %d", testLineCount(t, db))
	}
}

// TestOnWindowsAnUnreadableTranscriptLeavesTheIndex: FileMode on Windows says nothing of who may read a file, so a
// trusted transcript is still opened before its rows are served; a file another handle holds with no sharing cannot
// be opened, and contributes nothing, as today's failed open.
func TestOnWindowsAnUnreadableTranscriptLeavesTheIndex(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "-p-a", "a.jsonl")
	writeAt(t, path, claudeRec("user", "u1", "/p/a", "2026-10-07T00:00:00Z", "needle with a revoked acl"), time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC))
	roots := transcript.RootsOf(home)
	index := IndexPath(t.TempDir())
	if first := scanWith(t, index, roots, "needle", "", time.Time{}, 10); !strings.Contains(first, `"u1"`) {
		t.Fatalf("first search: %q", first)
	}
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		t.Fatal(err)
	}
	handle, err := syscall.CreateFile(name, syscall.GENERIC_READ, 0, nil, syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		t.Fatalf("holding the transcript exclusively: %v", err)
	}
	defer syscall.CloseHandle(handle)
	got := scanWith(t, index, roots, "needle", "", time.Time{}, 10)
	base := scanWith(t, "", roots, "needle", "", time.Time{}, 10)
	if got != base || strings.Contains(got, `"u1"`) {
		t.Fatalf("an unreadable transcript was returned:\nindexed:\n%s\nplain:\n%s", got, base)
	}
}
