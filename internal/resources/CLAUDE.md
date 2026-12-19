# internal/resources

- `internal/resources/` — **what a machine's terminals weigh on it**
  (tested on a Mac's and a Linux's recorded tables, and on this machine's
  own): `Script` prints the cores and memory then a line per process — ps
  on a Mac (whose `pcpu` is a recent average), `/proc/[0-9]*/stat` through
  awk on Linux (whose ps tells a process's CPU over its whole life:
  cumulative ticks instead); `Parse` the `Table`; `Measure` sums each pane's
  tree from its shell (`Root`, `coreapi.API.PaneShellPID`) into its
  workspace, each process once, then remuda-core's own processes
  (`Usage{cores, mem_kb, total, cpu_known, workspaces, core, herdr, unread}`,
  the same weight under `herdr` too, the name a page from before Core 26k
  reads: a tab open across an upgrade or a rollback never finds none; CPU
  as a share of all the cores, the heaviest process of each tree as its
  `top`). `Service.Read` is one read at a time per machine, a reading
  answering every asker for `Fresh` 4 s; a Linux machine's ticks are told
  against the reading before (a process born since spent all of its own in
  between), and a read with no baseline younger than `BaselineFor` samples
  twice `FirstGap` 1 s apart; a pane's shell is asked of remuda-core once,
  again only when the table lacks it, at most every `AskAgainAfter` 30 s.
  `NotOnWindows`: Git Bash's ps names no CPU or memory. Route `GET
  /api/resources?machine` (`internal/server/resources.go`, the person's: no
  viewer route, no agent key), which also hurries the ports.
