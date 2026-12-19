package progress

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

func pane(id, ws string, created int64, agent, session string) coreapi.PaneInfo {
	p := coreapi.PaneInfo{PaneID: id, WorkspaceID: ws, CreatedMs: created, Agent: agent, AgentStatus: coreapi.StatusWorking}
	if session != "" {
		p.AgentSession = &coreapi.AgentSession{Agent: agent, Kind: "id", Value: session}
	}
	return p
}

func snap(panes ...coreapi.PaneInfo) *coreapi.Snapshot {
	seen := map[string]bool{}
	var spaces []coreapi.WorkspaceInfo
	for _, p := range panes {
		if !seen[p.WorkspaceID] {
			seen[p.WorkspaceID] = true
			spaces = append(spaces, coreapi.WorkspaceInfo{WorkspaceID: p.WorkspaceID, Label: p.WorkspaceID})
		}
	}
	return &coreapi.Snapshot{Workspaces: spaces, Panes: panes}
}

func clock(start time.Time) func() time.Time {
	now := start
	return func() time.Time {
		now = now.Add(time.Second)
		return now
	}
}

func TestTextIsOneLineWithinTheLimit(t *testing.T) {
	got, err := Text("  Reproduced\r\nthe bug;\trunning   tests  ")
	if err != nil || got != "Reproduced the bug; running tests" {
		t.Fatalf("normalised %q, %v", got, err)
	}
	if got, err := Text("a\n\n b"); err != nil || got != "a b" {
		t.Fatalf("blank lines: %q, %v", got, err)
	}
	if got, err := Text(""); err != nil || got != "" {
		t.Fatalf("empty: %q, %v", got, err)
	}
	if got, err := Text(strings.Repeat("ж", MaxText)); err != nil || got != strings.Repeat("ж", MaxText) {
		t.Fatalf("exactly MaxText characters: %d, %v", len([]rune(got)), err)
	}
	if _, err := Text(strings.Repeat("ж", MaxText+1)); !errors.Is(err, ErrTooLong) {
		t.Fatalf("one character more: %v", err)
	}
	for _, bad := range []string{"bell\x07", "a\u2028b", "a\u2029b", "\xff\xfe"} {
		if _, err := Text(bad); !errors.Is(err, ErrNotText) {
			t.Errorf("%q: %v, want ErrNotText", bad, err)
		}
	}
}

func TestPublishKeepsThePanesUpdateAndClearsItEmpty(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	s.now = clock(time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC))

	shell := pane("t1", "w1", 100, "", "")
	if _, err := s.Publish("local", &shell, "hi"); !errors.Is(err, ErrNoAgent) {
		t.Fatalf("a shell pane: %v", err)
	}
	if _, err := s.Publish("local", nil, "hi"); err == nil {
		t.Fatal("a missing pane was accepted")
	}
	any := pane("t9", "w1", 1, "claude", "")
	if _, err := s.Publish("", &any, "hi"); err == nil {
		t.Fatal("a missing machine was accepted")
	}

	p := pane("t2", "w1", 100, "claude", "s1")
	up, err := s.Publish("local", &p, "Reproduced the bug")
	if err != nil || up.Agent != "claude" || up.Text != "Reproduced the bug" || up.Outdated || up.At.IsZero() {
		t.Fatalf("published %+v, %v", up, err)
	}
	if got := s.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Text != "Reproduced the bug" {
		t.Fatalf("Of: %+v", got)
	}

	// the same text again changes nothing: no new write, no new moment
	calls := 0
	s.now = func() time.Time { calls++; return time.Date(2026, 12, 16, 11, 0, 0, 0, time.UTC) }
	same, err := s.Publish("local", &p, "Reproduced the bug")
	if err != nil || !same.At.Equal(up.At) || calls != 0 {
		t.Fatalf("same text: %+v, %v (clock calls %d)", same, err, calls)
	}

	cleared, err := s.Publish("local", &p, "  \n ")
	if err != nil || cleared.Text != "" || cleared.Pane != "t2" {
		t.Fatalf("cleared %+v, %v", cleared, err)
	}
	if got := s.Of("local", snap(p), "w1"); len(got) != 0 {
		t.Fatalf("Of after clearing: %+v", got)
	}
	if _, err := s.Publish("local", &p, ""); err != nil {
		t.Fatalf("clearing none: %v", err)
	}
}

