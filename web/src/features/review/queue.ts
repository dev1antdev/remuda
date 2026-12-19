// The review queue: every workspace with uncommitted work — the ones rejected at the last look whose agent says it is
// ready again first (listed even with everything committed), then the ones with changes since the reviewer looked,
// then the rest; within each, the riskiest first, and the roster's order otherwise. Pure over the roster, tested;
// ReviewQueue.tsx draws it.

import type { Machine, Pane, Risk, Session } from "@/features/roster/api";
import { scoreOf } from "./risk";

export type QueueItem = {
  key: string; // machine|workspace
  machine: Machine;
  session: Session;
  dir: string;
  pane: Pane | null; // the workspace's first agent pane, else its first pane: whose Changes lens this is
  fresh: number; // files moved since the last look
  changed: number; // files changed against HEAD, untracked ones too
  ready: boolean; // rejected at the last look, and the agent says it is ready for another
  risk?: Risk; // how risky the review is, and why
};

export type QueueState = { kind: "loading" | "offline" | "empty" | "list"; unreachable: Machine[] };

// queueState is what the Review place shows: a first read under way or failed, nothing to review, or the list; and the
// machines whose workspaces it could not list
export function queueState(loaded: boolean, offline: boolean, machines: Machine[], queue: QueueItem[]): QueueState {
  if (!loaded) return { kind: offline ? "offline" : "loading", unreachable: [] };
  return {
    kind: queue.length ? "list" : "empty",
    unreachable: machines.filter((m) => m.state !== "connected"),
  };
}

export function reviewQueue(machines: Machine[]): QueueItem[] {
  const items: QueueItem[] = [];
  for (const machine of machines) {
    if (machine.state !== "connected") continue;
    for (const session of machine.sessions) {
      if (!session.dir || !session.review || (session.review.changed === 0 && !session.review.ready)) continue;
      const panes = session.tabs.flatMap((tab) => tab.panes);
      items.push({ key: `${machine.id}|${session.id}`, machine, session, dir: session.dir, pane: panes.find((pane) => pane.agent) ?? panes[0] ?? null, fresh: session.review.fresh, changed: session.review.changed, ready: Boolean(session.review.ready), risk: session.review.risk });
    }
  }
  return items.sort((a, b) => Number(b.ready) - Number(a.ready) || Number(b.fresh > 0) - Number(a.fresh > 0) || scoreOf(b.risk) - scoreOf(a.risk));
}
