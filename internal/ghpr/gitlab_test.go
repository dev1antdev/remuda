package ghpr

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

const gitlabMR = "https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613"

const mrJSON = `{"id":91,"iid":613,"project_id":44,"title":"Refresh the connection","description":"Keeps the pool across retries.","state":"opened","draft":false,"work_in_progress":false,"has_conflicts":false,"detailed_merge_status":"mergeable","merge_status":"can_be_merged","target_branch":"main","source_branch":"fix/sync","sha":"abcdef0123456789abcdef0123456789abcdef01","changes_count":"1000+","web_url":"https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613","merge_when_pipeline_succeeds":false,"author":{"username":"dana"},"reviewers":[{"username":"anna"},{"username":"bob"}]}`

const approvalsJSON = `{"id":91,"iid":613,"approved":true,"approvals_required":1,"approvals_left":0,"approved_by":[{"user":{"username":"anna"}},{"user":{"username":"carl"}}]}`

const discussionsJSON = `[` +
	`{"id":"d1","individual_note":false,"notes":[` +
	`{"id":101,"body":"This drops the error.","author":{"username":"anna"},"system":false,"resolvable":true,"resolved":true,"created_at":"2026-12-01T10:00:00Z","position":{"old_path":"src/Sync.php","new_path":"src/Sync.php","old_line":null,"new_line":42}},` +
	`{"id":102,"body":"Fixed.","author":{"username":"bob"},"system":false,"resolvable":true,"resolved":true,"created_at":"2026-12-01T11:00:00Z","position":{"old_path":"src/Sync.php","new_path":"src/Sync.php","old_line":null,"new_line":42}}]},` +
	`{"id":"d2","individual_note":false,"notes":[` +
	`{"id":201,"body":"Keep the error.","author":{"username":"anna"},"system":false,"resolvable":true,"resolved":false,"created_at":"2026-12-02T10:00:00Z","position":{"old_path":"src/Sync.php","new_path":"src/Sync.php","old_line":null,"new_line":42}},` +
	`{"id":202,"body":"Agreed, keep it.","author":{"username":"bob"},"system":false,"resolvable":true,"resolved":false,"created_at":"2026-12-02T11:00:00Z","position":{"old_path":"src/Sync.php","new_path":"src/Sync.php","old_line":null,"new_line":42}}]},` +
	`{"id":"d3","individual_note":false,"notes":[` +
	`{"id":301,"body":"Old line went where?","author":{"username":"dana"},"system":false,"resolvable":true,"resolved":false,"created_at":"2026-12-03T09:00:00Z","position":{"old_path":"src/Old.php","new_path":"src/Old.php","old_line":17,"new_line":null}}]},` +
	`{"id":"d4","individual_note":false,"notes":[` +
	`{"id":401,"body":"Please add a test.","author":{"username":"carl"},"system":false,"resolvable":true,"resolved":false,"created_at":"2026-12-03T10:00:00Z"}]},` +
	`{"id":"d5","individual_note":true,"notes":[` +
	`{"id":501,"body":"Looks good overall.","author":{"username":"carl"},"system":false,"resolvable":false,"resolved":false,"created_at":"2026-12-04T10:00:00Z"}]},` +
	`{"id":"d6","individual_note":true,"notes":[` +
	`{"id":601,"body":"added 1 commit","author":{"username":"bot"},"system":true,"resolvable":false,"resolved":false,"created_at":"2026-12-04T11:00:00Z"}]}` +
	`]`

func sectionsOf(parts ...string) string { return strings.Join(parts, script.RS+"\n") }

// answerOf is the answer shape ghScript and DiffsScript print: stdout, stderr, exit status, each after an RS line.
func answerOf(out, errText string, code int) string {
	return out + script.RS + "\n" + errText + script.RS + "\n" + strconv.Itoa(code) + "\n"
}