func TestAnUpdateSurvivesTheStoreAndADamagedFileIsReadAsNone(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	p := pane("t2", "w1", 100, "codex", "s1")
	if _, err := s.Publish("local", &p, "Running the tests"); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, file))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("progress.json is %v", info.Mode().Perm())
	}
	again := Open(dir)
	if got := again.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Text != "Running the tests" || got[0].Agent != "codex" {
		t.Fatalf("reopened: %+v", got)
	}

	damaged := t.TempDir()
	if err := os.WriteFile(filepath.Join(damaged, file), []byte("{oops"), 0o600); err != nil {
		t.Fatal(err)
	}
	empty := Open(damaged)
	if got := empty.Of("local", snap(p), "w1"); got != nil {
		t.Fatalf("a damaged file read as %+v", got)
	}
	if _, err := empty.Publish("local", &p, "fresh"); err != nil {
		t.Fatalf("writing over a damaged file: %v", err)
	}
}

func TestAnUpdateTheFileCouldNotTakeKeepsThePreviousOne(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	p := pane("t2", "w1", 100, "claude", "s1")
	if _, err := s.Publish("local", &p, "old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	if _, err := s.Publish("local", &p, "new"); err == nil {
		t.Fatal("an update the file could not take was answered as kept")
	}
	if _, err := s.Publish("local", &p, ""); err == nil {
		t.Fatal("an update the file could not lose was answered as cleared")
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := s.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Text != "old" {
		t.Fatalf("after the failed saves: %+v", got)
	}
}

func TestObserveMarksTheSessionEndedAndNeverGoesBack(t *testing.T) {
	s := Open(t.TempDir())
	s.now = clock(time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC))
	p := pane("t5", "w1", 100, "claude", "s1")
	if _, err := s.Publish("local", &p, "Reproduced the bug"); err != nil {
		t.Fatal(err)
	}
	// a finished turn alone is not an end
	done := p
	done.AgentStatus = coreapi.StatusDone
	s.Observe("local", snap(done), false)
	if got := s.Of("local", snap(done), "w1"); len(got) != 1 || got[0].Outdated {
		t.Fatalf("a finished turn marked it: %+v", got)
	}
	// the pane reports no session yet: the known one stands
	none := p
	none.AgentSession = nil
	s.Observe("local", snap(none), false)
	if got := s.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Outdated {
		t.Fatalf("a pane without an id yet marked it: %+v", got)
	}
	// another machine's snapshot leaves it alone
	s.Observe("gog", snap(pane("t5", "w1", 100, "", "")), false)
	if got := s.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Outdated {
		t.Fatalf("another machine's snapshot touched it: %+v", got)
	}

	for name, change := range map[string]coreapi.PaneInfo{
		"the agent left":    pane("t5", "w1", 100, "", ""),
		"another agent":     pane("t5", "w1", 100, "codex", "s1"),
		"another session":   pane("t5", "w1", 100, "claude", "s2"),
		"the pane was gone": {},
	} {
		fresh := Open(t.TempDir())
		fresh.now = s.now
		if _, err := fresh.Publish("local", &p, "x"); err != nil {
			t.Fatal(err)
		}
		var after *coreapi.Snapshot
		if change.PaneID == "" {
			after = snap(pane("t9", "w1", 1, "claude", "s1"))
		} else {
			after = snap(change)
		}
		fresh.Observe("local", after, false)
		got := fresh.Of("local", after, "w1")
		if len(got) == 0 && change.PaneID != "" {
			// own terminal stands: must be outdated
			t.Errorf("%s: the update was deleted, want outdated", name)
		} else if len(got) > 0 && !got[0].Outdated {
			t.Errorf("%s: still current", name)
		}
		// once outdated it stays so when the same agent shows again
		fresh.Observe("local", snap(p), false)
		if again := fresh.Of("local", snap(p), "w1"); len(again) == 1 && !again[0].Outdated {
			t.Errorf("%s: an outdated update went back to current", name)
		}
	}
}

