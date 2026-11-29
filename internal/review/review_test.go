package review

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

func TestStaleBadgeDoesNotOverwriteAMovedBaseline(t *testing.T) {
	store := New(t.TempDir())
	storeKey := key("local", "/x")
	store.setBadge(storeKey, Baseline{}, Badge{Changed: 3, Fresh: 2})
	if badge, _ := store.Badge("local", "/x"); badge.Fresh != 2 {
		t.Fatalf("got %+v", badge)
	}
	store.mu.Lock()
	store.baselines[storeKey] = Baseline{At: time.Now(), Blobs: map[string]string{}}
	store.badges[storeKey] = Badge{}
	store.mu.Unlock()
	store.setBadge(storeKey, Baseline{}, Badge{Changed: 3, Fresh: 2})
	if badge, _ := store.Badge("local", "/x"); badge.Fresh != 0 || badge.Changed != 0 {
		t.Fatalf("a stale count came back: %+v", badge)
	}
}

func scratchCheckout(t *testing.T) (dir string, git func(args ...string) string, write func(name, body string)) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	dir = t.TempDir()
	git = func(args ...string) string {
		cmd := exec.Command("git", append([]string{"-c", "user.email=t@t", "-c", "user.name=t"}, args...)...)
		cmd.Dir = dir
		output, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, output)
		}
		return strings.TrimSpace(string(output))
	}
	write = func(name, body string) { _ = os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644) }
	git("init", "-q")
	return dir, git, write
}

func TestSeenCoversEveryKindOfChange(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("a.txt", "a")
	write("b.txt", "b")
	write("c d.txt", "c")
	write("r.txt", "r")
	git("add", "-A")
	git("commit", "-qm", "init")
	write("a.txt", "a2")
	_ = os.Remove(filepath.Join(dir, "b.txt"))
	write("c d.txt", "c2")
	git("mv", "r.txt", "renamed.txt")
	write("new.txt", "n")

	machine := shell.Local{Name: "local"}
	store := New(t.TempDir())
	summary := store.Summary(machine, dir)
	if summary.Error != "" || len(summary.Files) != 6 || summary.Fresh != 6 {
		t.Fatalf("before: %+v", summary)
	}
	if _, err := store.MarkSeen(machine, dir, ""); err != nil {
		t.Fatal(err)
	}
	summary = store.Summary(machine, dir)
	if len(summary.Files) != 6 || summary.Fresh != 0 {
		t.Fatalf("after seen: fresh %d of %d: %+v", summary.Fresh, len(summary.Files), summary.Files)
	}
	if badge, _ := store.Badge("local", dir); badge.Fresh != 0 || badge.Changed != 6 {
		t.Fatalf("badge %+v", badge)
	}
	write("c d.txt", "c3")
	summary = store.Summary(machine, dir)
	if summary.Fresh != 1 || !summary.Files[0].Fresh || summary.Files[0].Path != "c d.txt" {
		t.Fatalf("after an edit: %+v", summary.Files)
	}
	store.Badges(machine, []string{dir})
	if badge, _ := store.Badge("local", dir); badge.Fresh != 1 || badge.Changed != 6 {
		t.Fatalf("badge after an edit %+v", badge)
	}
}

func TestAMergeBringsNoFilesOfItsOwn(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("a.txt", "a\n")
	git("add", "-A")
	git("commit", "-qm", "init")
	machine := shell.Local{Name: "local"}
	store := New(t.TempDir())
	if _, err := store.MarkSeen(machine, dir, VerdictApproved); err != nil {
		t.Fatal(err)
	}
	trunk := git("rev-parse", "--abbrev-ref", "HEAD")
	git("checkout", "-q", "-b", "staging")
	for i := 0; i < 100; i++ {
		write(fmt.Sprintf("s%03d.txt", i), "s\n")
	}
	git("add", "-A")
	git("commit", "-qm", "a hundred files")
	write("s000.txt", "s2\n")
	git("commit", "-qam", "one more on staging")
	git("checkout", "-q", trunk)
	write("own.txt", "o\n")
	git("add", "-A")
	git("commit", "-qm", "own work")
	git("merge", "-q", "--no-edit", "staging")
	write("own.txt", "o2\n")

	summary := store.Summary(machine, dir)
	if summary.Error != "" {
		t.Fatal(summary.Error)
	}
	if len(summary.Files) != 1 || summary.Files[0].Path != "own.txt" || !summary.Files[0].Fresh || summary.Fresh != 1 {
		t.Fatalf("files: %+v", summary.Files)
	}
	if len(summary.Commits) != 2 || !strings.HasPrefix(summary.Commits[0].Subject, "Merge branch 'staging'") || summary.Commits[1].Subject != "own work" || summary.Commits[0].Seen || summary.Commits[1].Seen {
		t.Fatalf("commits: %+v", summary.Commits)
	}
	if summary.Baseline == nil || summary.Baseline.Verdict != VerdictApproved {
		t.Fatalf("baseline: %+v", summary.Baseline)
	}
	diff, _, err := store.Diff(machine, dir, "own.txt")
	if err != nil || !strings.Contains(diff, "-o\n+o2\n") {
		t.Fatalf("diff: %v\n%s", err, diff)
	}
	store.Badges(machine, []string{dir})
	if badge, _ := store.Badge("local", dir); badge.Changed != 1 || badge.Fresh != 1 {
		t.Fatalf("badge %+v", badge)
	}

	if _, err := store.MarkSeen(machine, dir, VerdictChanges); err != nil {
		t.Fatal(err)
	}
	git("commit", "-qam", "committed as reviewed")
	summary = store.Summary(machine, dir)
	if len(summary.Files) != 0 || len(summary.Commits) != 1 || !summary.Commits[0].Seen || summary.Baseline.Verdict != VerdictChanges {
		t.Fatalf("after the commit: files %+v commits %+v baseline %+v", summary.Files, summary.Commits, summary.Baseline)
	}
	if _, err := store.MarkSeen(machine, dir, "lgtm"); err == nil {
		t.Fatal("an unknown verdict was taken")
	}
}

