// What the agents ask the person, read off their panes' screens (`GET /api/question`): the dialog's head and the first
// line of its detail, which the sidebar's "Needs you" quotes, what kind of dialog it is and the shell command its own
// words name; how often and for how many panes the readings go. Pure; useQuestions.ts is the hook it reads through.

import type { Question } from "@/features/chat/api";
import { questionLines } from "@/features/chat/question";
import { cut } from "@/features/chat/said";

// QUESTIONS_EVERY is the pace of a round of readings; MAX_ASKING how many panes one round reads, the first ones given
export const QUESTIONS_EVERY = 10_000;
export const MAX_ASKING = 8;

// Asker is a pane asking something: the key its answer is kept by, its machine and pane
export type Asker = { key: string; machine: string; pane: string };

// ASK_MAX is how much of a question its line holds
const ASK_MAX = 90;

// questionLine is what an asking agent asks, in a line: the dialog's head and the first line of its detail ("Bash
// command · rm -rf build"), else the line that asks
export function questionLine(question: Question | null | undefined): string {
  if (!question?.text) return "";
  const { head, detail, ask } = questionLines(question.text);
  const first = detail.split("\n")[0] ?? "";
  const text = head ? (first ? `${head} · ${first}` : head) : ask;
  return cut(text.trim(), ASK_MAX);
}

// commandOf is the shell command a dialog asks to run, in the dialog's own words: Claude Code's "Bash command" with
// the command on the first line of its detail, or opencode's "Permission required" with a "$ " line under it; head is
// what the row shows before it ("Bash command", or "" for opencode); both empty when the dialog names no command
export function commandOf(question: Question | null | undefined): { command: string; head: string } {
  if (!question?.text) return { command: "", head: "" };
  const { head, detail } = questionLines(question.text);
  if (head.trim() === "Bash command") {
    const first = (detail.split("\n")[0] ?? "").trim();
    return first ? { command: cut(first, ASK_MAX), head: "Bash command" } : { command: "", head: "" };
  }
  if (question.text.includes("Permission required")) {
    for (const line of question.text.split("\n").slice(1)) {
      const trimmed = line.trim();
      if (trimmed.startsWith("$ ")) return { command: cut(trimmed.slice(2).trim(), ASK_MAX), head: "" };
    }
  }
  return { command: "", head: "" };
}

// DialogKind is the kind of dialog a pane shows: a permission request, the agent's own question, or one not recognised
export type DialogKind = "permission" | "question" | "unknown";

// Asked is what the sidebar keeps of a pane's dialog: the line it quotes, the kind of dialog it is and the command it
// asks to run, when the dialog's own words name one
export type Asked = { line: string; kind: DialogKind; command: string; head: string };

// a choice's tick box, as Claude Code's multi-select draws it on every row
const tickBox = /^\[[ ✔√×]\]\s*/;

// dialogKind says which kind of dialog the pane's screen shows, a question's own markers ahead of a permission
// request's: Claude Code asks permission with "Do you want to …?" and the trust prompt with "Yes, I trust this folder",
// opencode with "Permission required"; an AskUserQuestion is several choices (multi), or one offering "Type something."
export function dialogKind(question: Question): DialogKind {
  if (question.multi) return "question";
  const labels = question.options.map((o) => o.label.replace(tickBox, "").trim());
  if (labels.some((l) => /^type something\.?$/i.test(l))) return "question";
  if (question.text.includes("Permission required")) return "permission";
  if (questionLines(question.text).ask.trim().startsWith("Do you want to")) return "permission";
  if (labels.some((l) => /\btrust this folder\b/i.test(l))) return "permission";
  return "unknown";
}

// sameQuestions says whether two readings of what the asking agents hold up say the same, so an unchanged one draws nothing
export function sameQuestions(a: Map<string, Asked>, b: Map<string, Asked>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, asked] of a) {
    const other = b.get(key);
    if (!other || other.line !== asked.line || other.kind !== asked.kind || other.command !== asked.command || other.head !== asked.head) return false;
  }
  return true;
}

// askedOf is the panes a round reads, the first MAX_ASKING, and the signature that says when they changed
export function askedOf(askers: Asker[]): { wanted: Asker[]; signature: string } {
  const wanted = askers.slice(0, MAX_ASKING);
  return { wanted, signature: wanted.map((a) => a.key).join(" ") };
}
