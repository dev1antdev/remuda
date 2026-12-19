// The browser tab's badge: the title counts the agents that need the person — a question open, a watchdog note, a
// finish not looked at — and the favicon wears the colour of the most pressing need by meaning: amber for a question,
// red for a note, green for a finish. The Mac app's bridge keeps its own names for the same meanings. The pure part;
// useBadge draws it.

import type { Machine, Pane } from "@/features/roster/api";
import { displayOf, type RadarPrefs } from "@/features/roster/radar";
import { agentKey, waitingAgents } from "@/features/roster/sidebarAgents";
import type { ShellTone } from "@/lib/shell";

export type Need = "question" | "note" | "done";
export type Badge = { count: number; need: Need | null };

export const BASE_TITLE = "remuda";
const RANK: Record<Need, number> = { note: 3, question: 2, done: 1 };

// SHELL_TONE keeps the Mac app's bridge names, unchanged: red a question, amber a watchdog note, green a finish
export const SHELL_TONE: Record<Need, ShellTone> = { question: "red", note: "amber", done: "green" };

// titleFor is the tab's title: the count in front while anyone needs the person
export function titleFor(count: number): string {
  return count > 0 ? `(${count}) ${BASE_TITLE}` : BASE_TITLE;
}

// needsMe is an agent waiting for the person: a question open, a watchdog note, or a finish nobody has looked at yet
export function needsMe(pane: Pane, radar: RadarPrefs, now: number): boolean {
  if (pane.radar?.alert) return true;
  const d = displayOf(pane, radar, now);
  return d === "blocked" || d === "done";
}

// needingMe is every agent on a connected machine that needs the person, each once: the Needs-you queue in its order
// first, then the other needs in the roster's order; Alt+N walks it
export function needingMe(machines: Machine[], radar: RadarPrefs, now: number): { machineId: string; paneId: string }[] {
  const queued = waitingAgents(machines).map((w) => ({ machineId: w.machine.id, paneId: w.pane.id }));
  const seen = new Set(queued.map((a) => agentKey(a.machineId, a.paneId)));
  const out = [...queued];
  for (const machine of machines) {
    if (machine.state !== "connected") continue;
    for (const session of machine.sessions)
      for (const tab of session.tabs)
        for (const pane of tab.panes) {
          if (!needOf(pane, radar, now)) continue;
          const key = agentKey(machine.id, pane.id);
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ machineId: machine.id, paneId: pane.id });
        }
    }
  return out;
}

// needOf is the need one agent has for the person, nothing when it needs nobody
export function needOf(pane: Pane, radar: RadarPrefs, now: number): Need | null {
  if (!pane.agent || !needsMe(pane, radar, now)) return null;
  if (pane.radar?.alert) return "note";
  const display = displayOf(pane, radar, now);
  if (display === "blocked") return "question";
  return "done";
}

// pressing is the more urgent of two needs
export function pressing(a: Need | null, b: Need | null): Need | null {
  if (!a) return b;
  if (!b) return a;
  return RANK[b] > RANK[a] ? b : a;
}

// badgeOf counts the agents on connected machines that need the person and the need of the most pressing of them;
// except leaves one pane out — the pane on screen, for the indicator in full screen
export function badgeOf(machines: Machine[], radar: RadarPrefs, now: number, except?: { machineId: string; paneId: string } | null): Badge {
  const badge: Badge = { count: 0, need: null };
  for (const machine of machines) {
    if (machine.state !== "connected") continue;
    for (const session of machine.sessions)
      for (const tab of session.tabs)
        for (const pane of tab.panes) {
          if (except && except.machineId === machine.id && except.paneId === pane.id) continue;
          const need = needOf(pane, radar, now);
          if (!need) continue;
          badge.count++;
          badge.need = pressing(badge.need, need);
        }
  }
  return badge;
}

// sameBadge says whether two readings would draw the same tab
export const sameBadge = (a: Badge, b: Badge): boolean => a.count === b.count && a.need === b.need;