func TestACommitOfAReviewedDeletionIsSeen(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("a.txt", "a")
	write("b.txt", "b")
	git("add", "-A")
	git("commit", "-qm", "init")
	_ = os.Remove(filepath.Join(dir, "b.txt"))
	write("a.txt", "a2")
	machine := shell.Local{Name: "local"}
	store := New(t.TempDir())
	if _, err := store.MarkSeen(machine, dir, ""); err != nil {
		t.Fatal(err)
	}
	git("commit", "-qam", "the reviewed work")
	summary := store.Summary(machine, dir)
	if summary.Error != "" || len(summary.Commits) != 1 || !summary.Commits[0].Seen {
		t.Fatalf("a commit of exactly the reviewed work, a deletion among it: %+v %s", summary.Commits, summary.Error)
	}
}

func TestBadgesReadTheBranch(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("a.txt", "a")
	git("add", "-A")
	git("commit", "-qm", "init")
	git("checkout", "-qb", "feature/sidebar")
	plain := t.TempDir()

	machine := shell.Local{Name: "local"}
	store := New(t.TempDir())
	store.Badges(machine, []string{dir, plain})
	if branch := store.Branch("local", dir); branch != "feature/sidebar" {
		t.Fatalf("branch = %q, want feature/sidebar", branch)
	}
	if branch := store.Branch("local", plain); branch != "" {
		t.Fatalf("a folder outside git has branch %q", branch)
	}
	if root := store.Root("local", dir); root != dir {
		t.Fatalf("root = %q, want the checkout itself %q", root, dir)
	}
	linked := filepath.Join(t.TempDir(), "linked")
	git("worktree", "add", "-q", "-b", "side", linked)
	store.Badges(machine, []string{linked})
	// git names a linked worktree's repository by its real path (the temp dir sits behind /var → /private/var here)
	if root, want := store.Root("local", linked), realPath(t, dir); realPath(t, root) != want {
		t.Fatalf("a linked worktree's root = %q, want its repository's folder %q", root, want)
	}

	git("checkout", "-q", "--detach")
	store.Badges(machine, []string{dir})
	if branch, short := store.Branch("local", dir), git("rev-parse", "--short", "HEAD"); branch != short {
		t.Fatalf("detached: branch = %q, want the short hash %q", branch, short)
	}
	store.Summary(machine, dir)
	if branch, short := store.Branch("local", dir), git("rev-parse", "--short", "HEAD"); branch != short {
		t.Fatalf("detached, after a look at the Changes lens: branch = %q, want the short hash %q", branch, short)
	}

	write("a.txt", "a2")
	store.Badges(machine, []string{dir})
	if badge, ok := store.Badge("local", dir); !ok || badge.Changed != 1 {
		t.Fatalf("badge before the repository goes: %+v", badge)
	}
	_ = os.RemoveAll(filepath.Join(dir, ".git"))
	store.Badges(machine, []string{dir})
	if badge, ok := store.Badge("local", dir); ok && badge.Changed != 0 {
		t.Fatalf("a folder that stopped being a repository keeps its badge %+v", badge)
	}
	if branch := store.Branch("local", dir); branch != "" {
		t.Fatalf("a folder that stopped being a repository keeps branch %q", branch)
	}
	if root := store.Root("local", dir); root != "" {
		t.Fatalf("a folder that stopped being a repository keeps root %q", root)
	}
}

