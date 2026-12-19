// Every word the timeline says: the kind names, an event's own line, a column's and the session's summary, the track's
// label, a list heading and the clock span. Pure; TimelineBar and TimelineEvents speak through it.

import { t, tc, tn } from "@/lib/i18n";
import { took as tookWords, whenShort } from "@/lib/time";
import { shownPath } from "./footprint";
import type { Column, EventKind, Timeline, TimelineEvent } from "./timeline";

export const CALL_KINDS: ReadonlySet<EventKind> = new Set(["read", "edit", "command", "tool", "failure", "retry", "question"]);

// kindWords names an event's kind in the page's words, never by its colour alone
export const kindWords = (kind: EventKind): string =>
  ({
    prompt: tc("timeline", "Prompt"),
    read: tc("timeline", "Read"),
    edit: tc("timeline", "Edit"),
    command: tc("timeline", "Command"),
    tool: tc("timeline", "Tool"),
    failure: tc("timeline", "Failed"),
    retry: tc("timeline", "Retry"),
    question: tc("timeline", "Question"),
    compaction: tc("timeline", "Compacted"),
    completion: tc("timeline", "Finished"),
  })[kind];

const cutLeft = (text: string, n: number) => (text.length > n ? `…${text.slice(-(n - 1))}` : text);

// eventWords says what one event was: a call's name, file or command, how long it took and how it stands; a prompt's
// first line; a compaction's and a completion's note. Never a success it did not record.
export function eventWords(e: TimelineEvent, dir: string): string {
  if (e.kind === "prompt") return [e.what, e.sent ? t("sent while it worked") : ""].filter(Boolean).join(" · ");
  if (e.kind === "compaction") return t("the conversation went on from a summary of the one before");
  if (e.kind === "completion") return typeof e.took === "number" ? tookWords(e.took) : "";
  const what = e.what ? (e.file ? cutLeft(shownPath(e.what, dir), 60) : e.what) : "";
  const state = e.state === "running" ? t("running") : e.state === "unanswered" ? t("no result") : e.state === "fixed" ? t("fixed on retry") : "";
  return [e.name, what, typeof e.took === "number" ? tookWords(e.took) : "", state].filter(Boolean).join(" · ");
}

const countWords = (failed: number, fixed: number, questions: number): string[] =>
  [
    failed ? t("{n} failed", { n: failed }) : "",
    fixed ? tn(fixed, "{n} failure fixed on retry", "{n} failures fixed on retry") : "",
    questions ? tn(questions, "{n} question", "{n} questions") : "",
  ].filter(Boolean);

// columnWords names a column: one event by kind, words and time; several by their span, count and any failures or questions
export function columnWords(col: Column, dir: string): string {
  if (col.events.length === 1) {
    const e = col.events[0]!;
    return [kindWords(e.kind), eventWords(e, dir), whenShort(e.at)].filter(Boolean).join(" · ");
  }
  const first = col.events[0]!;
  const last = col.events[col.events.length - 1]!;
  const failed = col.events.filter((e) => e.kind === "failure" && e.state !== "fixed").length;
  const fixed = col.events.filter((e) => e.kind === "failure" && e.state === "fixed").length;
  const questions = col.events.filter((e) => e.kind === "question").length;
  return [
    `${whenShort(first.at)}–${whenShort(last.at)} · ${tn(col.events.length, "{n} event", "{n} events")}`,
    ...countWords(failed, fixed, questions),
  ].join(" · ");
}

// summaryWords says what the conversation holds, with no count that is zero left out of the failures or questions
export function summaryWords(line: Timeline): string {
  return [tn(line.prompts, "{n} prompt", "{n} prompts"), tn(line.calls, "{n} call", "{n} calls"), ...countWords(line.failed, line.fixed, line.questions)].join(" · ");
}

// trackLabel is what the track tells a screen reader: the summary, the breaks and how the keys walk it
export function trackLabel(line: Timeline): string {
  const waits = line.waits > 0 ? tn(line.waits, "{n} break over 30 min", "{n} breaks over 30 min") : "";
  const summary = [summaryWords(line), waits].filter(Boolean).join(" · ");
  return t("Session timeline: {summary}; a gap over 10 min is drawn as 10. The arrow keys pick a stretch, Enter lists its events.", { summary });
}

// spanWords is the clock span of the whole timeline: "10:02–10:41"
export const spanWords = (line: Timeline): string => `${whenShort(line.start)}–${whenShort(line.end)}`;

// notableHead is the worth-a-look list's heading, with its count when there is anything in it
export const notableHead = (n: number): string => (n > 0 ? `${t("Worth a look")} · ${n}` : t("Worth a look"));

// nothingNotable is the worth-a-look list's empty line
export const nothingNotable = (): string => t("Nothing failed and nothing was asked.");

// columnHead is a column list's heading: its span and how many events it holds
export const columnHead = (col: Column): string => `${whenShort(col.events[0]!.at)}–${whenShort(col.events[col.events.length - 1]!.at)} · ${tn(col.events.length, "{n} event", "{n} events")}`;

// moreWords says how many events a capped list leaves out
export const moreWords = (n: number): string => t("+{n} more", { n });