func TestAPublishAfterOutdatedIsNew(t *testing.T) {
	s := Open(t.TempDir())
	s.now = clock(time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC))
	p := pane("t5", "w1", 100, "claude", "s1")
	first, _ := s.Publish("local", &p, "same")
	left := pane("t5", "w1", 100, "", "")
	s.Observe("local", snap(left), false)
	if got := s.Of("local", snap(left), "w1"); len(got) != 1 || !got[0].Outdated {
		t.Fatalf("after the agent left: %+v", got)
	}
	second, err := s.Publish("local", &p, "same")
	if err != nil || second.Outdated || !second.At.After(first.At) {
		t.Fatalf("publishing again after outdated: %+v, %v", second, err)
	}
	if got := s.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Outdated {
		t.Fatalf("after republishing: %+v", got)
	}
}

func TestAnUpdateGoesWithItsOwnTerminal(t *testing.T) {
	t.Run("address reused in another workspace", func(t *testing.T) {
		s := Open(t.TempDir())
		p := pane("t5", "ws-a", 100, "claude", "s1")
		if _, err := s.Publish("local", &p, "x"); err != nil {
			t.Fatal(err)
		}
		after := snap(pane("t5", "ws-b", 200, "claude", ""))
		s.Observe("local", after, true)
		if got := s.Of("local", after, "ws-b"); len(got) != 0 {
			t.Fatalf("on the new terminal's workspace: %+v", got)
		}
		if got := s.Of("local", snap(p), "ws-a"); len(got) != 0 {
			t.Fatalf("on the old workspace: %+v", got)
		}
	})
	t.Run("address reused in the same workspace", func(t *testing.T) {
		s := Open(t.TempDir())
		p := pane("t5", "ws-a", 100, "claude", "s1")
		if _, err := s.Publish("local", &p, "x"); err != nil {
			t.Fatal(err)
		}
		after := snap(pane("t5", "ws-a", 200, "claude", "s2"))
		s.Observe("local", after, false)
		if got := s.Of("local", after, "ws-a"); len(got) != 0 {
			t.Fatalf("on the later terminal's card: %+v", got)
		}
	})
	t.Run("a reused synthetic workspace id", func(t *testing.T) {
		s := Open(t.TempDir())
		p := pane("t5", "core-t5", 100, "claude", "")
		if _, err := s.Publish("local", &p, "secret from another checkout"); err != nil {
			t.Fatal(err)
		}
		// the roster read before any Observe ran: the old record is still in the store
		after := snap(pane("t5", "core-t5", 200, "claude", ""))
		if got := s.Of("local", after, "core-t5"); len(got) != 0 {
			t.Fatalf("a read before cleanup showed it on the new card: %+v", got)
		}
		s.Observe("local", after, true)
		if got := s.Of("local", snap(p), "core-t5"); len(got) != 0 {
			t.Fatalf("after cleanup: %+v", got)
		}
	})
	t.Run("a pane moved to another workspace", func(t *testing.T) {
		s := Open(t.TempDir())
		p := pane("t5", "ws-a", 100, "claude", "s1")
		if _, err := s.Publish("local", &p, "x"); err != nil {
			t.Fatal(err)
		}
		after := snap(pane("t5", "ws-b", 100, "claude", "s1"))
		s.Observe("local", after, false)
		if got := s.Of("local", after, "ws-a"); len(got) != 0 {
			t.Fatalf("on the old card: %+v", got)
		}
		if got := s.Of("local", after, "ws-b"); len(got) != 0 {
			t.Fatalf("on the new card: %+v", got)
		}
	})
	t.Run("a closed pane is deleted at once", func(t *testing.T) {
		s := Open(t.TempDir())
		p := pane("t5", "ws-a", 100, "claude", "s1")
		if _, err := s.Publish("local", &p, "x"); err != nil {
			t.Fatal(err)
		}
		after := snap(pane("t9", "ws-a", 300, "claude", "s1"))
		s.Observe("local", after, false)
		if got := s.Of("local", after, "ws-a"); len(got) != 0 {
			t.Fatalf("a closed pane's update stayed: %+v", got)
		}
	})
}

