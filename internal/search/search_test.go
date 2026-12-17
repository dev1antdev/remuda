package search

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/transcript"
)

// rootedHost is a machine whose reader knows a folder its agent named for itself.
type rootedHost struct {
	shell.Host
	roots transcript.Roots
}

func (h rootedHost) TranscriptRoots() transcript.Roots { return h.roots }

func remoteScript(home, q, dir string, since time.Time) string {
	return remoteScriptRoots(transcript.RootsOf(home), home, q, dir, since)
}

func TestOpencodeLinesBecomeHits(t *testing.T) {
	line := "opencode" + script.US + "/p/a" + script.US + "ses_1" + script.US + "msg_1" + script.US + "assistant" + script.US + "2026-11-26T10:00:00Z" + script.US + "a snippet"
	hit, ok := opencodeHit("m", []byte(line))
	if !ok || hit.Agent != "opencode" || hit.Project != transcript.EncodePath("/p/a") || hit.Dir != "/p/a" ||
		hit.Session != "ses_1" || hit.UUID != "msg_1" || hit.Role != "assistant" || !hit.Ts.Equal(time.Date(2026, 11, 26, 10, 0, 0, 0, time.UTC)) || hit.Snippet != "a snippet" {
		t.Fatalf("hit %+v, %v", hit, ok)
	}
	if _, ok := opencodeHit("m", []byte("opencode nope")); ok {
		t.Error("a line that is no opencode hit was read as one")
	}
}

func TestScanNewestFirstWithFilters(t *testing.T) {
	projects := t.TempDir()
	write := func(rel, body string, mod time.Time) {
		p := filepath.Join(projects, rel)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		_ = os.WriteFile(p, []byte(body), 0o644)
		_ = os.Chtimes(p, mod, mod)
	}
	rec := func(uuid, cwd, ts, text string) string {
		return `{"type":"user","uuid":"` + uuid + `","cwd":"` + cwd + `","timestamp":"` + ts + `","message":{"role":"user","content":"` + text + `"}}` + "\n"
	}
	old := time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)
	fresh := time.Date(2026, 10, 7, 0, 0, 0, 0, time.UTC)
	write("-p-a/old.jsonl", rec("o1", "/p/a", "2026-09-01T00:00:00Z", "Needle in September"), old)
	write("-p-a/new.jsonl", rec("n1", "/p/a", "2026-10-07T00:00:00Z", "needle in October")+rec("n2", "/p/a", "2026-10-07T00:01:00Z", "no match")+`{"type":"user","uuid":"n3","cwd":"/p/a","message":{"role":"user","content":[{"type":"tool_result","content":"needle"}]}}`+"\n", fresh)
	write("-p-b/b.jsonl", rec("b1", "/p/b/sub", "2026-10-06T00:00:00Z", "NEEDLE elsewhere, after a cd"), fresh.Add(-time.Hour))
	write("-p-b/b/subagents/agent-1.jsonl", rec("s1", "/p/b", "2026-10-06T00:00:00Z", "needle in a subagent"), fresh)
	write("-p-c/c.jsonl", rec("c1", "/p/c", "2026-10-07T01:00:00Z", "needle in a record far too long "+strings.Repeat("x", lineCap)), fresh)

	var b strings.Builder
	if err := Scan(projects, "needle", "", time.Time{}, 10, &b); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(b.String()), "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], "./-p-a/new.jsonl:") || !strings.HasPrefix(lines[1], "./-p-b/b.jsonl:") || !strings.HasPrefix(lines[2], "./-p-a/old.jsonl:") {
		t.Fatalf("got %q", lines)
	}
	b.Reset()
	_ = Scan(projects, "needle", "/p/b", time.Time{}, 10, &b)
	if n := strings.Count(b.String(), "\n"); n != 1 || !strings.Contains(b.String(), "b1") {
		t.Fatalf("dir filter: %q", b.String())
	}
	if projectOf("./-p-b/b.jsonl") != "-p-b" || projectOf("x") != "" {
		t.Fatal("projectOf")
	}
	b.Reset()
	_ = Scan(projects, "needle", "", time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC), 10, &b)
	if n := strings.Count(b.String(), "\n"); n != 2 {
		t.Fatalf("since filter: %q", b.String())
	}
	b.Reset()
	_ = Scan(projects, "needle", "", time.Time{}, 1, &b)
	if n := strings.Count(b.String(), "\n"); n != 1 || !strings.Contains(b.String(), "n1") {
		t.Fatalf("limit: %q", b.String())
	}
}