func TestParseMergeDetailReadsAMergeRequest(t *testing.T) {
	m, err := MergeOf(gitlabMR)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
	d, err := ParseMergeDetail(sectionsOf(mrJSON, approvalsJSON, discussionsJSON), m, "GOG", now)
	if err != nil {
		t.Fatal(err)
	}
	if !d.Gitlab || d.Number != 613 || d.ID != "91" || d.Title != "Refresh the connection" || d.Body != "Keeps the pool across retries." {
		t.Fatalf("fields: %+v", d)
	}
	if d.Author != "dana" || d.Base != "main" || d.Head != "fix/sync" || d.HeadOid != "abcdef0123456789abcdef0123456789abcdef01" {
		t.Fatalf("head/base/author: %+v", d)
	}
	if d.State != "OPEN" || d.Draft || d.ReviewDecision != "APPROVED" || d.Mergeable != "MERGEABLE" || d.MergeState != "CLEAN" {
		t.Fatalf("state: %+v", d)
	}
	if d.ChangedFiles != 1000 || !d.ChangedMore {
		t.Fatalf("changes_count 1000+: %d %v", d.ChangedFiles, d.ChangedMore)
	}
	if d.Repository != "gitlab.gog.com/gog-backend/games-db" {
		t.Fatalf("repository = %q", d.Repository)
	}
	if _, err := ParseRepo(d.Repository); err == nil {
		t.Fatal("a GitLab repository passed ParseRepo: a GitHub write could take it")
	}
	wantReviewers := []Reviewer{{Login: "anna", State: "APPROVED"}, {Login: "bob", State: "REQUESTED"}, {Login: "carl", State: "APPROVED"}}
	if !reflect.DeepEqual(d.Reviewers, wantReviewers) {
		t.Fatalf("reviewers = %+v", d.Reviewers)
	}
	if len(d.Threads) != 4 || len(d.Comments) != 1 || len(d.Threads[0].Comments) != 2 || len(d.Threads[1].Comments) != 2 {
		t.Fatalf("threads %d comments %d", len(d.Threads), len(d.Comments))
	}
	if th := d.Threads[0]; !th.Resolved || th.Path != "src/Sync.php" || th.Line != 42 || th.ID != "d1" {
		t.Fatalf("resolved thread: %+v", th)
	}
	if th := d.Threads[1]; th.Resolved || th.Path != "src/Sync.php" || th.Line != 42 {
		t.Fatalf("unresolved thread: %+v", th)
	}
	if th := d.Threads[2]; th.Resolved || th.Path != "src/Old.php" || th.Line != 17 {
		t.Fatalf("old-line thread: %+v", th)
	}
	if th := d.Threads[3]; th.Resolved || th.Path != "" || th.Line != 0 {
		t.Fatalf("general thread: %+v", th)
	}
	c := d.Threads[0].Comments[0]
	if c.ID != "101" || c.Author != "anna" || !strings.HasSuffix(c.URL, "#note_101") || c.At != "2026-12-01T10:00:00Z" {
		t.Fatalf("comment: %+v", c)
	}
	if note := d.Comments[0]; note.ID != "501" || note.Body != "Looks good overall." || !strings.HasSuffix(note.URL, "#note_501") {
		t.Fatalf("plain note: %+v", note)
	}
	for _, th := range d.Threads {
		for _, c := range th.Comments {
			if c.ID == "601" || strings.Contains(c.Body, "added 1 commit") {
				t.Fatalf("a system note is in the panel: %+v", c)
			}
		}
	}
	if len(d.Comments) != 1 || d.Comments[0].ID == "601" {
		t.Fatalf("a system note is in the comments: %+v", d.Comments)
	}
	status, _, err := prstatus.ParseMerge(sectionsOf(mrJSON, approvalsJSON, discussionsJSON), now)
	if err != nil {
		t.Fatal(err)
	}
	open := 0
	for _, th := range d.Threads {
		if !th.Resolved {
			open++
		}
	}
	if open != status.Threads {
		t.Fatalf("the panel's Unresolved %d, the card's threads %d", open, status.Threads)
	}
	d12, err := ParseMergeDetail(sectionsOf(strings.Replace(mrJSON, `"changes_count":"1000+"`, `"changes_count":"12"`, 1), approvalsJSON, discussionsJSON), m, "GOG", now)
	if err != nil || d12.ChangedFiles != 12 || d12.ChangedMore {
		t.Fatalf("changes_count 12: %+v %v", d12.ChangedFiles, err)
	}
}

