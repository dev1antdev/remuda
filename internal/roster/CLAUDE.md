# internal/roster

- `internal/roster/` — **the model the sidebar draws**, out of the HTTP adapter (tested from the golden files in
  `internal/server/testdata`, which its move did not change): `Sources` holds the services it reads (`Machines`,
  `Watch`, `Radar`, `Said`, `PRs`, `Usage`, `Limits`, `Subagents`, `Triggers`, `Review`, `Icons`, `Push`, `Notes`,
  `Progress` (`session.progress`, each agent pane's own update whose terminal stands in the snapshot, current first),
  `Jira`, `Ports`, `Collisions`, `Sleep`, `Scratch`, `Health`, `Awake`, `Updates`, `Retire`, `Feed`, `Budgets`,
  `Creations`, `Tailscale`, and `Hidden` for remuda's own workspaces a viewer never gets). `Sessions(machineID, snap)` keeps herdr's
  hierarchy workspace → tabs → panes with the review badges, the issues, the notes and the icons; `Body(viewer,
  restricted)` is the JSON and its ETag; `Issues`, `FolderOf` and the viewer's pane filter are here too. The server's
  `handleRoster` calls `s.roster().Body(...)` and keeps the headers, the 304 and the `Touch` calls — the caches are
  "somebody is looking", an HTTP matter. For a restricted caller (a viewer link or an agent key) a stopped chat's
  `command` is its `bare` resume line, never its model or arguments; its `warning` holds flag names only.
  **The worktrees being made in the background** (`Creations.Of(machine)`): one
  whose workspace is in this answer (not failed) is `sessions[].creating` with its step; the rest — not open yet, or
  failed — are `machines[].creating` entries, for a viewer too.