func realPath(t *testing.T, p string) string {
	t.Helper()
	real, err := filepath.EvalSymlinks(p)
	if err != nil {
		t.Fatal(err)
	}
	return real
}
func TestAnUntrackedNameWithAQuoteIsOneFileAndItsBlob(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("plain.txt", "one\n")
	git("add", "plain.txt")
	git("commit", "-qm", "one")
	write(`q"uote.txt`, "two\n")
	summary := New(t.TempDir()).Summary(shell.Local{Name: "local"}, dir)
	paths := []string{}
	for _, file := range summary.Files {
		paths = append(paths, file.Path)
	}
	if len(paths) != 1 || paths[0] != `q"uote.txt` || !summary.Files[0].Untracked {
		t.Fatalf("the untracked file: %q %+v", paths, summary.Files)
	}
	if _, err := os.Stat(filepath.Join(dir, `q"uote.txt`)); err != nil {
		t.Fatal(err)
	}
	_, blobs, err := Snapshot(shell.Local{Name: "local"}, dir)
	if err != nil {
		t.Fatal(err)
	}
	if hash := blobs[`q"uote.txt`]; hash == "" || hash == "gone" {
		t.Fatalf("its blob: %q in %v", hash, blobs)
	}
}

func TestADiffPastTheReadSaysItWasCut(t *testing.T) {
	if text, truncated := cut(strings.Repeat("x", maxDiff)); truncated || len(text) != maxDiff {
		t.Fatalf("a diff at the bound: %d %v", len(text), truncated)
	}
	if text, truncated := cut(strings.Repeat("x", maxDiff+1)); !truncated || len(text) != maxDiff {
		t.Fatalf("a diff past it: %d %v", len(text), truncated)
	}
}

func TestABigFileIsFingerprintedBySizeAndTimeNotHashed(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("plain.txt", "one\n")
	git("add", "plain.txt")
	git("commit", "-qm", "one")
	big := make([]byte, maxHash+1024)
	for i := range big {
		big[i] = 'x'
	}
	if err := os.WriteFile(filepath.Join(dir, "data.bin"), big, 0o644); err != nil {
		t.Fatal(err)
	}
	_, blobs, err := Snapshot(shell.Local{Name: "local"}, dir)
	if err != nil {
		t.Fatal(err)
	}
	fingerprint := blobs["data.bin"]
	if !strings.HasPrefix(fingerprint, "size:") || len(fingerprint) < len("size:")+3 {
		t.Fatalf("a big file's fingerprint %q", fingerprint)
	}
	if len(fingerprint) > 80 {
		t.Fatalf("a fingerprint that is a hash-sized read: %q", fingerprint)
	}
}

