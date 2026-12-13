# internal/budget

- `internal/budget/` — **budgets**: a spending limit per day, week
  (from Monday) or month on everything, one machine or one folder of it
  (`budgets.json` in the state dir, `GET/PUT /api/budgets`, the list
  replaced whole and validated: a limit above zero, a known period, a
  folder only with its machine). `PeriodStart(period, now, loc)` is the
  period's first moment by the server's clock (tested across a DST
  change and a year end); `Service.refresh` reads the spend of every
  period in use through `usage.Collect` over the connected hosts — in
  the background, every 5 minutes (`Loop`) and after an edit, one
  reading at a time — and `Status()` answers from that cache (`spent`,
  `start`, `collected`; a period not read yet asks for a reading — one,
  `queued`: a roster built while it runs queues no scan of its own — and
  answers without a figure), so the roster, which carries `budgets`,
  never waits on a scan. A folder's spend is the projects the report
  keys by that folder or by `transcript.EncodePath` of it. `alert` fires
  `push.Notify` (`Kind: "budget"`, "Budget at 82 %: $16.4 of $20.0 this
  week" / "Budget crossed: …", the note or the scope as the body) once
  per threshold (80, 100; the higher alone when both are crossed in one
  reading; judged on `percentOf`, the whole percent the page's words
  show, so three $0.70 against $2.10 is crossed, not 99.99… %) per
  period, noted in `alerted` on the budget; an edit of the
  scope, limit or period starts the period afresh, any other keeps the
  notes (`keep` checks and swaps the list under one lock, so a note a
  reading makes meanwhile is carried, not lost). UI:
  `features/usage/budgets.ts` (pure, tested: `budgetsFor` the budgets
  covering a pane, `tightest`, `budgetTone` none / dim 50% / amber 80% /
  red at the limit, `graver`, `budgetWords`, `scopeWords`), the Budgets
  section at the top of the Usage panel (a row per limit with a thin
  bar, Edit, "Add a budget"), `BudgetDialog.tsx` (dialog kind `budget`:
  machine or Everything, a folder of the machine, the limit, the period,
  a note, Remove behind a confirm), the palette's "Budgets…".