func TestParseMergeDetailClassifiesGlabTrouble(t *testing.T) {
	m, _ := MergeOf(gitlabMR)
	now := time.Now()
	cases := []struct {
		name, out string
		check     func(error) bool
	}{
		{"missing", missingGlabMark + "\n", func(err error) bool {
			p, ok := AsProblem(err)
			return ok && p.Kind == "missing" && p.Tool == "glab" && p.Machine == "GOG" && p.Command == "glab auth login --hostname gitlab.gog.com"
		}},
		{"401", "glab: 401 Unauthorized (HTTP 401)\n", func(err error) bool {
			p, ok := AsProblem(err)
			return ok && p.Kind == "signed-out" && p.Tool == "glab" && p.Command == "glab auth login --hostname gitlab.gog.com"
		}},
		{"404", "glab: 404 Not Found (HTTP 404)\n", func(err error) bool {
			return errors.Is(err, ErrMergeNotFound) && strings.Contains(err.Error(), "cannot see it (glab auth login --hostname gitlab.gog.com)")
		}},
		{"404 body", `{"message":"404 Project Not Found"}`, func(err error) bool { return errors.Is(err, ErrMergeNotFound) }},
		{"other", "glab: 500 Internal Server Error (HTTP 500)\n", func(err error) bool {
			var f *Failed
			return errors.As(err, &f) && f.Words == "500 Internal Server Error (HTTP 500)"
		}},
	}
	for _, c := range cases {
		_, err := ParseMergeDetail(c.out, m, "GOG", now)
		if err == nil || !c.check(err) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}

func TestParseMergeDetailKeepsGoingWhenApprovalsCannotBeRead(t *testing.T) {
	m, _ := MergeOf(gitlabMR)
	d, err := ParseMergeDetail(sectionsOf(mrJSON, "glab: 403 Forbidden (HTTP 403)", discussionsJSON), m, "GOG", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if d.ReviewersError == "" || len(d.Reviewers) != 0 {
		t.Fatalf("unreadable approvals: %q %+v", d.ReviewersError, d.Reviewers)
	}
	if len(d.Threads) != 4 || d.Title != "Refresh the connection" {
		t.Fatalf("the rest was not read: %+v", d)
	}
}

func TestParseMergeDetailRefusesUnreadableDiscussions(t *testing.T) {
	m, _ := MergeOf(gitlabMR)
	_, err := ParseMergeDetail(sectionsOf(mrJSON, approvalsJSON, "glab: 500 Internal Server Error (HTTP 500)"), m, "GOG", time.Now())
	var f *Failed
	if !errors.As(err, &f) || !strings.Contains(f.Words, "500 Internal Server Error") {
		t.Fatalf("unreadable discussions: %v", err)
	}
}

func TestParseMergeDetailMarksAHundredDiscussionsAsCut(t *testing.T) {
	m, _ := MergeOf(gitlabMR)
	parts := make([]string, 100)
	for i := range parts {
		parts[i] = `{"id":"d` + strconv.Itoa(i) + `","notes":[{"id":` + strconv.Itoa(i+1) + `,"body":"x","author":{"username":"a"},"system":false,"resolvable":false,"resolved":false,"created_at":"2026-12-01T10:00:00Z"}]}`
	}
	d, err := ParseMergeDetail(sectionsOf(mrJSON, approvalsJSON, "["+strings.Join(parts, ",")+"]"), m, "GOG", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !d.Cut {
		t.Fatalf("100 discussions were not marked cut")
	}
}

func TestReadMergeCapsTheAnswerOnTheMachine(t *testing.T) {
	m, _ := MergeOf(gitlabMR)
	_, err := ParseMergeDetail(strings.Repeat("x", maxAnswer), m, "GOG", time.Now())
	var f *Failed
	if !errors.As(err, &f) || !strings.Contains(f.Words, "longer than this page reads (16 MB): open it on GitLab") {
		t.Fatalf("an answer of maxAnswer bytes: %v", err)
	}
	var ran string
	runs := 0
	host := &shell.Fake{Name: "GOG", Answer: func(s string) (string, error) {
		ran = s
		runs++
		return sectionsOf(mrJSON, approvalsJSON, discussionsJSON), nil
	}}
	d, err := ReadMerge(host, gitlabMR)
	if err != nil || !d.Gitlab || runs != 1 {
		t.Fatalf("ReadMerge: %d runs, %v %+v", runs, err, d)
	}
	if !strings.Contains(ran, prstatus.MergeScript(gitlabMR)) {
		t.Fatalf("the script does not run prstatus.MergeScript:\n%s", ran)
	}
	if !strings.Contains(ran, "head -c "+strconv.Itoa(maxAnswer)) || strings.Contains(ran, "mktemp") {
		t.Fatalf("the script does not cut the answer as it streams, or makes a temp file:\n%s", ran)
	}
}

// recordedShell remembers the longest answer the machine sent back.
type recordedShell struct {
	shell.Shell
	longest int
}

func (r *recordedShell) Run(s string, timeout time.Duration) ([]byte, error) {
	out, err := r.Shell.Run(s, timeout)
	if len(out) > r.longest {
		r.longest = len(out)
	}
	return out, err
}

func requireSh(t *testing.T) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("no sh")
	}
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
}

// withGlabStandIn puts a glab stand-in at $HOME/.local/bin/glab (first on script.PATH) and looks for temp files in a
// TMPDIR of its own.
func withGlabStandIn(t *testing.T, body string) string {
	t.Helper()
	home, tmpdir := t.TempDir(), t.TempDir()
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "glab"), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("HOME", home)
	t.Setenv("TMPDIR", tmpdir)
	return tmpdir
}

