// A turn's tool calls drawn as cards: every run of consecutive calls is one bordered card, a line a call with how it went —
// done, failed, still running — what it was about, how long it took; once two or more calls of a run are settled, they
// fold behind one summary line (foldRun). After Orchi's chat. Pure; ToolCard.tsx draws it.

import type { Part } from "./api";
import { toolLabel } from "./footprint";
import type { Shell } from "./shells";

export type Indexed = { part: Part; index: number };

// Piece is what a turn draws in order: a part on its own, or a card of calls (the thinking between them riding along)
export type Piece = { kind: "part"; item: Indexed } | { kind: "card"; items: Indexed[] };

// pieces groups a turn's parts: a run of tool calls with nothing but thinking between them is one card; the thinking
// before the first call or after the last stays outside, as does every text and message
export function pieces(parts: Part[]): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  while (i < parts.length) {
    if (parts[i]!.type !== "tool") {
      out.push({ kind: "part", item: { part: parts[i]!, index: i } });
      i++;
      continue;
    }
    let end = i;
    for (let j = i + 1; j < parts.length; j++) {
      const type = parts[j]!.type;
      if (type === "tool") end = j;
      else if (type !== "thinking") break;
    }
    const items: Indexed[] = [];
    for (let j = i; j <= end; j++) items.push({ part: parts[j]!, index: j });
    out.push({ kind: "card", items });
    i = end + 1;
  }
  return out;
}

export type CallState = "done" | "failed" | "running" | "unanswered";

// callState is how a call went: its result in, failed, still running while the agent works, else never answered (a turn
// cut off, a call refused before it ran)
export function callState(part: Part, live: boolean): CallState {
  if (part.is_error) return "failed";
  if (part.output !== undefined) return "done";
  return live ? "running" : "unanswered";
}

// callStateOf is callState for a call that may have started a background shell: its result came at once, so its mark
// goes by the shell, still running until the agent says how it ended
export function callStateOf(part: Part, live: boolean, shell?: Shell): CallState {
  if (!shell) return callState(part, live);
  if (shell.status === "running") return "running";
  if (shell.status === "failed" || shell.status === "killed") return "failed";
  return "done";
}

// RunFold is what a run of tool calls folds behind one summary line: the items a closed fold still shows under it
// (calls running or unanswered, failures no later identical call fixed), the calls it hides, their distinct tools,
// how many of those failures a later identical call fixed, and the seconds they took together
export type RunFold = { pinned: Indexed[]; calls: number; names: string[]; fixed: number; took: number };

// foldRun decides what of a run settles behind the summary line — a settled call is one done, or a failure recovered
// by a later identical call, and thinking folds with them; null when fewer than two calls would settle
export function foldRun(items: Indexed[], stateOf: (part: Part) => CallState, recovered: ReadonlySet<number>): RunFold | null {
  const fold: RunFold = { pinned: [], calls: 0, names: [], fixed: 0, took: 0 };
  for (const item of items) {
    if (item.part.type !== "tool") continue;
    const state = stateOf(item.part);
    const fixed = state === "failed" && recovered.has(item.index);
    if (state !== "done" && !fixed) {
      fold.pinned.push(item);
      continue;
    }
    fold.calls++;
    if (fixed) fold.fixed++;
    const name = toolLabel(item.part).name;
    if (!fold.names.includes(name)) fold.names.push(name);
    fold.took += item.part.took ?? 0;
  }
  return fold.calls < 2 ? null : fold;
}

const NO_RETRIES: ReadonlySet<number> = new Set();

// retryTagged is the indices of the recovered failures whose own call line names "fixed on retry": none inside a fold,
// whose summary already says how many failures a retry fixed
export function retryTagged(items: Indexed[], fold: RunFold | null, recovered: ReadonlySet<number>): ReadonlySet<number> {
  if (fold || recovered.size === 0) return NO_RETRIES;
  const out = new Set<number>();
  for (const item of items) if (recovered.has(item.index)) out.add(item.index);
  return out;
}
