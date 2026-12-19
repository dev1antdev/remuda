// The pane on screen: the one requested when the roster still has it, else the pane last on screen while it is there,
// else the nearest to it, else the first agent pane, else the first pane (shownPane.ts: the floating terminal's own
// shell is never a fallback).

import { useMemo } from "react";
import type { Machine } from "@/features/roster/api";
import { DEFAULT_RADAR, type RadarPrefs } from "@/features/roster/radar";
import { DEFAULT_SHARING, SHARING_KEY, hidesFolder, sharingOf } from "@/features/roster/sharing";
import { entries, entryItems, folderOf as workspaceFolder } from "@/features/roster/workspaces";
import { useRoster } from "@/features/roster/useRoster";
import { readPref } from "@/lib/prefs";
import { shownPane, type Located, type SidebarOrder } from "./shownPane";
import { app } from "./store";

export type { Located } from "./shownPane";

export function allPanes(machines: Machine[]): Located[] {
  const out: Located[] = [];
  for (const machine of machines) for (const session of machine.sessions) for (const tab of session.tabs) for (const pane of tab.panes) out.push({ machine, session, tab, pane });
  return out;
}

export function useAllPanes(): Located[] {
  const { machines } = useRoster();
  return useMemo(() => allPanes(machines), [machines]);
}

// sidebarOrder is a machine's workspaces as its sidebar draws them, for the pref of its order and the screen-sharing mode
const sidebarOrder: SidebarOrder = (machine) => {
  const prefs = readPref<RadarPrefs>("radar", DEFAULT_RADAR);
  const sharing = sharingOf(readPref(SHARING_KEY, DEFAULT_SHARING));
  return entries(machine, prefs, (s) => hidesFolder(sharing, machine.id, workspaceFolder(s))).flatMap(entryItems);
};

// lastShown is the derivation's one memory: the pane last on screen with the roster it was in, since the place of a
// pane that went is known only from the roster it was in; it is kept while the roster is empty
let lastShown: Located | null = null;

export function useCurrent(): Located | null {
  const panes = useAllPanes();
  const requested = app.use((s) => s.requested);
  return useMemo(() => {
    const shown = shownPane(panes, requested, lastShown, sidebarOrder);
    if (shown) lastShown = shown;
    return shown;
  }, [panes, requested]);
}

// the folder a pane works in: the workspace's checkout, else the pane's cwd
export const folderOf = (x: Located) => x.session.dir || x.pane.cwd;