func TestScriptQuotesAndSpellings(t *testing.T) {
	s := remoteScript("/Users/me", `say "hi"`, "", time.Time{})
	if !strings.Contains(s, `-e 'say \"hi\"'`) {
		t.Fatalf("the JSON form is missing: %s", s)
	}
	if !strings.Contains(s, `-e 'SAY \"HI\"'`) || !strings.Contains(s, `-e 'Say \"hi\"'`) {
		t.Fatalf("spellings: %s", s)
	}
	want := `if [ -x '/Users/me/.local/bin/remuda' ] && [ "$('/Users/me/.local/bin/remuda' -version 2>/dev/null)" = 'remuda dev' ] && '/Users/me/.local/bin/remuda' search -q 'say "hi"' -limit 400; then exit 0; fi; cd '/Users/me/.claude/projects'`
	if !strings.HasPrefix(s, want) {
		t.Fatalf("prefix:\n%s\nwant\n%s", s, want)
	}
	if n := strings.Count(remoteScript("/h", "123", "", time.Time{}), "-e "); n != 1 {
		t.Fatalf("%d patterns for digits", n)
	}
	if !strings.Contains(remoteScript("/h", "<b>&", "", time.Time{}), `-e '<b>&'`) {
		t.Fatalf("html escaped: %s", remoteScript("/h", "<b>&", "", time.Time{}))
	}
	if !strings.Contains(remoteScript("/h", "it's", "", time.Time{}), `'it'\''s'`) {
		t.Fatalf("shell quote: %s", remoteScript("/h", "it's", "", time.Time{}))
	}
	if s := remoteScript("/h", "x", "/p/q", time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)); !strings.Contains(s, " -dir '/p/q' -since '2026-10-01T00:00:00Z'") {
		t.Fatalf("filters: %s", s)
	}
	roots := transcript.RootsOf("/h")
	roots[transcript.Claude] = append(roots[transcript.Claude], "/h/profile/projects")
	if s := remoteScriptRoots(roots, "/h", "x", "", time.Time{}); !strings.Contains(s, " -root 'claude=/h/profile/projects'") {
		t.Fatalf("a root an agent named for itself: %s", s)
	}
	if capitalized("вику") != "Вику" {
		t.Fatalf("capitalized %q", capitalized("вику"))
	}
}

// TestSearchLooksInASessionFolderAnAgentNamed: a Claude Code under CLAUDE_CONFIG_DIR writes its projects elsewhere;
// the machine's reader's roots, handed to the scan, make the search look there too.
func TestSearchLooksInASessionFolderAnAgentNamed(t *testing.T) {
	home := t.TempDir()
	own := filepath.Join(home, "profile")
	projects := filepath.Join(own, "projects", "-work-app")
	if err := os.MkdirAll(projects, 0o755); err != nil {
		t.Fatal(err)
	}
	line := `{"type":"user","message":{"role":"user","content":"a needle of its own folder"}}`
	if err := os.WriteFile(filepath.Join(projects, "4c9d6f0e-1111-4222-8333-944455556666.jsonl"), []byte(line+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	roots := transcript.RootsOf(home)
	roots[transcript.Claude] = append(roots[transcript.Claude], filepath.Join(own, "projects"))
	host := rootedHost{Host: shell.Local{Name: "local"}, roots: roots}
	result := Search("", []shell.Host{host}, "needle of its own folder", "", time.Time{})
	if len(result.Hits) != 1 || !strings.Contains(result.Hits[0].Snippet, "needle of its own folder") {
		t.Fatalf("the folder the agent named is not searched: %+v", result)
	}
}

func TestALimitKeepsTheNewestHitsOfOneSession(t *testing.T) {
	projects := t.TempDir()
	rec := func(uuid, ts string) string {
		return `{"type":"user","uuid":"` + uuid + `","cwd":"/p/a","timestamp":"` + ts + `","message":{"role":"user","content":"needle ` + uuid + `"}}` + "\n"
	}
	body := rec("early", "2026-10-01T00:00:00Z") + rec("middle", "2026-10-02T00:00:00Z") + rec("late", "2026-10-03T00:00:00Z")
	p := filepath.Join(projects, "-p-a", "one.jsonl")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	var b strings.Builder
	if err := Scan(projects, "needle", "", time.Time{}, 1, &b); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.String(), "late") || strings.Contains(b.String(), "early ") {
		t.Fatalf("the oldest hit was kept: %q", b.String())
	}
}
