// What a Fleet card says about a machine, as the person reads it: the bars (the terminals' weight on it, else the host's
// own load and disk from the vitals), who runs there, the update line and the one button beside it, and what an away
// machine tells. The pure part.

import type { Concern } from "@/features/roster/concerns";
import type { Health, Machine } from "@/features/roster/api";
import { t, tn } from "@/lib/i18n";
import { ago } from "@/lib/time";
import { cpuLevel, cpuWords, memLevel, memWords, type Level, type Usage } from "./load";

export type Bar = { key: "cpu" | "memory" | "load" | "disk"; label: string; words: string; share: number; tone: Level };

const clamp = (share: number): number => Math.max(0, Math.min(1, share));
const levelOf = (share: number, amber: number, red: number): Level => (share >= red ? "red" : share >= amber ? "amber" : "");

// cardBars are the card's bars: Processor and Memory as the machine's terminals weigh on it when remuda read them, else
// — a viewer link, a Windows PC, a read not in yet — the host's Load against its cores and its Disk from the vitals
export function cardBars(usage: Usage | undefined, health: Health | undefined): Bar[] {
  if (usage) {
    const memory = usage.mem_kb > 0 ? usage.total.rss_kb / usage.mem_kb : 0;
    return [
      { key: "cpu", label: t("Processor"), words: usage.cpu_known ? cpuWords(usage.total.cpu) : "…", share: usage.cpu_known ? clamp(usage.total.cpu / 100) : 0, tone: usage.cpu_known ? cpuLevel(usage.total.cpu) : "" },
      { key: "memory", label: t("Memory"), words: t("{used} of {total}", { used: memWords(usage.total.rss_kb), total: memWords(usage.mem_kb) }), share: clamp(memory), tone: memLevel(usage.total.rss_kb, usage.mem_kb) },
    ];
  }
  if (!health || health.error) return [];
  const load = health.load1 / (health.cores || 1);
  return [
    { key: "load", label: t("Load"), words: health.cores ? t("{load} on {n} cores", { load: health.load1.toFixed(2), n: health.cores }) : health.load1.toFixed(2), share: clamp(load), tone: levelOf(load, 0.7, 1) },
    { key: "disk", label: t("Disk"), words: t("{used}% used · {free} GB free", { used: health.disk_used_pct, free: health.disk_free_gb.toFixed(0) }), share: clamp(health.disk_used_pct / 100), tone: levelOf(health.disk_used_pct, 80, 90) },
  ];
}

// Running is who is at work on a machine: its agents (a pane that runs one), how many of them work, and its workspaces
export type Running = { agents: number; working: number; workspaces: number };

export function runningOn(machine: Machine): Running {
  const panes = machine.sessions.flatMap((session) => session.tabs.flatMap((tab) => tab.panes)).filter((pane) => !!pane.agent);
  return { agents: panes.length, working: panes.filter((pane) => pane.radar?.state === "working").length, workspaces: machine.sessions.length };
}

export function runningWords(running: Running): string {
  if (running.agents === 0) return t("No agent runs here");
  const agents = tn(running.agents, "{n} agent", "{n} agents");
  return running.working > 0 ? t("{agents}, {working} at work", { agents, working: running.working }) : agents;
}

// awayWords is what a machine that does not answer tells: since when it was last read and that its agents go on
export function awayWords(machine: Machine, now = Date.now()): string {
  if (machine.state === "connecting") return t("Connecting…");
  const at = machine.health?.at;
  const since = at ? t("Last read {ago}", { ago: ago(at, now) }) : t("Not reached yet");
  return `${since} · ${t("its agents keep running")}`;
}

// Offer is the one button a card carries: an update when one is on offer, Reconnect for a machine in error, else a look
export type Offer = "update" | "reconnect" | "check";

export function offerOf(machine: Machine, list: Concern[], viewOnly: boolean): Offer | null {
  if (viewOnly) return null;
  if (machine.state === "error") return "reconnect";
  if (machine.state !== "connected") return null;
  return list.some((c) => c.update) ? "update" : "check";
}

export const offerWords = (offer: Offer): string => (offer === "update" ? t("Update…") : offer === "reconnect" ? t("Reconnect") : t("Check for updates"));

// updateLine is the card's line about what is out of date or wants a look: the first concern in its words with a count
// of the others, "All up to date" when none stands, nothing said while the vitals are not read
export function updateLine(list: Concern[], read: boolean): string {
  if (list.length === 0) return read ? t("All up to date") : t("Vitals not read yet");
  return list.length === 1 ? list[0]!.text : t("{first} · and {n} more", { first: list[0]!.text, n: list.length - 1 });
}
