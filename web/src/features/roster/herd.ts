// The herd: every agent of every connected machine as one list of rows, sorted for the person's attention — who needs an
// answer, who works, who finished, who rests — or gathered by project. The one place that says which group an agent is
// in, how the rows are ordered, what the row's single fact is, and the order Alt+N, Alt+[ and Alt+] walk. Pure.

import { t, tn } from "@/lib/i18n";
import { resetForHit, resetTime } from "@/features/usage/limits";
import type { FolderIconRef, LimitWindow, Machine, Pane, Session, Tab } from "./api";
import { agentKey, needsYou, shapeOf, type Shape } from "./sidebarAgents";
import type { Display } from "./radar";
import { basename } from "@/lib/text";
import { folderOf, shortAge, stoppedOnLimit } from "./workspaces";

export type Grouping = "attention" | "project";
export type HerdGroupKey = "needs" | "working" | "ready" | "resting";
export const GROUPINGS: Grouping[] = ["attention", "project"];
export const GROUPING_KEY = "sidebar.group";

// HerdRow is one line of the herd: an agent, an agent put to sleep, or — for a workspace with neither — its shell
export type HerdRow = {
  key: string; // agentKey(machine.id, pane.id)
  machine: Machine;
  session: Session;
  tab: Tab;
  pane: Pane;
  kind: "agent" | "asleep" | "shell";
  group: HerdGroupKey;
  shape: Shape;
  pinned: boolean;
  at?: number; // since a wait or a turn began, else the last activity: the age and the order of a waiting row
  last: number; // the liveliness the rows of a group are ordered by: a working row is the liveliest of all
};

export type HerdFolder = { path: string; name: string; icon?: FolderIconRef };
export type HerdGroup = { key: string; title: string; machine?: Machine; folder?: HerdFolder; rows: HerdRow[] };

const RANK: Record<HerdGroupKey, number> = { needs: 0, working: 1, ready: 2, resting: 3 };

// groupOf says which group an agent's pane stands in
function groupOf(pane: Pane): HerdGroupKey {
  if (pane.agent && (needsYou(pane) || stoppedOnLimit(pane))) return "needs";
  const state = pane.radar?.state;
  if (pane.agent && state === "working") return "working";
  if (pane.agent && state === "done") return "ready";
  return "resting";
}

// lastOf is the liveliness of a pane: a working one the liveliest, the rest by their last turn, an agent asleep by its moment
const lastOf = (pane: Pane): number => (pane.asleep && !pane.agent ? Date.parse(pane.asleep.at) || 0 : pane.radar?.state === "working" ? Number.MAX_SAFE_INTEGER : (pane.radar?.last_active ?? 0));

// atOf is the moment a row's age counts from: the wait, the work, else the last activity
function atOf(pane: Pane): number | undefined {
  if (pane.asleep && !pane.agent) return Date.parse(pane.asleep.at) || undefined;
  const radar = pane.radar;
  if (!radar) return undefined;
  if ((radar.state === "working" || radar.state === "blocked") && radar.since) return radar.since;
  return radar.since && radar.alert ? radar.since : radar.last_active || undefined;
}

// herdRows is every row of the connected machines, ordered as the herd draws them: by group, a pinned agent first inside
// its group (pin order), then — Needs you — the oldest wait first, the rest the most recent activity first, ties in the
// roster's order. The floating terminal's scratch session is not listed; a machine away contributes nothing.
export function herdRows(machines: Machine[], pins: string[]): HerdRow[] {
  const rows: (HerdRow & { index: number })[] = [];
  for (const machine of machines) {
    if (machine.state !== "connected") continue;
    for (const session of machine.sessions) {
      if (session.scratch) continue;
      let any = false;
      for (const tab of session.tabs)
        for (const pane of tab.panes) {
          const kind = pane.agent ? "agent" : pane.asleep ? "asleep" : null;
          if (!kind) continue;
          any = true;
          const key = agentKey(machine.id, pane.id);
          rows.push({ key, machine, session, tab, pane, kind, group: groupOf(pane), shape: shapeOf(pane, (pane.radar?.state ?? "idle") as Display), pinned: pins.includes(key), at: atOf(pane), last: lastOf(pane), index: rows.length });
        }
      const lead = session.tabs[0]?.panes[0];
      if (!any && lead) {
        const key = agentKey(machine.id, lead.id);
        const slept = session.asleep ? Date.parse(session.asleep.at) || undefined : undefined;
        rows.push({ key, machine, session, tab: session.tabs[0]!, pane: lead, kind: "shell", group: "resting", shape: session.asleep ? "asleep" : "idle", pinned: pins.includes(key), at: slept, last: slept ?? 0, index: rows.length });
      }
    }
  }
  const pinAt = (row: HerdRow) => (row.pinned ? pins.indexOf(row.key) : Infinity);
  const within = (a: HerdRow, b: HerdRow) => (a.group === "needs" ? (a.at ?? Infinity) - (b.at ?? Infinity) : b.last - a.last);
  rows.sort((a, b) => RANK[a.group] - RANK[b.group] || pinAt(a) - pinAt(b) || within(a, b) || a.index - b.index);
  return rows.map(({ index: _, ...row }) => row);
}

