// The herd's marks: an agent's shape — the spinner, the "Waiting" pill (a "?" square where a heading already says it),
// the watchdog's or a plan-limit stop's "!" square, a filled dot, a hollow ring, a moon — and the prompt cache's clock.
// Every shape reads without its colour; the words are in the tooltips.

import { Icon } from "@/ui";
import type { Pane } from "./api";
import { cacheLeft, cacheTone, cacheTip, cacheWords } from "./promptCache";
import { markOf } from "./radar";
import type { Shape } from "./sidebarAgents";
import { t } from "@/lib/i18n";

// AgentShape is one agent's state mark; compact, a question is the "?" square
export function AgentShape({ shape, step, compact, unseen }: { shape: Shape; step: number; compact?: boolean; unseen?: boolean }) {
  if (shape === "asleep")
    return (
      <span className={`agent-shape is-asleep${unseen ? " has-unseen" : ""}`} aria-label={unseen ? t("asleep, not read yet") : t("asleep")}>
        <Icon name="moon" size={12} />
      </span>
    );
  if (shape === "working")
    return (
      <span className="agent-shape is-working" aria-label={t("working")}>
        {markOf("working", step)}
      </span>
    );
  if (shape === "asking")
    return compact ? (
      <span className="agent-shape is-asking-square" aria-label={t("Waiting")}>
        ?
      </span>
    ) : (
      <span className="needs-pill">{t("Waiting")}</span>
    );
  if (shape === "note")
    return (
      <span className="agent-shape is-note" aria-label={t("Blocked")}>
        !
      </span>
    );
  return <span className={`agent-shape is-${shape}`} aria-label={shape === "done" ? t("done") : t("idle")} />;
}

// CacheMark is an idle agent's estimated prompt cache time left: the clock and "~48m", amber in its last five minutes
export function CacheMark({ pane, now }: { pane: Pane; now: number }) {
  if (!pane.usage) return null;
  const left = cacheLeft(pane, now);
  if (left === null) return null;
  return (
    <span className={`radar-cache${cacheTone(left)}`} title={cacheTip(pane.usage, left)}>
      <Icon name="clock" size={12} />
      <span className="radar-cache-words">{cacheWords(left)}</span>
    </span>
  );
}
