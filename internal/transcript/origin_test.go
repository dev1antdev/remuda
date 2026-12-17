package transcript

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

func TestOriginWalksBackContinuedInRecordsOnly(t *testing.T) {
	old, next := continuedSession(t)
	reader := NewReader(shell.Local{})
	if got, ok := reader.Origin(next); !ok || got != old {
		t.Fatalf("Origin(newer) = %q, %v; want the old file", got, ok)
	}
	if got, ok := reader.Origin(old); !ok || got != old {
		t.Fatalf("Origin(old) = %q, %v; want itself", got, ok)
	}
	lone := writeSession(t, t.TempDir(), "44444444-4444-4444-8444-444444444444", time.Now(),
		`{"parentUuid":null,"type":"user","uuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"hi"}}`)
	if got, ok := NewReader(shell.Local{}).Origin(lone); !ok || got != lone {
		t.Fatalf("Origin(lone) = %q, %v; want itself", got, ok)
	}
}

func TestOriginIgnoresAParentUuidLinkWithoutARecord(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().Truncate(time.Second)
	old := writeSession(t, dir, oldID, now.Add(-2*time.Minute),
		`{"parentUuid":null,"type":"user","uuid":"u1","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"build it"}}`,
		`{"parentUuid":"u1","type":"assistant","uuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","timestamp":"2026-10-06T20:00:05Z","message":{"role":"assistant","content":[{"type":"text","text":"Done."}]}}`)
	next := writeSession(t, dir, newID, now.Add(-time.Minute),
		`{"parentUuid":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1","isCompactSummary":true,"type":"user","uuid":"u2","timestamp":"2026-10-06T21:17:49Z","message":{"role":"user","content":"This session is being continued from a previous conversation."}}`)
	reader := NewReader(shell.Local{})
	if got, ok := reader.Origin(next); !ok || got != next {
		t.Fatalf("Origin(parent-link only) = %q, %v; want itself, the record alone is proof", got, ok)
	}
	if got := reader.Predecessor(next); got != old {
		t.Fatalf("Predecessor is unchanged: %q, want %q", got, old)
	}
}

func TestOriginNeverJoinsAForkEvenWhenItsSourceChangedLater(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().Truncate(time.Second)
	const (
		one   = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"
		tail  = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1"
		bLine = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1"
		fLine = "ffffffff-ffff-4fff-8fff-fffffffffff1"
	)
	source := writeSession(t, dir, newID, now.Add(-2*time.Minute),
		`{"parentUuid":"`+one+`","isCompactSummary":true,"type":"user","uuid":"`+tail+`","timestamp":"2026-10-06T21:17:49Z","message":{"role":"user","content":"This session is being continued."}}`,
		`{"parentUuid":"`+tail+`","type":"assistant","uuid":"`+bLine+`","timestamp":"2026-10-06T21:18:00Z","message":{"role":"assistant","content":[{"type":"text","text":"Carrying on."}]}}`)
	fork := writeSession(t, dir, "33333333-3333-4333-8333-333333333333", now.Add(-time.Minute),
		`{"parentUuid":"`+one+`","isCompactSummary":true,"type":"user","uuid":"`+tail+`","timestamp":"2026-10-06T21:17:49Z","message":{"role":"user","content":"This session is being continued."}}`,
		`{"parentUuid":"`+tail+`","type":"assistant","uuid":"`+bLine+`","timestamp":"2026-10-06T21:18:00Z","message":{"role":"assistant","content":[{"type":"text","text":"Carrying on."}]}}`,
		`{"parentUuid":"`+bLine+`","type":"user","uuid":"`+fLine+`","timestamp":"2026-10-06T21:19:00Z","message":{"role":"user","content":"and now another way"}}`)
	// the source is written again after the fork: its modification time is now the newer one
	later := now.Add(time.Minute)
	if err := os.Chtimes(source, later, later); err != nil {
		t.Fatal(err)
	}
	if got := Continuation(source); got == fork {
		t.Fatalf("Continuation(source) = the fork %q: the fixture no longer exercises the fork heuristic", filepath.Base(got))
	}
	reader := NewReader(shell.Local{})
	if got, ok := reader.Origin(source); !ok || got != source {
		t.Fatalf("Origin(source) = %q, %v; want itself", got, ok)
	}
	if got, ok := reader.Origin(fork); !ok || got != fork {
		t.Fatalf("Origin(fork) = %q, %v; want itself", got, ok)
	}
}

