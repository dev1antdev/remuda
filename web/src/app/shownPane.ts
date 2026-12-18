// Which pane is on screen for a request: the one asked for while the roster has it, else the pane last on screen while
// it is there, else the one nearest it — same tab, same workspace (the tab to the right, else the left), same folder,
// same machine (the card below, else the one above, as the sidebar drew them) — else the first agent pane, else the
// first pane. The fallbacks leave out the floating terminal's shell, which is the drawer's even once an agent was
// started in it. The pure part of app/current.ts.

import type { Machine, Pane, Session, Tab } from "@/features/roster/api";
import { tabPane } from "@/features/roster/tabs";
import { cardTarget, folderOf, type WorkspaceItem } from "@/features/roster/workspaces";
import type { Selection } from "./store";

export type Located = { machine: Machine; session: Session; tab: Tab; pane: Pane };

// SidebarOrder lays a machine's workspaces out as its sidebar draws them
export type SidebarOrder = (machine: Machine) => WorkspaceItem[];

const matches = (x: Located, r: Selection) => x.machine.id === r.machineId && x.pane.id === r.paneId;
const findPane = (panes: Located[], machineId: string, paneId: string) => panes.find((x) => x.machine.id === machineId && x.pane.id === paneId);

// outward lists the items after `at` nearest first, then the ones before it nearest first: i+1, i+2, …, i-1, i-2, …
function outward<T>(list: T[], at: number): T[] {
  return [...list.slice(at + 1), ...list.slice(0, at).reverse()];
}

// nearest is the pane closest to `gone` that the new roster still has: its tab's neighbour, else its workspace's
// neighbouring tab (what a click on it opens), else the workspace beside it in the same folder, else the card beside
// it on the same machine, in the sidebar's order as that was drawn
function nearest(panes: Located[], gone: Located, order: SidebarOrder): Located | null {
  const paneAt = gone.tab.panes.findIndex((p) => p.id === gone.pane.id);
  if (paneAt >= 0) {
    for (const p of outward(gone.tab.panes, paneAt)) {
      const hit = findPane(panes, gone.machine.id, p.id);
      if (hit) return hit;
    }
  }
  const tabAt = gone.session.tabs.findIndex((t) => t.id === gone.tab.id);
  if (tabAt >= 0) {
    for (const t of outward(gone.session.tabs, tabAt)) {
      const tab = panes.find((x) => x.machine.id === gone.machine.id && x.tab.id === t.id)?.tab;
      const p = tab && tabPane(tab);
      const hit = p && findPane(panes, gone.machine.id, p.id);
      if (hit) return hit;
    }
  }
  const shown = order(gone.machine);
  const at = shown.findIndex((item) => item.session.id === gone.session.id);
  if (at < 0) return null;
  const now = panes.find((x) => x.machine.id === gone.machine.id)?.machine;
  if (!now) return null;
  const shownNow = order(now);
  const walk = (items: WorkspaceItem[]): Located | null => {
    for (const item of items) {
      if (!panes.some((x) => x.machine.id === gone.machine.id && x.session.id === item.session.id)) continue;
      const beside = shownNow.find((x) => x.session.id === item.session.id);
      const target = beside && cardTarget(beside);
      const hit = target && findPane(panes, gone.machine.id, target);
      if (hit) return hit;
    }
    return null;
  };
  const folder = folderOf(gone.session);
  const sameFolder = folder ? shown.filter((item) => folderOf(item.session) === folder) : [];
  const folderAt = sameFolder.findIndex((item) => item.session.id === gone.session.id);
  if (folderAt >= 0) {
    const hit = walk(outward(sameFolder, folderAt));
    if (hit) return hit;
  }
  return walk(outward(shown, at));
}

export function shownPane(panes: Located[], requested: Selection | null, last: Located | null = null, order: SidebarOrder = () => []): Located | null {
  const asked = requested && panes.find((x) => matches(x, requested));
  if (asked) return asked;
  const kept = last && findPane(panes, last.machine.id, last.pane.id);
  if (kept) return kept;
  return (last && nearest(panes, last, order)) ?? panes.find((x) => x.pane.agent && !x.session.scratch) ?? panes.find((x) => !x.session.scratch) ?? null;
}

// heldSelection is the selection a press keeps when nothing was asked for: the pane on screen, else null — so a
// background start never takes the place of the pane the person is looking at
export function heldSelection(requested: Selection | null, shown: Located | null): Selection | null {
  if (requested || !shown) return null;
  return { machineId: shown.machine.id, paneId: shown.pane.id };
}
