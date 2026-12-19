// The usage summary's pure rules: the pane's context fill and its tone, the gravest plan window, spend limit or
// budget at 80 % or more (the pill's marker), and the words the pill's accessible name and the summary say.

import type { LimitAccount, LimitSpend, LimitWindow, PaneUsage } from "@/features/roster/api";
import { segmentText, spendSegment } from "@/features/statusbar/pace";
import { t } from "@/lib/i18n";
import type { BudgetStatus } from "./api";
import { budgetTone, budgetWords, ratio, scopeWords } from "./budgets";
import { usd } from "./format";
import { agentName, limitTone, limitWords } from "./limits";

export type Tone = "" | "amber" | "red";

// Names are the caller's machine and text words after the screen-sharing mode: the pure rules never see a raw name
export type Names = { machine: (id: string) => string; redact: (text: string) => string };

// estimateWords is the one way the pill and the summary write the cost: an API-equivalent estimate, never a bill
export const estimateWords = (cost: number): string => `≈ ${usd(cost)}`;

// contextOf is the pane's context fill: share and percent are null when the pane has no usage or no known window
export function contextOf(usage: PaneUsage | undefined): { share: number | null; percent: number | null; tone: Tone } {
  if (!usage || !(usage.window > 0)) return { share: null, percent: null, tone: "" };
  const share = usage.context / usage.window;
  const tone: Tone = share >= 0.9 ? "red" : share >= 0.7 ? "amber" : "";
  return { share, percent: Math.round(100 * share), tone };
}

export type Marker =
  | { kind: "window"; window: LimitWindow; tone: Tone; percent: number }
  | { kind: "spend"; agent: string; spend: LimitSpend; tone: Tone; percent: number }
  | { kind: "budget"; budget: BudgetStatus; tone: Tone; percent: number };

const GRAVITY: Record<Tone, number> = { "": 0, amber: 1, red: 2 };

// usageMarker is the gravest of the machine's windows, its accounts' spend limits and the budgets covering the pane
// at 80 % or more; null when none reaches it. Ties go to the earlier candidate: windows, then spends, then budgets.
export function usageMarker(windows: LimitWindow[], accounts: LimitAccount[], budgets: BudgetStatus[]): Marker | null {
  const candidates: Marker[] = [
    ...windows.map((window): Marker => ({ kind: "window", window, tone: limitTone(window.used), percent: Math.floor(window.used) })),
    ...accounts.flatMap((a): Marker[] => (a.spend ? [{ kind: "spend", agent: a.agent, spend: a.spend, tone: limitTone(a.spend.percent), percent: Math.floor(a.spend.percent) }] : [])),
    ...budgets.flatMap((budget): Marker[] => {
      if (!budget.collected) return [];
      const tone = budgetTone(ratio(budget));
      if (tone !== "amber" && tone !== "red") return [];
      return [{ kind: "budget", budget, tone, percent: Math.floor(100 * ratio(budget) + 1e-9) }];
    }),
  ];
  let best: Marker | null = null;
  for (const candidate of candidates) {
    if (candidate.tone === "") continue;
    if (!best || GRAVITY[candidate.tone] > GRAVITY[best.tone] || (candidate.tone === best.tone && candidate.percent > best.percent)) best = candidate;
  }
  return best;
}

// markerShort is the marker's few characters on the pill: "wk 86%", "mo 82%" or "budget 85%"
export function markerShort(marker: Marker): string {
  if (marker.kind === "window") return segmentText(marker.window, false);
  if (marker.kind === "spend") return spendSegment(marker.spend, false);
  return t("budget {pct}%", { pct: marker.percent });
}

// markerWords is the marker in a sentence, for the pill's accessible name
export function markerWords(marker: Marker, now: number, names: Names): string {
  if (marker.kind === "window") return limitWords(marker.window, now);
  if (marker.kind === "spend") return t("{agent} extra usage this month: {pct} %", { agent: agentName(marker.agent), pct: marker.percent });
  return t("Budget {scope}: {words}", { scope: names.redact(scopeWords(marker.budget, names.machine)), words: budgetWords(marker.budget) });
}

// pillLabel is the pill's accessible name: the context's share, the marker when there is one, and the cost — "no
// title tooltips" is the point, since a touch screen shows none. Machine and folder words come only through `names`.
export function pillLabel(usage: PaneUsage | undefined, marker: Marker | null, now: number, names: Names): string {
  const context = contextOf(usage);
  const parts: string[] = [context.percent === null ? t("context not reported yet") : t("context {pct} % ({model})", { pct: context.percent, model: usage?.name ?? "" })];
  if (marker) parts.push(markerWords(marker, now, names));
  if (usage) parts.push(t("{cost} API-equivalent, an estimate", { cost: estimateWords(usage.cost) }));
  return t("Usage: {parts}. Opens the usage summary.", { parts: parts.join(" · ") });
}
