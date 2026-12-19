// What a schedule's row says about its last run: a skipped one in the page's words, else the server's own result.

import type { Schedule } from "./api";
import { NEVER } from "./cron";
import { t } from "@/lib/i18n";

// resultWords is the last run's outcome as the row reads it
export function resultWords(s: Pick<Schedule, "skipped" | "last_result">): string {
  switch (s.skipped) {
    case "working":
      return t("skipped: the agent is still working");
    case "asking":
      return t("skipped: the agent waits for an answer");
    case "starting":
      return t("skipped: the agent has not started on the prompt yet");
    case "unsure":
      return t("skipped: no word yet from its machine");
    case "running":
      return t("skipped: the previous run is still on its way");
    case "at-work":
      return t("skipped: an agent works or asks there, so nothing was tidied");
    case "limit":
      return t("skipped: its agent's plan window is nearly spent");
    default:
      return s.last_result ?? "";
  }
}

// resultTone is how the outcome is coloured: a skip quiet, a run that went green, a failure red
export const resultTone = (s: Pick<Schedule, "skipped" | "last_ok">): "skip" | "ok" | "bad" => (s.skipped ? "skip" : s.last_ok ? "ok" : "bad");

export type Overview = {
  next?: { label: string; at: string };
  last?: { label: string; at: string; words: string; tone: "skip" | "ok" | "bad" };
  off: boolean;
};

// overview is the Automations section's line over the list: the soonest coming run, the latest run and how it went,
// and whether every automation is off; null for no automation
export function overview(items: Schedule[]): Overview | null {
  if (items.length === 0) return null;
  let next: Overview["next"];
  let last: Overview["last"];
  for (const s of items) {
    if (s.enabled && s.next && s.next !== NEVER && (!next || Date.parse(s.next) < Date.parse(next.at))) next = { label: s.label, at: s.next };
    if (s.last_run && s.last_run !== NEVER && (!last || Date.parse(s.last_run) > Date.parse(last.at))) last = { label: s.label, at: s.last_run, words: resultWords(s), tone: resultTone(s) };
  }
  return { next, last, off: items.every((s) => !s.enabled) };
}
