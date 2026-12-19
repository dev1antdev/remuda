# internal/scratch

- **The floating terminal** (`internal/scratch`, tested;
  `internal/server/scratch.go`; `web/src/features/terminal/float/`): a
  shell on a key over every mode. `scratch.Store` keeps, per machine in
  `<state>/scratch.json`, the id of one plain-shell workspace labelled
  "scratch" that remuda made in the machine's home folder — `Ensure`
  finds it again in a fresh snapshot (the active tab's focused pane, else
  its first) or makes it (`workspace.create`), under that machine's own
  lock with the snapshot read inside it, so two asks at once make one
  shell and the roster's `Is` never waits on the core, `Close` ends it, `Forget`
  drops a removed machine's — so it is never a workspace the person made.
  `POST /api/scratch {machine}` → `{workspace, pane, made}`, `DELETE
  /api/scratch {machine}`; viewers and agent keys get neither. The roster
  marks it `session.scratch`, and the sidebar's folders, the palette's
  rows, the folder pickers (`folderOptions`), the Code mode's workspace
  file (`editorFolders`) and `useCurrent`'s fallback leave it out: it is
  the drawer's. The page: Ctrl+` by key code (`isFloatKey` in
  `float.ts`, tested; heard on `window` in the capture phase and stopped
  there, so a terminal with the focus — the drawer's own too — hides it
  instead of typing a NUL; ⌘` is the browser's window switch; while a
  dialog, a panel such as the palette, the confirm, the file viewer or a
  menu is open the key does nothing, `floatKeyTakes`, since the drawer
  would open under it), the
  rail's Shell (More on a phone) and a palette row toggle store field
  `float {machineId}` (`actions.openFloat` / `closeFloat`; the machine by
  `floatMachine`: the pane on screen's while connected, else this one,
  else the first connected); `FloatTerminal.tsx` is a drawer over
  `.app-main`, a header (the machine's Select — the neutral names while
  screen sharing hides a machine — the key's hint, End the
  shell behind a confirm, Hide) and `TerminalView` in fit mode on that
  pane — mounted only once shown (unseen it would attach at 80×24), kept
  mounted while hidden so the attach and the shell's output stand, never
  touching the store's pane or lens; the focus goes back on hiding to
  whatever had it before the drawer took it (nothing on touch), else the
  page would type into nothing; Esc stays the shell's; "The shell
  ended" with Open a new one when its pane leaves the roster, and "…is
  not answering" while its machine is away (the roster lists no pane of
  a machine that is not connected; `shellView` in `float.ts`, tested).
