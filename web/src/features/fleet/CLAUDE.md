# web/src/features/fleet

- `web/src/features/fleet/` — **the Fleet place** (rail button Fleet, mode `fleet`, `?mode=fleet`, the palette's "Go to
  Fleet"; open to a viewer link too, read-only). `Fleet.tsx` is the page: the title, Update everywhere… and Add a PC…,
  the release notice (the local machine's concern `release`, with Download & install), one `MachineCard.tsx` per
  machine in the sidebar's order (`useMachineOrder`, Move up and down through the card's ⋯) and, for the person
  alone, `FleetSetup.tsx` — Fleet setup's table over `FleetGrid.tsx`, a section of the page that
  `actions.openFleet("setup")` (`app/store.ts`, `fleetAt`, cleared by `fleetShown`) scrolls to once; the dialog kind
  `fleet-setup` is gone.
- `MachineCard.tsx` reads a machine through `roster/useMachineHealth.ts` (the vitals, what wants a look, a read again,
  what each update button runs — the sidebar's ⓘ `HealthButton` stands on the same hook) and, only while the page is
  shown and the machine answers, `GET /api/resources` every 5 s (`loadApi.ts`, `load.ts`: the terminals' weight,
  `cpuLevel` / `memLevel`). `cards.ts` (tested) is the pure part: `cardBars` (Processor and Memory when remuda read
  the machine, else the vitals' Load and Disk — what a viewer sees), `runningOn`, `awayWords`, `offerOf`, `updateLine`.
  The folds are `LoadList.tsx` (workspaces by memory with Sleep and Wake through `sleep/flows`, shared with the status
  bar's popup) and `OtherProcesses.tsx` (the ports of no workspace, `ports/PortRow` and its Stop confirm), each polling
  only while open. A viewer's card asks the server for nothing but the roster: no `/api/resources`, no drift, no
  updates, no button.
