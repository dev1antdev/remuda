// The pure part of the question card: the keys that walk the cursor to a choice, and how the dialog's words split.

import type { Question, QuestionOption } from "./api";

// choosable says one press answers the dialog: not a multi-select, where Enter ticks a box and a Submit row sends them.
export function choosable(question: Question): boolean {
  return !question.multi && question.options.length > 0;
}

// sameDialog says the dialog read now is the one a choice was offered on: the same words, the same choices and the same
// way of walking them, wherever the cursor sits among them now
export function sameDialog(offered: Question, now: Question): boolean {
  return offered.text === now.text && (offered.axis ?? "") === (now.axis ?? "") && offered.options.length === now.options.length && offered.options.every((option, i) => option.label === now.options[i]!.label);
}

// keysTo walks the cursor from the picked choice to the one at index and confirms it: ↓/↑ down a list, →/← along a row.
export function keysTo(options: QuestionOption[], index: number, horizontal = false): string[] {
  const picked = Math.max(0, options.findIndex((o) => o.picked));
  const steps = index - picked;
  const back = horizontal ? "left" : "up";
  const forward = horizontal ? "right" : "down";
  const keys: string[] = Array.from({ length: Math.abs(steps) }, () => (steps > 0 ? forward : back));
  keys.push("enter");
  return keys;
}

// pressInTurn sends the keys one request at a time and stops at the first one refused: an Enter after a lost ↓ would
// confirm whatever choice the cursor still sits on
export async function pressInTurn(keys: string[], press: (key: string) => Promise<boolean | void> | boolean | void): Promise<boolean> {
  for (const key of keys) if ((await press(key)) === false) return false;
  return true;
}

// questionLines splits the dialog's words: the first line heads it, the last line asks, what is between is the detail.
export function questionLines(text: string): { head: string; detail: string; ask: string } {
  const lines = text.split("\n");
  if (lines.length < 2) return { head: "", detail: "", ask: lines[0] ?? "" };
  return { head: lines[0] ?? "", detail: lines.slice(1, -1).filter((l) => l !== "").join("\n"), ask: lines[lines.length - 1] ?? "" };
}

// isAllowOnce says a permission dialog's choice is the one-time yes — Claude Code's "Yes", opencode's "Allow once", the
// trust prompt's "Yes, I trust this folder" — the only choice the band may draw filled; "always allow" and "no" never are
export const isAllowOnce = (label: string): boolean => /^(yes|allow once|yes, i trust this folder)\.?$/i.test(label.replace(/^\[[ ✔√×]\]\s*/, "").trim());
