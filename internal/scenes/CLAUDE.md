# internal/scenes

- `internal/scenes/` — **the morning set-up in one press, the evening
  tidy in another** (tested on paper: a `fakeHerdr`, a `fakeMachine`).
  `scenes.json` in the state dir (0600, `Store`, the list replaced whole
  like the recipes, a damaged file read as none): `Scene{ID, Name, Kind
  start | tidy, Steps, Tidy}`, checked by `Check` — a name of at most 60
  runes, one to `MaxSteps` 12 steps, or a tidy with at least one choice.
  A **step** (`Step{Machine, Dir, Agent | Recipe, Model, Args, Prompt,
  Tab, Layout}`) is refused by `CheckStep` where a recipe would be
  (`recipes.CheckStart`), and for no machine, a relative folder, both an
  agent and a recipe (a recipe brings its own agent, model, arguments
  and prompt, read when the step runs, `launchOf`), a recipe the
  cookbook lacks, a tab name past 40 runes; `PUT /api/scenes` refuses a
  machine the fleet does not list (`fleetKnows`: under `-server` the host
  too). A **layout** (`layout.go`) is a tab's pane tree as `Capture`
  keeps it from the adapter's `LayoutExport` — no pane ids, no environment,
  each folder inside the step's own kept relative to it so the step's
  folder may move, the agent's pane found by its id (`Layout.Agent`, the
  first when none ran there) — and `Tree(dir)` lays it out again
  absolute; `checkLayout` refuses past `MaxPanes` 8, a split not right or
  down or outside 5–95 %, a folder climbing out (`../`), a NUL in a
  command, and an agent pane that runs a command of its own. `POST
  /api/scenes/capture {machine, workspace}` is the workspace's active tab
  (`Service.Capture`: the layout, the folder, the agent in that tab).
  **A run of a start scene** (`start.go`, `run.go`): `Service.Start(id,
  steps, actions, by)` answers at once (`Run{ID, Scene, Kind, At, Done,
  Items}`, an `Item` per step with its `State` waiting | running |
  started | refused | away | skipped, its `Note`, its new `Pane`,
  `MadeWorkspace`) and goes on in the background, one run of a scene at a
  time (`ErrBusy`, 409), the steps picked by index (none for every one)
  in the scene's order, one after another (`runStep`): the machine
  reached (`Machine.Herdr()`, else `away` with why), the folder checked
  there (`Machine.Folder`, `ResolvePath`: the core opens a folder that is
  not there in the home folder instead, so the step is `refused`), then
  `placeStep` — a new tab of the workspace open on the folder
  (`sessions.WorkspaceIn`, `TabCreate` under the tab's name), else a new
  workspace (`WorkspaceCreate`, its first tab renamed); with a layout,
  `LayoutApply` as a new tab of the open workspace, or in place of the new
  workspace's first tab, the agent's pane picked off the laid-out tree
  (`Layout.AgentPane`) — the agent through `sessions.StartAgentWith` (a
  refusal is `refused` with the tab's pane to open), the first prompt
  handed over in the background through `Input.FirstPrompt` (not
  delivered: a push of kind `input` with the pane to open), the watcher
  refreshed. The runs stay in memory, the newest `KeepRuns` 8, `GET
  /api/scene-runs/{id}`. **A tidy** (`tidy.go`, `tidyrun.go`):
  `Tidy{Shells, Idle, IdleHours (8, 1–168), Compact, CompactAt (70, 10–
  95 %), Worktrees, Machines}`; `Plan(tidy, now)` (`GET /api/scenes/{id}/
  plan`) looks at every machine it covers side by side (`Covers`: every one when it
  names none), a machine away or without a snapshot an `Unread` with
  why, and `planPanes` makes the actions — a shell at its prompt
  (`PaneAtPrompt`) `close-shell`; an agent the radar reads `idle` (the core
  idle or done-and-seen) with a session remuda can follow (`resumable`,
  so "Reopen a closed agent" brings it back: `restart.Memory` notes the
  pane gone) and its last work (`LastActive`, else `Since`) `IdleHours`
  ago `close-agent`; else a Claude Code at rest whose meter reads its
  last answer at `CompactAt` % of the window or more `compact` — never an
  agent that works, asks, has a finish nobody looked at or that the core
  cannot say, never the floating terminal's shell (`Readings.Scratch`),
  each with what it takes along (`closes`: the tab, or the workspace when
  the pane is its last) — then the clean leftover worktrees
  (`planWorktrees` over `worktrees.Leftovers`, `worktrees.OpenFolders`
  of the snapshot) `worktree`; in that order, the compacts first. An
  action's id is `kind|machine|pane-or-folder` (`parseID`). A run takes
  the ids the person ticked (none is a 400: nothing runs untold) and
  looks again first: an action the fresh plan no longer holds is
  `skipped` with why (`staleWhy`: gone already, it works now, it asks you
  something now, a finish not looked at, something runs in the shell
  now), the rest done in turn — `PaneClose`; `/compact` (`CompactText`)
  through `Input.SubmitToAgent`, the one text remuda types here and only
  because the person pressed the scene, a quiet "sent" row of the
  activity (`Sent`, `sent.Entry` with who pressed it); `worktrees.Tidy`
  (never `--force`: an uncommitted change keeps it, and so does a
  detached HEAD's own commits or a valuable ignored file — `LookAt`'s
  `keptWhy`, never build output — `refused` with why).
  `RunNow(id, by)` is a schedule's run, synchronous, every step or the
  whole plan; `AtWork(tidy)` names a covered machine where an agent works
  or asks; `Summary(run)` the line, an error naming the first refusal.
  The app's side (`internal/app/scenes.go`): `sceneMachine` adapts a
  `*machines.Machine` and the watcher (`Herdr`, `Snapshot`, `Refresh`,
  `Leftovers`, `Tidy`, `Folder`), the readings are the radar's `Display`,
  the meter's share of the window and `scratch.Store.Is`. Routes
  (`internal/server/scenes.go`, the person's only: a viewer link and an
  agent key reach none): `GET/PUT /api/scenes`, `POST
  /api/scenes/capture`, `GET /api/scenes/{id}/plan`, `POST
  /api/scenes/{id}/run {steps?, actions?}` (404, 409 busy, 400), `GET
  /api/scene-runs/{id}`. The page: `features/scenes/` — `api.ts` (the
  calls, `useScenes(enabled)`: the list for a menu, read again after
  every save through a counter store), `scenes.ts` (pure, tested:
  `newStartScene` / `newTidyScene` — shells, agents idle 8 h and clean
  worktrees on, compacts off — `freshStep`, `sourceOf` / `withSource` the
  step's "Runs" Select (`agent:<kind>`, `recipe:<id>`, `shell`),
  `stepWhat`, `stepWhere`, `layoutWords`, `stepWords`, `tidyChoices`,
  `tidyWords`, `sceneWords`, `actionWords`, `actionHint`, `worktreeName`,
  `itemWords`, `itemTone`, `runWords`, `stepAway`, `stepKind`,
  `alreadyRuns` — that agent already in a workspace on the folder —
  `firstPicks` the steps ticked at first, `stepsOfWorkspaces` a step per
  open workspace, `whyNotSave`, `moveStep`), `ScenesDialog.tsx` (dialog
  kind `scenes`: the list, Run… — saving first when it changed — Edit,
  Remove, "Add a set-up", "Add a tidy", Save whole), `SceneForm.tsx`
  (the name; the steps, one open at a time, moved up and down, "Add a
  step", "Add the workspaces open now"), `StepForm.tsx` (machine, folder
  or a path typed, Runs — an agent, a recipe, a plain shell — the model
  as the start dialogs offer it, arguments, the first prompt, the tab's
  name, `RetiredNotice`, "Capture this workspace's layout" while a
  workspace stands on the folder, "Remove the layout"), `TidyForm.tsx`
  (the four choices with their numbers, the machines), `RunSceneDialog.tsx`
  (dialog kind `scene-run`: a set-up's steps with ticks — a machine away
  disabled, "runs there already" unticked — or the tidy's plan, each
  action its own tick with what goes with it and the machines not looked
  at; Start N / Tidy N; then the run read every second until done,
  `RunItems.tsx` each item's mark and outcome, Open for a new pane
  through `actions.openPane`). Opened from the palette ("Scenes…", and
  "Scene: <name>…" per scene, `scene:<id>`) and the sidebar head's +
  menu; never for a viewer. The e2e display suite saves a morning and an
  evening through the real route and fakes the runs and the plan
  (`fakeScenes`).
- A tidy never plans or closes a pane a sleep holds (`Readings.Asleep` = `sleep.Store.HoldsPane`, `planPanes`
  skips it, `staleWhy` says "asleep"); `act` closes a pane only under its hold (`Input.Hold`) after asking
  `Readings.Asleep` again, so an agent an idle sleep put to sleep after the plan is skipped, not closed.