func TestRecordedPredecessorScriptMatchesTheGoRule(t *testing.T) {
	old, next := continuedSession(t)
	if got := runScript(t, RecordedPredecessorScript(script.Quote(next))); got != old {
		t.Fatalf("recorded predecessor script on the newer file printed %q, want %q", got, old)
	}
	if got := runScript(t, RecordedPredecessorScript(script.Quote(old))); got != "" {
		t.Fatalf("recorded predecessor script on the old file printed %q, want nothing", got)
	}
	lone := writeSession(t, t.TempDir(), "44444444-4444-4444-8444-444444444444", time.Now(),
		`{"parentUuid":null,"type":"user","uuid":"u1","timestamp":"2026-10-06T20:00:00Z","message":{"role":"user","content":"hi"}}`)
	if got := runScript(t, RecordedPredecessorScript(script.Quote(lone))); got != "" {
		t.Fatalf("recorded predecessor script on a lone file printed %q, want nothing", got)
	}
}

func TestAnUnreadableSiblingIsNeverARoot(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads a mode-0 file anyway")
	}
	old, next := continuedSession(t)
	if err := os.Chmod(old, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(old, 0o600) })
	if got, ok := RecordedPredecessor(next); ok || got != "" {
		t.Fatalf("RecordedPredecessor with an unreadable sibling = %q, %v; want unknown", got, ok)
	}
	if got := runScript(t, RecordedPredecessorScript(script.Quote(next))); got != "?" {
		t.Fatalf("recorded predecessor script with an unreadable sibling printed %q, want ?", got)
	}
	reader := NewReader(shell.Local{})
	if got, ok := reader.Origin(next); ok || got != "" {
		t.Fatalf("Origin with an unreadable sibling = %q, %v; want unknown", got, ok)
	}
	if err := os.Chmod(old, 0o600); err != nil {
		t.Fatal(err)
	}
	if got, ok := reader.Origin(next); !ok || got != old {
		t.Fatalf("Origin once the sibling is readable = %q, %v; want %q (nothing cached from the failed scan)", got, ok, old)
	}
}

func TestSessionIDsReadBothPathSpellings(t *testing.T) {
	const sid = "11111111-1111-4111-8111-111111111111"
	if got := SessionID(`C:\Users\me\.claude\projects\x\` + sid + `.jsonl`); got != sid {
		t.Fatalf("SessionID of a Windows path = %q, want %q", got, sid)
	}
	if got := SessionID("C:/Users/me/.claude/projects/x/" + sid + ".jsonl"); got != sid {
		t.Fatalf("SessionID of a slash-spelled path = %q, want %q", got, sid)
	}
	const rollout = "rollout-2026-10-06T20-00-00-12345678-1234-4123-8123-1234567890ab.jsonl"
	if got := CodexSessionID(`C:\Users\me\.codex\sessions\2026\10\06\` + rollout); got != "12345678-1234-4123-8123-1234567890ab" {
		t.Fatalf("CodexSessionID of a Windows path = %q", got)
	}
}

func TestOriginOverAWindowsRemoteUsesTheSlashSpelling(t *testing.T) {
	const (
		dir = `C:\Users\me\.claude\projects\x`
		id  = "22222222-2222-4222-8222-222222222222"
	)
	var scripts []string
	host := &shell.Fake{Name: "win", Dir: `C:\Users\me`, Remote: true, Answer: func(line string) (string, error) {
		scripts = append(scripts, line)
		if strings.Contains(line, id+".jsonl") {
			return `C:/Users/me/.claude/projects/x/11111111-1111-4111-8111-111111111111.jsonl`, nil
		}
		return "", nil
	}}
	origin, ok := NewReader(host).Origin(dir + `\` + id + `.jsonl`)
	if !ok || origin != dir+`\11111111-1111-4111-8111-111111111111.jsonl` {
		t.Fatalf("Origin over a Windows remote = %q, %v; want the old file in the machine's own spelling", origin, ok)
	}
	for _, line := range scripts {
		if strings.Contains(line, `C:\Users`) {
			t.Fatalf("a Windows remote script got backslashes: %s", line)
		}
	}
	if got := SessionID(origin); got != "11111111-1111-4111-8111-111111111111" {
		t.Fatalf("SessionID of the origin = %q", got)
	}
}

func TestOriginOverARemoteAsksAgainAfterAFailure(t *testing.T) {
	old, next := continuedSession(t)
	failing := false
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(line string) (string, error) {
		if failing {
			return "", errors.New("ssh: the master is reconnecting")
		}
		out, err := exec.Command("sh", "-c", line).Output()
		return string(out), err
	}}
	reader := NewReader(host)
	if got, ok := reader.Origin(next); !ok || got != old {
		t.Fatalf("Origin over a remote = %q, %v; want %q", got, ok, old)
	}
	failing = true
	fresh := NewReader(host)
	if got, ok := fresh.Origin(next); ok || got != "" {
		t.Fatalf("Origin with the remote failing = %q, %v; want unknown", got, ok)
	}
	failing = false
	if got, ok := fresh.Origin(next); !ok || got != old {
		t.Fatalf("Origin once the remote answers again = %q, %v; want %q", got, ok, old)
	}
}