func emptyDir(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) > 0 {
		names := make([]string, 0, len(entries))
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Fatalf("left behind in %s: %v", dir, names)
	}
}

func TestReadMergeBoundsTheAnswerInARealShell(t *testing.T) {
	requireSh(t)
	tmpdir := withGlabStandIn(t, `head -c 20000000 /dev/zero | tr '\0' 'x'`)
	host := &recordedShell{Shell: shell.Local{Name: "local"}}
	_, err := ReadMerge(host, gitlabMR)
	var f *Failed
	if !errors.As(err, &f) || !strings.Contains(f.Words, "longer than this page reads") {
		t.Fatalf("an oversized detail: %v", err)
	}
	if host.longest > maxAnswer {
		t.Fatalf("the machine sent %d bytes, past maxAnswer %d", host.longest, maxAnswer)
	}
	emptyDir(t, tmpdir)
}

func TestReadMergeFilesBoundsItsStreamsInARealShell(t *testing.T) {
	requireSh(t)
	tmpdir := withGlabStandIn(t, "head -c 20000000 /dev/zero | tr '\\0' 'x'\nhead -c 1000000 /dev/zero | tr '\\0' 'e' >&2\nexit 0")
	host := &recordedShell{Shell: shell.Local{Name: "local"}}
	got, err := ReadMergeFiles(host, gitlabMR)
	if err != nil {
		t.Fatalf("oversized files: %v", err)
	}
	if !got.Cut {
		t.Fatalf("an oversized diff list was not cut: %+v", got)
	}
	if host.longest > MaxFilesRead+65536+64 {
		t.Fatalf("the machine sent %d bytes", host.longest)
	}
	emptyDir(t, tmpdir)
}

func TestReadMergeFilesKeepsStderrSmallOnDisk(t *testing.T) {
	requireSh(t)
	tmpdir := withGlabStandIn(t, "trap '' PIPE\nhead -c 1000000 /dev/zero | tr '\\0' 'e' >&2\nsleep 2")
	done := make(chan error, 1)
	go func() {
		_, err := ReadMergeFiles(shell.Local{Name: "local"}, gitlabMR)
		done <- err
	}()
	deadline := time.After(15 * time.Second)
	for {
		select {
		case <-done:
			emptyDir(t, tmpdir)
			return
		case <-deadline:
			t.Fatal("the stand-in did not finish")
		case <-time.After(100 * time.Millisecond):
			entries, _ := os.ReadDir(tmpdir)
			for _, e := range entries {
				if info, err := e.Info(); err == nil && info.Size() > 65536 {
					t.Fatalf("%s holds %d bytes on the machine's disk", e.Name(), info.Size())
				}
			}
		}
	}
}

