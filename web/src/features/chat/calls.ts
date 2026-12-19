// What a turn's tool calls add up to: how many failed without a later identical success fixing them, which failures a
// later identical call fixed, and how many calls repeated an earlier one of the same turn exactly.

import type { Part, Turn } from "./api";
import { callState, type CallState } from "./toolRuns";
import { t, tn } from "@/lib/i18n";

export type CallStats = { failed: number; recovered: number; repeated: number };

// retriesOf pairs each failed tool call of a turn with the first later call of the same tool and input (callKey) that
// ended done; a failure fixed any other way stays unresolved
export function retriesOf(parts: Part[], stateOf: (part: Part) => CallState = (part) => callState(part, false)): Map<number, number> {
  const keys = parts.map((part) => (part.type === "tool" ? callKey(part) : ""));
  const out = new Map<number, number>();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.type !== "tool" || stateOf(part) !== "failed") continue;
    for (let j = i + 1; j < parts.length; j++) {
      const later = parts[j]!;
      if (later.type === "tool" && keys[j] === keys[i] && stateOf(later) === "done") {
        out.set(i, j);
        break;
      }
    }
  }
  return out;
}

// recoveredCalls is the index of every failed tool call of a turn that a later call with the same tool and input
// (callKey) ended done
export function recoveredCalls(parts: Part[], stateOf: (part: Part) => CallState = (part) => callState(part, false)): Set<number> {
  return new Set(retriesOf(parts, stateOf).keys());
}

// callStats counts the turn's unresolved failures, the failures a retry fixed, and its repeats: a call whose tool and
// input match an earlier one to the byte — a file read again, the same search twice — but a call retrying a failed one
export function callStats(turn: Turn): CallStats {
  const recovered = recoveredCalls(turn.parts);
  const seen = new Set<string>();
  const lastFailed = new Map<string, boolean>();
  const stats: CallStats = { failed: 0, recovered: recovered.size, repeated: 0 };
  turn.parts.forEach((part, index) => {
    if (part.type !== "tool") return;
    if (part.is_error && !recovered.has(index)) stats.failed++;
    const key = callKey(part);
    if (seen.has(key) && !lastFailed.get(key)) stats.repeated++;
    seen.add(key);
    lastFailed.set(key, !!part.is_error);
  });
  return stats;
}

export function callKey(part: Part): string {
  const input = typeof part.input === "string" ? part.input : JSON.stringify(part.input ?? null);
  return `${part.tool_name ?? ""}\u0000${input}`;
}

// callWords is the foot's phrase for the stats, "" when nothing went wrong
export function callWords(stats: CallStats): string {
  const words: string[] = [];
  if (stats.failed) words.push(t("{n} failed", { n: stats.failed }));
  if (stats.repeated) words.push(t("{n} repeated", { n: stats.repeated }));
  return words.join(" · ");
}

// recoveredWords names the failures a later identical call fixed
export const recoveredWords = (n: number): string => tn(n, "{n} failure fixed on retry", "{n} failures fixed on retry");
