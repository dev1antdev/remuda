package coreapi

import "github.com/dev1antdev/remuda/internal/rpath"

// The questions remuda asks of a snapshot, beside PaneSize: a pane by id, a
// workspace's folder, the agent that works in a folder.

// Pane finds a pane by id, or nil.
func (s *Snapshot) Pane(paneID string) *PaneInfo {
	for i := range s.Panes {
		if s.Panes[i].PaneID == paneID {
			return &s.Panes[i]
		}
	}
	return nil
}

// Workspace finds a workspace by id, or nil.
func (s *Snapshot) Workspace(workspaceID string) *WorkspaceInfo {
	for i := range s.Workspaces {
		if s.Workspaces[i].WorkspaceID == workspaceID {
			return &s.Workspaces[i]
		}
	}
	return nil
}

// Tab finds a tab by id, or nil.
func (s *Snapshot) Tab(tabID string) *TabInfo {
	for i := range s.Tabs {
		if s.Tabs[i].TabID == tabID {
			return &s.Tabs[i]
		}
	}
	return nil
}

// WorkspaceLabel is the label of the workspace with that id, "" for none.
func (s *Snapshot) WorkspaceLabel(workspaceID string) string {
	for i := range s.Workspaces {
		if s.Workspaces[i].WorkspaceID == workspaceID {
			return s.Workspaces[i].Label
		}
	}
	return ""
}

// WorkspaceDir is the folder a workspace lives in: its git checkout when herdr knows one, else the folder it was placed
// on, else the cwd of its first pane.
func (s *Snapshot) WorkspaceDir(ws *WorkspaceInfo) string {
	if ws.Worktree != nil && ws.Worktree.CheckoutPath != "" {
		return ws.Worktree.CheckoutPath
	}
	if ws.Folder != "" {
		return ws.Folder
	}
	for i := range s.Panes {
		if s.Panes[i].WorkspaceID == ws.WorkspaceID {
			if dir := s.Panes[i].Dir(); dir != "" {
				return dir
			}
		}
	}
	return ""
}

// WorkspaceAt is the workspace whose checkout is the folder, nil when none has it open. The folder is matched the way
// the machine spells it: a Windows PC's C:\Users\me\app and a Mac's /Users/me/app each against their own.
func (s *Snapshot) WorkspaceAt(folder string) *WorkspaceInfo {
	if s == nil {
		return nil
	}
	style := rpath.For(folder)
	for i := range s.Workspaces {
		ws := &s.Workspaces[i]
		if dir := s.WorkspaceDir(ws); dir != "" && style.Equal(dir, folder) {
			return ws
		}
	}
	return nil
}

// FirstPane is the pane a workspace shows first: its active tab's focused one, else its first; "" for a workspace with
// none.
func (s *Snapshot) FirstPane(workspaceID string) string {
	if s == nil {
		return ""
	}
	ws := s.Workspace(workspaceID)
	first := ""
	for i := range s.Panes {
		p := &s.Panes[i]
		if p.WorkspaceID != workspaceID {
			continue
		}
		if ws != nil && p.TabID == ws.ActiveTabID && p.Focused {
			return p.PaneID
		}
		if first == "" {
			first = p.PaneID
		}
	}
	return first
}

// WorkspaceDirs lists the folders of the snapshot's workspaces, each once.
func (s *Snapshot) WorkspaceDirs() []string {
	var out []string
	seen := map[string]bool{}
	for i := range s.Workspaces {
		if dir := s.WorkspaceDir(&s.Workspaces[i]); dir != "" && !seen[dir] {
			seen[dir] = true
			out = append(out, dir)
		}
	}
	return out
}

// AgentPaneIn is the first agent pane of the first workspace in a folder, or nil.
func (s *Snapshot) AgentPaneIn(dir string) *PaneInfo {
	for i := range s.Workspaces {
		ws := &s.Workspaces[i]
		if s.WorkspaceDir(ws) != dir {
			continue
		}
		for j := range s.Panes {
			if pane := &s.Panes[j]; pane.WorkspaceID == ws.WorkspaceID && pane.Agent != "" {
				return pane
			}
		}
	}
	return nil
}
