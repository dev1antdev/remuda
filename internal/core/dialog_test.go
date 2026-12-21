package core_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/core"
	"github.com/dev1antdev/remuda/internal/core/coretest"
	"github.com/dev1antdev/remuda/internal/coreapi"
)

// standInCodex writes a `codex` that, as Codex does before its session starts, reports its folder-trust question
// only as a child record; the line that answers it clears the record and reports the root at rest, and every later
// line is echoed. It answers the script's path: the machine's own `codex` may stand earlier on the login shell's
// PATH than the test's own.
func standInCodex(t *testing.T) string {
	t.Helper()
	script := filepath.Join(t.TempDir(), "codex")
	body := `#!/bin/sh
printf '\033]7501;state=blocked:app=codex:kind=permission:id=startup/trust\033\\'
IFS= read -r answer
printf 'answered: %s\n' "$answer"
printf '\033]7501;state=clear:id=startup/trust\033\\'
printf '\033]7501;state=idle:app=codex\033\\'
while IFS= read -r line; do printf 'got: %s\n' "$line"; done
`
	if err := os.WriteFile(script, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return script
}

// TestADialogReportedOnlyAsAChildRecordAsksAndTakesNoPrompt: an agent whose dialog is reported only as a blocked
// child record, its root status still nil, shows as asking in the roster, takes no prompt, and takes one once the
// person answers it.
func TestADialogReportedOnlyAsAChildRecordAsksAndTakesNoPrompt(t *testing.T) {
	core.LiftPromptGate(t)
	script := standInCodex(t)
	client := coretest.Server(t).Client(t)
	adapter := adapterOf(t, client, core.AdapterHooks{})
	eventually(t, adapter, func(*coreapi.Snapshot) bool { return true })
	made, err := adapter.WorkspaceCreate(t.TempDir(), "")
	if err != nil {
		t.Fatal(err)
	}
	pane := made.RootPane.PaneID
	eventually(t, adapter, func(*coreapi.Snapshot) bool { at, _ := adapter.PaneAtPrompt(pane); return at })
	if err := adapter.PaneSendText(pane, script); err != nil {
		t.Fatal(err)
	}
	if err := adapter.PaneSendKeys(pane, []string{"enter"}); err != nil {
		t.Fatal(err)
	}

	snap := eventually(t, adapter, func(s *coreapi.Snapshot) bool {
		p := s.Pane(pane)
		return p != nil && p.Agent == "codex" && p.AgentStatus == coreapi.StatusBlocked
	})
	info := snap.Pane(pane)
	if tab, ok := tabByID(snap, info.TabID); !ok || tab.AgentStatus != coreapi.StatusBlocked {
		t.Fatalf("the pane's tab reads %+v", tab)
	}
	if ws, ok := workspaceByID(snap, info.WorkspaceID); !ok || ws.AgentStatus != coreapi.StatusBlocked {
		t.Fatalf("the pane's workspace reads %+v", ws)
	}

	if err := adapter.AgentPrompt(pane, "typed into its dialog"); !coreapi.IsCode(err, "agent_blocked") {
		t.Fatalf("a prompt to an agent asking in a child record: %v", err)
	}
	time.Sleep(500 * time.Millisecond)
	if screen, _ := adapter.PaneRead(pane); strings.Contains(screen, "typed into its dialog") || strings.Contains(screen, "answered:") {
		t.Fatalf("the prompt reached the dialog or answered it:\n%s", screen)
	}

	if err := adapter.PaneSendKeys(pane, []string{"y", "enter"}); err != nil {
		t.Fatal(err)
	}
	screenSays(t, adapter, pane, "answered: y")
	eventually(t, adapter, func(s *coreapi.Snapshot) bool {
		p := s.Pane(pane)
		return p != nil && p.AgentStatus == coreapi.StatusIdle
	})

	if err := adapter.AgentPrompt(pane, "hello"); err != nil {
		t.Fatalf("a prompt after the dialog was answered: %v", err)
	}
	screenSays(t, adapter, pane, "got: hello")
}

func tabByID(snap *coreapi.Snapshot, id string) (coreapi.TabInfo, bool) {
	for _, tab := range snap.Tabs {
		if tab.TabID == id {
			return tab, true
		}
	}
	return coreapi.TabInfo{}, false
}

func workspaceByID(snap *coreapi.Snapshot, id string) (coreapi.WorkspaceInfo, bool) {
	for _, ws := range snap.Workspaces {
		if ws.WorkspaceID == id {
			return ws, true
		}
	}
	return coreapi.WorkspaceInfo{}, false
}
