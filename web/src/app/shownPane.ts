// Which pane is on screen for a request: the one asked for while the roster has it, else the first agent pane, else the
// first pane. The fallbacks leave out the floating terminal's shell, which is the drawer's even once an agent was
// started in it. The pure part of app/current.ts.

import type { Machine, Pane, Session, Tab } from "@/features/roster/api";
import type { Selection } from "./store";

export type Located = { machine: Machine; session: Session; tab: Tab; pane: Pane };

const matches = (x: Located, r: Selection) => x.machine.id === r.machineId && x.pane.id === r.paneId;

export function shownPane(panes: Located[], requested: Selection | null): Located | null {
  return (requested && panes.find((x) => matches(x, requested))) ?? panes.find((x) => x.pane.agent && !x.session.scratch) ?? panes.find((x) => !x.session.scratch) ?? null;
}

// heldSelection is the selection a press keeps when nothing was asked for: the pane on screen, else null — so a
// background start never takes the place of the pane the person is looking at
export function heldSelection(requested: Selection | null, shown: Located | null): Selection | null {
  if (requested || !shown) return null;
  return { machineId: shown.machine.id, paneId: shown.pane.id };
}
