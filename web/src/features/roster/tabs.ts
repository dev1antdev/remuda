// What a workspace's tab says above the pane: the agent it runs by its logo and name, or "terminal" for a shell, a
// name of the person's own over either; two tabs that would read the same are told apart by the core's number.

import { t, tn } from "@/lib/i18n";
import { VENDOR_NAME } from "@/ui/brand";
import type { Pane, Status, Tab } from "./api";

export type TabFace = { label: string; agent: string };

// STATUS_WORDS is what a status says in words, on the strip and in the agent picker
export const STATUS_WORDS: Record<Status, string> = {
  run: t("working"),
  input: t("needs you"),
  idle: t("ready"),
  done: t("done"),
  shell: t("shell"),
};

// tabPane is the pane a click on a tab opens: its focused one, else its first
export const tabPane = (tab: Tab): Pane | undefined => tab.panes.find((p) => p.focused) ?? tab.panes[0];

// tabAgent is the agent a tab runs: its focused pane's, else the first agent pane's, "" for a tab of shells
export function tabAgent(tab: Tab): string {
  const focused = tab.panes.find((p) => p.focused && p.agent);
  return (focused ?? tab.panes.find((p) => p.agent))?.agent ?? "";
}

// tabFaces names every tab of a workspace, by tab id; masked leaves out the names the person gave (screen-sharing mode)
export function tabFaces(tabs: Tab[], masked = false): Map<string, TabFace> {
  const faces = new Map<string, TabFace>();
  for (const tab of tabs) {
    const agent = tabAgent(tab);
    const label = tab.named && !masked ? tab.label : agent ? (VENDOR_NAME[agent] ?? agent) : t("terminal");
    faces.set(tab.id, { label, agent });
  }
  const seen = new Map<string, number>();
  for (const face of faces.values()) seen.set(face.label, (seen.get(face.label) ?? 0) + 1);
  for (const tab of tabs) {
    const face = faces.get(tab.id)!;
    if ((!tab.named || masked) && seen.get(face.label)! > 1) faces.set(tab.id, { ...face, label: `${face.label} ${tab.number}` });
  }
  return faces;
}

// paneWords is what the header calls the pane on screen: its tab's own words for a tab of one pane, else the pane's
// agent by its vendor's name, "terminal" for a shell
export function paneWords(tabs: Tab[], tab: Tab, pane: Pane, masked = false): string {
  const face = tab.panes.length === 1 ? tabFaces(tabs, masked).get(tab.id)?.label : undefined;
  return face ?? (pane.agent ? (VENDOR_NAME[pane.agent] ?? pane.agent) : t("terminal"));
}

// pickerRows is the agent picker's list: a row per pane of every tab, in the strip's order — a tab of one pane by its
// face, a split tab's panes as "face · pane" — the pane on screen marked; a tab with no pane is left out
export type PickerRow = { paneId: string; label: string; agent: string; status: Status; on: boolean };

export function pickerRows(tabs: Tab[], pane: Pane, masked = false): PickerRow[] {
  const faces = tabFaces(tabs, masked);
  const rows: PickerRow[] = [];
  for (const tab of tabs) {
    if (!tab.panes.length) continue;
    const face = faces.get(tab.id)!;
    if (tab.panes.length === 1) {
      const p = tab.panes[0]!;
      rows.push({ paneId: p.id, label: face.label, agent: p.agent, status: tab.status, on: p.id === pane.id });
      continue;
    }
    for (const p of tab.panes) {
      const own = masked ? (p.agent ? (VENDOR_NAME[p.agent] ?? p.agent) : t("terminal")) : p.title || (p.agent ? (VENDOR_NAME[p.agent] ?? p.agent) : t("terminal"));
      rows.push({ paneId: p.id, label: `${face.label} · ${own}`, agent: p.agent, status: p.status, on: p.id === pane.id });
    }
  }
  return rows;
}

// othersNeedYou: another pane of the workspace waits on the person — the picker's dot, as the strip's dots said
export function othersNeedYou(tabs: Tab[], pane: Pane): boolean {
  return tabs.some((tab) => tab.panes.some((p) => p.id !== pane.id && p.status === "input"));
}

// closeTabAsk is the confirm before a tab closes: the tab named as the strip names it (no name of the person's own while
// the screen is shared), or, for the last one, the workspace that closes with it
export function closeTabAsk(tabs: Tab[], tab: Tab, masked: boolean, workspace: string): string {
  if (tabs.length === 1) return t("Close the last tab? Workspace “{workspace}” closes with it.", { workspace });
  const name = tabFaces(tabs, masked).get(tab.id)?.label ?? String(tab.number);
  return tn(tab.panes.length, "Close tab “{tab}”? Its {n} pane and agent stop.", "Close tab “{tab}”? Its {n} panes and agents stop.", { tab: name });
}
