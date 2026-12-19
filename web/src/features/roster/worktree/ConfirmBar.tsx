// The New worktree dialog's confirmation bar: the summary of what Create does, an error from the create, and the
// dialog's actions, stuck to the foot of the dialog so the target and Create stay in reach on every screen.

import type { ReactNode } from "react";
import { Notice } from "@/ui";
import { StartSummary } from "../StartSummary";
import type { Summary } from "../summary";

export function ConfirmBar({ summary, redact, error, children }: {
  summary: Summary | null;
  redact: (text: string) => string;
  error: string;
  children: ReactNode; // the dialog's footer actions
}) {
  return (
    <div className="nw-confirm">
      {summary && <StartSummary summary={summary} redact={redact} />}
      {error && <Notice tone="error">{redact(error)}</Notice>}
      <div className="modal-actions nw-foot">{children}</div>
    </div>
  );
}
