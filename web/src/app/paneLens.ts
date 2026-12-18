// A pane's lenses: an agent's conversation, its terminal, its folder's changes and its checkout's history (Git). A shell
// — a pane with no agent — has its terminal alone: there is no conversation to read, and its folder's changes and
// history are an agent tab's or the Review mode's. The store keeps the lens asked for, so an agent's tab comes back on it after a shell's.

import { stepChoice } from "@/features/settings/themeCards";
import type { Lens } from "./store";

const ALL: Lens[] = ["chat", "terminal", "changes", "git"];

// LENSES is every lens of an agent's pane, in the header's order
export const LENSES: Lens[] = ALL;

// lensesOf lists the lenses a pane has, by its agent ("" for a shell)
export const lensesOf = (agent: string): Lens[] => (agent ? ALL : ["terminal"]);

// lensTabId and lensPanelId name a lens's tab and the panel it labels
export const lensTabId = (lens: Lens) => `lens-tab-${lens}`;
export const lensPanelId = (lens: Lens) => `lens-panel-${lens}`;

// stepLens is where ← → Home and End take the lens switch's focus over the enabled lenses: the arrows round and round,
// Home and End to the ends — null for any other key (↑ ↓ belong to the Changes lens)
export function stepLens(enabled: Lens[], from: Lens, key: string): Lens | null {
  if (enabled.length === 0) return null;
  if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") return null;
  if (!enabled.includes(from)) return key === "ArrowRight" || key === "Home" ? enabled[0]! : enabled[enabled.length - 1]!;
  return stepChoice(enabled, from, key);
}

// lensOn is the lens a pane shows for the one asked: that one when the pane has it, else its terminal
export const lensOn = (asked: Lens, agent: string): Lens => (lensesOf(agent).includes(asked) ? asked : "terminal");

// keepsTerminal says whether a pane keeps its terminal as an agent starts in it: one that came on screen as a shell —
// the person typed `claude` at its prompt and is looking at it start — and not an agent's pane that was a shell for a
// moment (a restart leaves its agent and resumes it), which goes back to the lens asked
export const keepsTerminal = (openedAsShell: boolean, agent: string): boolean => openedAsShell && !!agent;
