package coreapi

import "testing"

func TestSnapshotQuestions(t *testing.T) {
	snap := &Snapshot{
		Workspaces: []WorkspaceInfo{
			{WorkspaceID: "w1", Label: "api"},
			{WorkspaceID: "w2", Label: "tree", Worktree: &WorktreeInfo{CheckoutPath: "/repo/.worktrees/x"}},
			{WorkspaceID: "w3", Label: "empty"},
		},
		Panes: []PaneInfo{
			{PaneID: "w1:p1", WorkspaceID: "w1", CWD: "/repo"},
			{PaneID: "w1:p2", WorkspaceID: "w1", CWD: "/repo", Agent: "claude"},
			{PaneID: "w2:p1", WorkspaceID: "w2", ForegroundCWD: "/elsewhere", Agent: "codex"},
		},
	}
	if snap.Pane("w1:p2") == nil || snap.Pane("nope") != nil {
		t.Fatal("Pane")
	}
	if snap.WorkspaceLabel("w2") != "tree" || snap.WorkspaceLabel("w9") != "" {
		t.Fatal("WorkspaceLabel")
	}
	if dirs := snap.WorkspaceDirs(); len(dirs) != 2 || dirs[0] != "/repo" || dirs[1] != "/repo/.worktrees/x" {
		t.Fatalf("WorkspaceDirs: %v", dirs)
	}
	if pane := snap.AgentPaneIn("/repo"); pane == nil || pane.PaneID != "w1:p2" {
		t.Fatalf("AgentPaneIn: %+v", pane)
	}
	if snap.AgentPaneIn("/nowhere") != nil {
		t.Fatal("a folder without a workspace has no agent pane")
	}
}

func TestWorkspaceAtFindsTheFolderInTheMachinesSpelling(t *testing.T) {
	snap := &Snapshot{Workspaces: []WorkspaceInfo{
		{WorkspaceID: "w1", Folder: "/repo"},
		{WorkspaceID: "w2", Worktree: &WorktreeInfo{CheckoutPath: "/repo/.worktrees/x"}},
	}}
	if ws := snap.WorkspaceAt("/repo/"); ws == nil || ws.WorkspaceID != "w1" {
		t.Fatalf("WorkspaceAt: %+v", ws)
	}
	if ws := snap.WorkspaceAt("/repo/.worktrees/x"); ws == nil || ws.WorkspaceID != "w2" {
		t.Fatalf("WorkspaceAt a worktree: %+v", ws)
	}
	if snap.WorkspaceAt("/nowhere") != nil {
		t.Fatal("a folder no workspace has open was found")
	}
	var none *Snapshot
	if none.WorkspaceAt("/repo") != nil {
		t.Fatal("a nil snapshot has a workspace")
	}
	windows := &Snapshot{Workspaces: []WorkspaceInfo{{WorkspaceID: "c", Folder: `C:\Users\me\app`}}}
	if ws := windows.WorkspaceAt(`c:/Users/me/app`); ws == nil || ws.WorkspaceID != "c" {
		t.Fatalf("WorkspaceAt on Windows: %+v", ws)
	}
}

func TestFirstPaneIsTheActiveTabsFocusedOne(t *testing.T) {
	snap := &Snapshot{
		Workspaces: []WorkspaceInfo{{WorkspaceID: "w1", ActiveTabID: "t1"}},
		Panes: []PaneInfo{
			{PaneID: "w1:p1", WorkspaceID: "w1", TabID: "t1"},
			{PaneID: "w1:p2", WorkspaceID: "w1", TabID: "t1", Focused: true},
			{PaneID: "w1:p3", WorkspaceID: "w1", TabID: "t2", Focused: true},
		},
	}
	if pane := snap.FirstPane("w1"); pane != "w1:p2" {
		t.Fatalf("FirstPane: %q", pane)
	}
	unfocused := &Snapshot{
		Workspaces: []WorkspaceInfo{{WorkspaceID: "w1"}},
		Panes:      []PaneInfo{{PaneID: "w1:p1", WorkspaceID: "w1"}, {PaneID: "w1:p2", WorkspaceID: "w1"}},
	}
	if pane := unfocused.FirstPane("w1"); pane != "w1:p1" {
		t.Fatalf("FirstPane without a focused pane: %q", pane)
	}
	if snap.FirstPane("w9") != "" {
		t.Fatal("a workspace with no pane has a first one")
	}
	var none *Snapshot
	if none.FirstPane("w1") != "" {
		t.Fatal("a nil snapshot has a pane")
	}
}
