package sessions

import (
	"errors"
	"testing"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/watch"
)

// folderInput is an Input over one local machine whose snapshot holds the given panes in /code/app.
func folderInput(t *testing.T, panes []coreapi.PaneInfo, prompt func(target, text string) error) *Input {
	t.Helper()
	dir := t.TempDir()
	snap := &coreapi.Snapshot{
		Workspaces: []coreapi.WorkspaceInfo{{WorkspaceID: "w1", Label: "api", Folder: "/code/app", ActiveTabID: "w1:t1"}},
		Tabs:       []coreapi.TabInfo{{TabID: "w1:t1", WorkspaceID: "w1", Label: "1", Number: 1}},
		Panes:      panes,
	}
	api := &corefake.API{Snapshot: func() (*coreapi.Snapshot, error) { return snap, nil }, AgentPromptF: prompt}
	fleet := machines.NewManagerWith(dir, nil, false, api, &corefake.Terminals{})
	watcher := watch.New(fleet, events.NewBus())
	mc, err := fleet.Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := watcher.Refresh(mc); err != nil {
		t.Fatal(err)
	}
	return NewInput(fleet, watcher)
}

func claudePane(status string) coreapi.PaneInfo {
	return coreapi.PaneInfo{PaneID: "w1:p2", TabID: "w1:t1", WorkspaceID: "w1", Agent: "claude", AgentStatus: status, CWD: "/code/app", Label: "api", CreatedMs: 100}
}

func TestSubmitToFolderNamesThePaneItWentTo(t *testing.T) {
	var prompted []string
	in := folderInput(t, []coreapi.PaneInfo{claudePane(coreapi.StatusIdle)}, func(target, text string) error {
		prompted = append(prompted, target+"|"+text)
		return nil
	})
	got, err := in.SubmitToFolder(machines.LocalID, "/code/app", "check CI")
	if err != nil {
		t.Fatal(err)
	}
	if got != (FolderPane{Pane: "w1:p2", Title: "api", Agent: "claude"}) {
		t.Fatalf("pane = %+v", got)
	}
	if len(prompted) != 1 || prompted[0] != "w1:p2|check CI" {
		t.Fatalf("prompted = %v", prompted)
	}
}

func TestSubmitToFolderNamesThePaneItWouldHaveSentTo(t *testing.T) {
	var prompted []string
	working := folderInput(t, []coreapi.PaneInfo{claudePane(coreapi.StatusWorking)}, func(target, text string) error {
		prompted = append(prompted, target+"|"+text)
		return nil
	})
	got, err := working.SubmitToFolder(machines.LocalID, "/code/app", "check CI")
	if !errors.Is(err, ErrAgentWorking) {
		t.Fatalf("a working agent: %v", err)
	}
	if got != (FolderPane{Pane: "w1:p2", Title: "api", Agent: "claude"}) {
		t.Fatalf("working pane = %+v", got)
	}
	if len(prompted) != 0 {
		t.Fatalf("nothing should be typed into a working agent: %v", prompted)
	}

	refusing := folderInput(t, []coreapi.PaneInfo{claudePane(coreapi.StatusIdle)}, func(string, string) error {
		return &coreapi.Error{Code: "agent_blocked", Message: "asks something"}
	})
	got, err = refusing.SubmitToFolder(machines.LocalID, "/code/app", "check CI")
	if !errors.Is(err, ErrAgentBusy) {
		t.Fatalf("a refusing agent: %v", err)
	}
	if got != (FolderPane{Pane: "w1:p2", Title: "api", Agent: "claude"}) {
		t.Fatalf("refused pane = %+v", got)
	}
}

func TestSubmitToFolderIsEmptyWithoutAnAgentPane(t *testing.T) {
	in := folderInput(t, []coreapi.PaneInfo{{PaneID: "w1:p1", TabID: "w1:t1", WorkspaceID: "w1", CWD: "/code/app", CreatedMs: 100}}, nil)
	got, err := in.SubmitToFolder(machines.LocalID, "/code/app", "check CI")
	if err == nil {
		t.Fatal("no agent pane should be an error")
	}
	if got != (FolderPane{}) {
		t.Fatalf("pane = %+v, want the zero value", got)
	}
}