func TestReadMergeFilesReportsAFailedPageAsAnError(t *testing.T) {
	requireSh(t)
	page := `[{"old_path":"a.go","new_path":"a.go","new_file":false,"renamed_file":false,"deleted_file":false,"diff":"@@ -1 +1 @@\n-x\n+y","too_large":false,"collapsed":false}]`
	tmpdir := withGlabStandIn(t, "printf '%s' '"+page+"'\nprintf 'glab: 500 Internal Server Error\\n' >&2\nexit 1")
	_, err := ReadMergeFiles(shell.Local{Name: "local"}, gitlabMR)
	var f *Failed
	if !errors.As(err, &f) || !strings.Contains(f.Words, "500 Internal Server Error") {
		t.Fatalf("a failed page: %v", err)
	}
	emptyDir(t, tmpdir)
}

func TestReadMergeFilesCleansUpAfterATimeout(t *testing.T) {
	requireSh(t)
	tmpdir := withGlabStandIn(t, "printf '[]'\nsleep 30")
	old := Timeout
	Timeout = time.Second
	defer func() { Timeout = old }()
	if _, err := ReadMergeFiles(shell.Local{Name: "local"}, gitlabMR); err == nil {
		t.Fatal("a timed-out diff read returned no error")
	}
	deadline := time.Now().Add(3 * time.Second)
	for {
		entries, _ := os.ReadDir(tmpdir)
		if len(entries) == 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("left behind: %v", entries)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestReadMergeFilesOverAFake(t *testing.T) {
	filesFake := func(out, errText string, code int) *shell.Fake {
		return &shell.Fake{Name: "GOG", Answer: func(string) (string, error) {
			if code == 0 {
				return answerOf(out, errText, code), nil
			}
			return answerOf(out, errText, code), &shell.ExitError{Code: code, Stderr: errText}
		}}
	}
	added := `{"old_path":"src/New.php","new_path":"src/New.php","new_file":true,"renamed_file":false,"deleted_file":false,"diff":"@@ -0,0 +1,2 @@\n+one\n+++x\n\\ No newline at end of file","too_large":false,"collapsed":false}`
	removed := `{"old_path":"src/Gone.php","new_path":"src/Gone.php","new_file":false,"renamed_file":false,"deleted_file":true,"diff":"@@ -1 +0,0 @@\n-old","too_large":false,"collapsed":false}`
	renamed := `{"old_path":"src/Old.php","new_path":"src/Renamed.php","new_file":false,"renamed_file":true,"deleted_file":false,"diff":"@@ -1 +1 @@\n-a\n+b","too_large":false,"collapsed":false}`
	large := `{"old_path":"big.bin","new_path":"big.bin","new_file":false,"renamed_file":false,"deleted_file":false,"diff":"@@ -1 +1 @@\n-a\n+b","too_large":true,"collapsed":false}`
	page1 := "[" + added + "," + removed + "]"
	page2 := "[" + renamed + "," + large + "]"
	merged := "[" + added + "," + removed + "," + renamed + "," + large + "]"

	one, err := ReadMergeFiles(filesFake(merged, "", 0), gitlabMR)
	if err != nil {
		t.Fatal(err)
	}
	pages, err := ReadMergeFiles(filesFake(page1+page2, "", 0), gitlabMR)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(one, pages) {
		t.Fatalf("one merged array and two pages differ:\n%+v\n%+v", one.Files, pages.Files)
	}
	if len(one.Files) != 4 || one.Cut {
		t.Fatalf("files: %+v", one)
	}
	byPath := map[string]File{}
	for _, f := range one.Files {
		byPath[f.Path] = f
	}
	if f := byPath["src/New.php"]; f.Status != "added" {
		t.Fatalf("added: %+v", f)
	}
	if f := byPath["src/New.php"]; f.Additions != 2 || f.Deletions != 0 {
		t.Fatalf("added counts (a +++x content line and a \\ line): +%d -%d", f.Additions, f.Deletions)
	}
	if f := one.Files[1]; f.Path != "src/Gone.php" || f.Status != "removed" || f.Additions != 0 || f.Deletions != 1 {
		t.Fatalf("removed: %+v", f)
	}
	if f := one.Files[2]; f.Path != "src/Renamed.php" || f.Previous != "src/Old.php" || f.Status != "renamed" || f.Additions != 1 || f.Deletions != 1 {
		t.Fatalf("renamed: %+v", f)
	}
	if f := one.Files[3]; f.Path != "big.bin" || !f.NoPatch || f.Patch != "" {
		t.Fatalf("too large: %+v", f)
	}

	if _, err := ReadMergeFiles(filesFake(page1, "glab: 500 Internal Server Error", 1), gitlabMR); err == nil {
		t.Fatal("a failed page after one arrived was not an error")
	} else {
		var f *Failed
		if !errors.As(err, &f) || !strings.Contains(f.Words, "500 Internal Server Error") {
			t.Fatalf("a failed page: %v", err)
		}
	}
	if _, err := ReadMergeFiles(filesFake("", "glab: 401 Unauthorized (HTTP 401)", 1), gitlabMR); err == nil {
		t.Fatal("401 was not an error")
	} else if p, ok := AsProblem(err); !ok || p.Kind != "signed-out" || p.Tool != "glab" {
		t.Fatalf("401: %v", err)
	}
	if _, err := ReadMergeFiles(filesFake("not json", "", 0), gitlabMR); err == nil {
		t.Fatal("malformed stdout was not an error")
	} else if _, ok := err.(*Failed); !ok {
		t.Fatalf("malformed stdout: %v", err)
	}
	empty, err := ReadMergeFiles(filesFake("[]", "", 0), gitlabMR)
	if err != nil || len(empty.Files) != 0 || empty.Cut {
		t.Fatalf("empty list: %+v %v", empty, err)
	}
	if _, err := ReadMergeFiles(&shell.Fake{Name: "GOG", Answer: func(string) (string, error) { return missingGlabMark + "\n", nil }}, gitlabMR); err == nil {
		t.Fatal("missing glab was not an error")
	} else if p, ok := AsProblem(err); !ok || p.Kind != "missing" || p.Tool != "glab" {
		t.Fatalf("missing glab: %v", err)
	}

	// a full-limit stdout is a cut even when glab died of SIGPIPE, and a cut mid-object keeps the whole files
	full := "[" + added + "]" + `[{"old_path":"b","new_path":"b"` + strings.Repeat(" ", MaxFilesRead)
	if len(full) < MaxFilesRead {
		t.Fatal("the test string is shorter than MaxFilesRead")
	}
	full = full[:MaxFilesRead]
	cut, err := ReadMergeFiles(filesFake(full, "", 141), gitlabMR)
	if err != nil || !cut.Cut || len(cut.Files) != 1 || cut.Files[0].Path != "src/New.php" {
		t.Fatalf("full-limit stdout with exit 141: %+v %v", cut, err)
	}
}

func TestMergeOfRefusesWhatIsNotAPlainMergeRequest(t *testing.T) {
	for _, address := range []string{
		"https://github.com/o/r/pull/7",
		"https://user@host/g/p/-/merge_requests/1",
		"https://gitlab.com/g/p/-/merge_requests/0",
		"https://git lab.com/g/p/-/merge_requests/1",
		"https://gitlab.com/g/p/issues/1",
	} {
		if _, err := MergeOf(address); err == nil {
			t.Errorf("%q was taken as a merge request", address)
		}
	}
	m, err := MergeOf("https://gitlab.com/group/sub/project/-/merge_requests/9")
	if err != nil || m.Host != "gitlab.com" || m.Project != "group/sub/project" || m.IID != 9 {
		t.Fatalf("MergeOf: %+v %v", m, err)
	}
}