// TestEveryUncommittedFileGetsItsOwnBlobInOneBatch is AC-003: a name with a space, a leading dash, a quote and a
// leading quote each reach git as the very file they name, whatever their order in the batch.
func TestEveryUncommittedFileGetsItsOwnBlobInOneBatch(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	write("tracked.txt", "one\n")
	git("add", "tracked.txt")
	git("commit", "-qm", "one")
	write("tracked.txt", "two\n")
	names := []string{"a b.txt", "-dash", `q"uote.txt`, `"lead.txt`}
	for _, name := range names {
		write(name, name+"\n")
	}
	if _, err := os.Stat(filepath.Join(dir, "-dash")); err != nil {
		t.Fatal(err)
	}
	big := make([]byte, maxHash+1024)
	for i := range big {
		big[i] = 'x'
	}
	if err := os.WriteFile(filepath.Join(dir, "big.bin"), big, 0o644); err != nil {
		t.Fatal(err)
	}
	_, blobs, err := Snapshot(shell.Local{Name: "local"}, dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range append([]string{"tracked.txt"}, names...) {
		if want := strings.TrimSpace(git("hash-object", "--", name)); blobs[name] != want {
			t.Errorf("%s: %q, want %q", name, blobs[name], want)
		}
	}
	if fingerprint := blobs["big.bin"]; !strings.HasPrefix(fingerprint, "size:"+strconv.Itoa(len(big))+":") {
		t.Errorf("a file over maxHash: %q", fingerprint)
	}
}

// TestASubfolderWorkspaceHashesItsOwnFilesAndTheirAttributes is AC-003: git reads the batch from the repository's top,
// so a subfolder's file of the same name as the top's is its own, and a path-specific attribute rule still applies.
func TestASubfolderWorkspaceHashesItsOwnFilesAndTheirAttributes(t *testing.T) {
	dir, git, write := scratchCheckout(t)
	if err := os.MkdirAll(filepath.Join(dir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	write(".gitattributes", "sub/*.txt text eol=lf\n")
	write("settings.json", "top\n")
	write("sub/settings.json", "nested\n")
	write("sub/crlf.txt", "a\r\nb\r\n")
	git("add", "-A")
	git("commit", "-qm", "init")
	write("sub/settings.json", "nested changed\n")
	write("sub/crlf.txt", "a\r\nB\r\n")
	sub := filepath.Join(dir, "sub")
	local := shell.Local{Name: "local"}
	_, blobs, err := Snapshot(local, sub)
	if err != nil {
		t.Fatal(err)
	}
	if want := strings.TrimSpace(git("hash-object", "--", "sub/settings.json")); blobs["settings.json"] != want {
		t.Errorf("the subfolder's settings.json: %q, want %q", blobs["settings.json"], want)
	}
	git("add", "sub/crlf.txt")
	staged := strings.Fields(git("ls-files", "-s", "sub/crlf.txt"))[1]
	if blobs["crlf.txt"] != staged {
		t.Errorf("a CRLF file under eol=lf: %q, but git add stages %q", blobs["crlf.txt"], staged)
	}
	// a look marks the subfolder's own blob: changing it after is fresh, the top's file untouched
	store := New(t.TempDir())
	if _, err := store.MarkSeen(local, sub, ""); err != nil {
		t.Fatal(err)
	}
	write("sub/settings.json", "nested again\n")
	summary := store.Summary(local, sub)
	found := false
	for _, file := range summary.Files {
		if file.Path == "settings.json" {
			found = true
			if !file.Fresh {
				t.Errorf("a file changed after the look: %+v", file)
			}
		}
	}
	if !found {
		t.Fatalf("the changed file is not listed: %+v", summary.Files)
	}
}

// TestAnUnreadableFileCostsOnlyItself is AC-001: git stops at the first path it cannot open, and the batch goes on
// from the next, so every other file keeps the blob git hash-object gives it.
func TestAnUnreadableFileCostsOnlyItself(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("chmod cannot make a file unreadable here")
	}
	if os.Geteuid() == 0 {
		t.Skip("root reads a 000 file")
	}
	dir, git, write := scratchCheckout(t)
	names := []string{"m1.txt", "m2.txt", "m3.txt", "m4.txt"}
	for _, name := range names {
		write(name, name+"\n")
	}
	if err := os.Chmod(filepath.Join(dir, "m2.txt"), 0); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(filepath.Join(dir, "m2.txt"), 0o644)
	_, blobs, err := Snapshot(shell.Local{Name: "local"}, dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, listed := blobs["m2.txt"]; listed {
		t.Errorf("an unreadable file got a blob: %v", blobs)
	}
	for _, name := range []string{"m1.txt", "m3.txt", "m4.txt"} {
		if want := strings.TrimSpace(git("hash-object", "--", name)); blobs[name] != want {
			t.Errorf("%s after an unreadable file: %q, want %q", name, blobs[name], want)
		}
	}
}

// TestTheBlobsAreHashedOncePerFolder is AC-002: a folder of many files costs one git for the blobs, and one more for
// every file git stops on.
func TestTheBlobsAreHashedOncePerFolder(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the shim is a shell script")
	}
	dir, _, write := scratchCheckout(t)
	for i := 0; i < 50; i++ {
		write(fmt.Sprintf("f%02d.txt", i), "x\n")
	}
	realGit, err := exec.LookPath("git")
	if err != nil {
		t.Skip("no git")
	}
	shim := t.TempDir()
	log := filepath.Join(t.TempDir(), "calls")
	entry := "#!/bin/sh\ncase \"$*\" in *hash-object*) printf '%s\\n' \"$*\" >> " + script.Quote(log) + " ;; esac\nexec " + script.Quote(realGit) + " \"$@\"\n"
	if err := os.WriteFile(filepath.Join(shim, "git"), []byte(entry), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", shim+string(os.PathListSeparator)+os.Getenv("PATH"))
	hashes := func() int {
		data, _ := os.ReadFile(log)
		return strings.Count(string(data), "hash-object")
	}
	local := shell.Local{Name: "local"}
	if _, _, err := Snapshot(local, dir); err != nil {
		t.Fatal(err)
	}
	if calls := hashes(); calls != 1 {
		t.Fatalf("50 files cost %d git hash-object calls, want 1", calls)
	}
	if summary := New(t.TempDir()).Summary(local, dir); summary.Error != "" {
		t.Fatal(summary.Error)
	}
	if calls := hashes(); calls != 2 {
		t.Fatalf("the summary cost %d calls more, want 1", calls-1)
	}
	if os.Geteuid() != 0 {
		if err := os.Chmod(filepath.Join(dir, "f25.txt"), 0); err != nil {
			t.Fatal(err)
		}
		defer os.Chmod(filepath.Join(dir, "f25.txt"), 0o644)
		before := hashes()
		if _, _, err := Snapshot(local, dir); err != nil {
			t.Fatal(err)
		}
		if calls := hashes() - before; calls > 2 {
			t.Fatalf("one unreadable file cost %d calls, want at most 2", calls)
		}
	}
}
