// The activity list by day — Today, Yesterday, then dates — newest first within each; or by agent: one group per pane
// of a machine, newest group first, and what names no pane last; pure, tested.

import { t } from "@/lib/i18n";
import { fmtDate } from "@/lib/time";
import type { Entry } from "./api";

export type Day = { label: string; entries: Entry[] };

export function groupByDay(entries: Entry[], now = Date.now()): Day[] {
  const days: Day[] = [];
  for (const entry of entries) {
    const label = dayLabel(new Date(entry.at), now);
    const last = days[days.length - 1];
    if (last && last.label === label) last.entries.push(entry);
    else days.push({ label, entries: [entry] });
  }
  return days;
}

// Grouping is the activity list's view: by day, or by the agent whose pane the event belongs to
export type Grouping = "time" | "agent";

export type AgentGroup = { key: string; machine: string; pane?: string; entries: Entry[] };

// ELSEWHERE is the key of the group that names no pane: a budget, a machine, a schedule
export const ELSEWHERE = "elsewhere";

// groupByAgent gathers the entries of one pane on one machine: the groups stand by their newest entry, later first
// then the larger id, and the entries with no pane come last in a group of their own. Every entry is in one group.
export function groupByAgent(entries: Entry[]): AgentGroup[] {
  const groups = new Map<string, AgentGroup>();
  const newest = new Map<string, { at: number; id: number }>();
  const elsewhere: AgentGroup = { key: ELSEWHERE, machine: "", entries: [] };
  for (const entry of entries) {
    if (!entry.pane) {
      elsewhere.entries.push(entry);
      continue;
    }
    const key = `${entry.machine}|${entry.pane}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, machine: entry.machine, pane: entry.pane, entries: [] };
      groups.set(key, group);
    }
    group.entries.push(entry);
    const at = Date.parse(entry.at) || 0;
    const held = newest.get(key);
    if (!held || at > held.at || (at === held.at && entry.id > held.id)) newest.set(key, { at, id: entry.id });
  }
  const ordered = [...groups.values()].sort((a, b) => {
    const na = newest.get(a.key);
    const nb = newest.get(b.key);
    return (nb?.at ?? 0) - (na?.at ?? 0) || (nb?.id ?? 0) - (na?.id ?? 0);
  });
  return elsewhere.entries.length > 0 ? [...ordered, elsewhere] : ordered;
}

function dayLabel(at: Date, now: number): string {
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  if (at.toDateString() === today.toDateString()) return t("Today");
  if (at.toDateString() === yesterday.toDateString()) return t("Yesterday");
  return fmtDate(at);
}