func TestAGapOutdatesUpdatesWithoutAConversationAndKeepsTheOnesWithOne(t *testing.T) {
	base := time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC)
	t.Run("without a session at the gap", func(t *testing.T) {
		s := Open(t.TempDir())
		s.now = clock(base)
		p := pane("t5", "w1", 100, "claude", "")
		if _, err := s.Publish("local", &p, "early"); err != nil {
			t.Fatal(err)
		}
		withID := p
		withID.AgentSession = &coreapi.AgentSession{Kind: "id", Value: "s1"}
		s.Observe("local", snap(withID), true)
		if got := s.Of("local", snap(withID), "w1"); len(got) != 1 || !got[0].Outdated {
			t.Fatalf("at the gap: %+v", got)
		}
		// a session discovered later is never adopted for it: a different id still leaves it outdated; same too
		other := withID
		other.AgentSession = &coreapi.AgentSession{Kind: "id", Value: "s2"}
		s.Observe("local", snap(other), false)
		if got := s.Of("local", snap(other), "w1"); len(got) != 1 || !got[0].Outdated {
			t.Fatalf("after the gap: %+v", got)
		}
	})
	t.Run("a session adopted on a watched snapshot", func(t *testing.T) {
		s := Open(t.TempDir())
		s.now = clock(base)
		p := pane("t5", "w1", 100, "claude", "")
		if _, err := s.Publish("local", &p, "early"); err != nil {
			t.Fatal(err)
		}
		seen := p
		seen.AgentSession = &coreapi.AgentSession{Kind: "id", Value: "s1"}
		s.Observe("local", snap(seen), false)
		if got := s.Of("local", snap(seen), "w1"); len(got) != 1 || got[0].Outdated {
			t.Fatalf("adopted session: %+v", got)
		}
		other := p
		other.AgentSession = &coreapi.AgentSession{Kind: "id", Value: "s2"}
		s.Observe("local", snap(other), false)
		if got := s.Of("local", snap(other), "w1"); len(got) != 1 || !got[0].Outdated {
			t.Fatalf("after the conversation changed: %+v", got)
		}
	})
	t.Run("with a session across the gap", func(t *testing.T) {
		s := Open(t.TempDir())
		s.now = clock(base)
		p := pane("t5", "w1", 100, "claude", "s1")
		if _, err := s.Publish("local", &p, "early"); err != nil {
			t.Fatal(err)
		}
		none := p
		none.AgentSession = nil
		s.Observe("local", snap(none), true)
		if got := s.Of("local", snap(p), "w1"); len(got) != 1 || got[0].Outdated {
			t.Fatalf("a known session across the gap: %+v", got)
		}
		other := p
		other.AgentSession = &coreapi.AgentSession{Kind: "id", Value: "s2"}
		s.Observe("local", snap(other), false)
		if got := s.Of("local", snap(other), "w1"); len(got) != 1 || !got[0].Outdated {
			t.Fatalf("a different session after the gap: %+v", got)
		}
	})
}

func TestOfIsCurrentFirstNewestFirst(t *testing.T) {
	s := Open(t.TempDir())
	s.now = clock(time.Date(2026, 12, 16, 10, 0, 0, 0, time.UTC))
	a := pane("t1", "w1", 100, "claude", "s1")
	b := pane("t2", "w1", 100, "codex", "s2")
	c := pane("t3", "w1", 100, "gemini", "")
	_, _ = s.Publish("local", &a, "a old current")
	_, _ = s.Publish("local", &b, "b new current")
	_, _ = s.Publish("local", &c, "c outdated")
	// gemini leaves its pane: outdated
	s.Observe("local", snap(a, b, pane("t3", "w1", 100, "", "")), false)
	got := s.Of("local", snap(a, b, pane("t3", "w1", 100, "", "")), "w1")
	if len(got) != 3 || got[0].Text != "b new current" || got[1].Text != "a old current" || got[2].Text != "c outdated" || !got[2].Outdated {
		t.Fatalf("order: %+v", got)
	}
	if nil != s.Of("gog", snap(a), "w1") || nil != s.Of("local", snap(a), "") {
		t.Fatal("another machine or empty workspace got updates")
	}
}

func TestForgetDropsOnlyThatMachine(t *testing.T) {
	s := Open(t.TempDir())
	p := pane("t1", "w1", 100, "claude", "s1")
	_, _ = s.Publish("local", &p, "here")
	_, _ = s.Publish("gog", &p, "there")
	s.Forget("gog")
	if got := s.Of("gog", snap(p), "w1"); len(got) != 0 {
		t.Fatalf("forgotten machine: %+v", got)
	}
	if got := s.Of("local", snap(p), "w1"); len(got) != 1 {
		t.Fatalf("the other machine's update went too: %+v", got)
	}
	// nil-safe
	var none *Store
	none.Observe("local", snap(p), false)
	if none.Of("local", snap(p), "w1") != nil {
		t.Fatal("a nil store answered updates")
	}
	none.Forget("local")
}
