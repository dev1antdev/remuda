// The New worktree dialog's confirmation bar: the summary of what Create does, an error from the create, and the
// dialog's actions, stuck to the foot of the dialog so the target and Create stay in reach on every screen. It
// reports its own height as --nw-confirm-h on the dialog, so what is scrolled or focused into view stays above it.

import { useEffect, useRef, type ReactNode } from "react";
import { Notice } from "@/ui";
import { StartSummary } from "../StartSummary";
import type { Summary } from "../summary";

export function ConfirmBar({ summary, redact, error, children }: {
  summary: Summary | null;
  redact: (text: string) => string;
  error: string;
  children: ReactNode; // the dialog's footer actions
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = bar.current;
    const dialog = node?.closest<HTMLElement>(".new-worktree");
    if (!node || !dialog) return;
    const measure = () => dialog.style.setProperty("--nw-confirm-h", `${node.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="nw-confirm" ref={bar}>
      {summary && <StartSummary summary={summary} redact={redact} />}
      {error && <Notice tone="error">{redact(error)}</Notice>}
      <div className="modal-actions nw-foot">{children}</div>
    </div>
  );
}