const GROUP_TITLES: Record<HerdGroupKey, () => string> = {
  needs: () => t("Needs you"),
  working: () => t("Working"),
  ready: () => t("Ready"),
  resting: () => t("Resting"),
};

// folderNameOf names a workspace's project: its folder's last part, else its repository's name, else the workspace's own
export const folderNameOf = (s: Session): string => basename(folderOf(s)) || s.worktree?.repo_name || s.name;

// herdGroups gathers the rows: by attention the four groups in order, none that is empty; by project one group per
// machine and folder, the liveliest project first, the rows inside in the herd's order. `order` is the machines in the
// person's order, which ties between projects fall back on.
export function herdGroups(rows: HerdRow[], grouping: Grouping, order: Machine[]): HerdGroup[] {
  if (grouping === "attention") {
    return (Object.keys(RANK) as HerdGroupKey[])
      .map((key) => ({ key, title: GROUP_TITLES[key](), rows: rows.filter((row) => row.group === key) }))
      .filter((group) => group.rows.length > 0);
  }
  const groups = new Map<string, HerdGroup & { best: number }>();
  for (const row of rows) {
    const path = folderOf(row.session);
    const key = `${row.machine.id}|${path || row.session.id}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, title: folderNameOf(row.session), machine: row.machine, folder: { path, name: folderNameOf(row.session), icon: row.session.icon }, rows: [], best: 0 };
      groups.set(key, group);
    }
    group.folder!.icon ??= row.session.icon;
    group.rows.push(row);
    group.best = Math.max(group.best, row.last);
  }
  const machineAt = (group: HerdGroup) => order.findIndex((m) => m.id === group.machine?.id);
  return [...groups.values()].sort((a, b) => b.best - a.best || machineAt(a) - machineAt(b)).map(({ best: _, ...group }) => group);
}

// Datum is the one fact at a row's right edge, with the words that name it for a reader
export type Datum = { text: string; label: string };

// datumOf says it by the row's group: a wait its age (a plan-limit stop the time it resumes), work its context share, a
// finish the files changed since the person looked or the pull request it opened, a rest its age
export function datumOf(row: HerdRow, now: number, windows: LimitWindow[]): Datum {
  const age = shortAge(row.at ?? (row.last && row.last < Number.MAX_SAFE_INTEGER ? row.last : undefined), now);
  const aged = (label: string): Datum => ({ text: age, label: age ? `${label} ${age}` : label });
  if (row.group === "needs") {
    if (stoppedOnLimit(row.pane) && !row.pane.radar?.alert && row.pane.radar?.state !== "blocked") {
      const reset = resetForHit(windows, row.pane.agent);
      if (reset) {
        const time = resetTime(reset, now);
        return { text: t("till {time}", { time }), label: t("Plan limit, resumes {time}", { time }) };
      }
    }
    return aged(t("Waiting"));
  }
  if (row.group === "working") {
    const usage = row.pane.usage;
    const share = usage && usage.window > 0 ? Math.round((100 * usage.context) / usage.window) : 0;
    return share > 0 ? { text: `${share}%`, label: t("Context {pct}% full", { pct: share }) } : aged(t("Working for"));
  }
  if (row.group === "ready") {
    const fresh = row.session.review?.fresh ?? 0;
    if (fresh > 0) return { text: tn(fresh, "{n} file", "{n} files"), label: tn(fresh, "{n} file changed since you last reviewed", "{n} files changed since you last reviewed") };
    const pr = row.pane.pr;
    if (pr) return { text: pr.label, label: pr.label };
    return aged(t("Done"));
  }
  return aged(row.kind === "asleep" || row.shape === "asleep" ? t("Asleep since") : t("Last active"));
}

// walkOrder is every agent in the order the herd draws them by attention: Needs you first, oldest wait first, then the
// rest in group order, a pinned one first inside its group — each once, the shells left out
export function walkOrder(machines: Machine[], pins: string[]): { machineId: string; paneId: string }[] {
  return herdRows(machines, pins)
    .filter((row) => row.kind !== "shell")
    .map((row) => ({ machineId: row.machine.id, paneId: row.pane.id }));
}
