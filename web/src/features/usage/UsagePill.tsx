// The header's usage pill: the context's own fill and tone, a separate marker when a plan window, spend limit or
// budget covering the pane reaches 80 %, and a press that opens the accessible usage summary. Its accessible name
// carries what the title attribute used to, since a touch screen shows no tooltip.

import { useState } from "react";
import type { Located } from "@/app/current";
import { useRoster } from "@/features/roster/useRoster";
import { useSharing } from "@/features/roster/useSharing";
import { useNow } from "@/lib/clock";
import { t } from "@/lib/i18n";
import { Icon, Logo, Popover } from "@/ui";
import type { BudgetStatus } from "./api";
import { budgetsFor } from "./budgets";
import { machineWindows } from "./limits";
import { contextOf, estimateWords, markerShort, pillLabel, usageMarker, type Names } from "./summary";
import UsageSummary from "./UsageSummary";

export default function UsagePill({ current, budgets, viewOnly }: { current: Located; budgets: BudgetStatus[] | undefined; viewOnly: boolean }) {
  const now = useNow(30_000);
  const [open, setOpen] = useState(false);
  const { machines } = useRoster();
  const share = useSharing();
  const names: Names = {
    machine: (id) => {
      const machine = machines.find((m) => m.id === id);
      return machine ? share.machineLabel(machine) : share.redact(id);
    },
    redact: share.redact,
  };
  const usage = current.pane.usage;
  const context = contextOf(usage);
  const windows = machineWindows(current.machine, now);
  const accounts = current.machine.limits?.accounts ?? [];
  const dir = current.session.dir || current.pane.cwd;
  const covering = budgetsFor(budgets, current.machine.id, dir);
  const marker = usageMarker(windows, accounts, covering);
  const ctxTone = context.tone ? ` is-${context.tone}` : "";
  const markTone = marker ? ` is-${marker.tone}` : " is-empty";
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="usage-summary"
      label={t("Usage summary")}
      trigger={
        <button type="button" className="usage-pill" aria-label={pillLabel(usage, marker, now, names)}>
          <span className={`usage-pill-bar${ctxTone}`} aria-hidden="true">
            <span style={{ width: `${context.share === null ? 0 : Math.min(100, 100 * context.share)}%` }} />
          </span>
          <span className="usage-pill-num">
            <span className={`usage-pill-ctx${ctxTone}`}>
              {context.percent === null ? (
                "—"
              ) : (
                <>
                  {context.percent}
                  <span className="usage-pill-pct">%</span>
                </>
              )}
            </span>
          </span>
          {usage && <span className="usage-pill-cost"> · {estimateWords(usage.cost)}</span>}
          <span className={`usage-pill-mark${markTone}`} aria-hidden="true">
            {marker?.kind === "budget" || !marker ? <Icon name="chart" size={12} /> : <Logo agent={marker.kind === "spend" ? marker.agent : marker.window.agent} />}
            <span className="usage-pill-mark-text">{marker ? markerShort(marker) : ""}</span>
          </span>
        </button>
      }
    >
      <UsageSummary machine={current.machine} usage={usage} covering={covering} viewOnly={viewOnly} names={names} onDone={() => setOpen(false)} />
    </Popover>
  );
}
