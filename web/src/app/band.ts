// The state band over a pane's tab strip: the one place an agent's decision stands, whatever lens is on screen. bandOf is
// the pure part — which state the pane is in, the words, and which buttons the state allows; Band.tsx draws it and does
// the pressing. One band at a time: a plan limit, a question or permission, a watchdog's note, a finish; none while it works.

import type { Question } from "@/features/chat/api";
import { choosable, isAllowOnce, questionLines } from "@/features/chat/question";
import type { LimitWindow, Pane, Session } from "@/features/roster/api";
import { commandOf, dialogKind } from "@/features/roster/questions";
import { prWords } from "@/features/roster/prStatus";
import { reasonOf } from "@/features/roster/sidebarAgents";
import { stoppedOnLimit } from "@/features/roster/workspaces";
import { resetForHit, resetTime } from "@/features/usage/limits";
import { t, tn } from "@/lib/i18n";
import { ago } from "@/lib/time";

export type BandKind = "ask" | "note" | "limit" | "done";
export type BandTone = "amber" | "red" | "green";

export type BandAction =
  | { id: "option"; index: number; n: number; label: string; primary: boolean }
  | { id: "esc" }
  | { id: "terminal" }
  | { id: "continue"; reset: string }
  | { id: "calloff" }
  | { id: "pr"; label: string }
  | { id: "review" };

export type Band = {
  kind: BandKind;
  tone: BandTone;
  title: string;
  command: string; // the shell command the dialog names, in code type
  detail: string; // what is asked, or the rest of the state, in dim words
  actions: BandAction[];
  keys: boolean; // the blind keys (up, down, Enter, Esc): a dialog the screen shows nothing readable of
  asking: boolean; // the dialog is read and one press answers it: digits and Alt+A work, over the terminal too
  label: string; // the region's name for a screen reader
};

export type BandInput = {
  pane: Pane;
  session?: Session;
  speaker: string; // the agent's name as a person calls it
  question: Question | null | undefined; // null: the screen shows no dialog; undefined: not read yet
  windows: LimitWindow[]; // the pane's machine's plan limits
  hidden: boolean; // the screen is shared and the folder hidden: neutral words, no dialog read, no button
  viewOnly: boolean;
  lens: string;
  canOpenPR: boolean; // the pull request opens in the panel from this checkout
  now: number;
};

const NONE = { command: "", detail: "", actions: [], keys: false, asking: false };

// asks says the pane is blocked on the person and the dialog is worth reading: the radar holds blocked and either no
// watchdog note stands or the core still says the pane waits on its dialog (a question left for a quarter of an hour
// collects the watchdog's note and still has to be answered)
export const asks = (pane: Pane): boolean => !!pane.agent && pane.radar?.state === "blocked" && (!pane.radar.alert || pane.status === "input") && !stoppedOnLimit(pane);

// readsDialog says the band wants the pane's dialog read: the core says it is asking right now (the radar holds blocked
// until work resumes, so a pane whose dialog is gone has none to read and no key may be typed into it)
export const readsDialog = (pane: Pane, hidden: boolean): boolean => asks(pane) && pane.status === "input" && !hidden;

// bandOf is the band a pane stands in, or null while it works, idles or is a shell
export function bandOf(input: BandInput): Band | null {
  const { pane } = input;
  if (!pane.agent) return null;
  if (stoppedOnLimit(pane) || (pane.limit?.continue_at && pane.radar?.state !== "working")) return limitBand(input);
  if (asks(pane)) return askBand(input);
  if (pane.radar?.alert) return noteBand(input);
  if (pane.radar?.state === "done") return doneBand(input);
  return null;
}

function limitBand({ pane, windows, hidden, viewOnly, now }: BandInput): Band {
  if (hidden) return { kind: "limit", tone: "red", title: t("An agent in a hidden folder is blocked"), label: t("Blocked"), ...NONE };
  const reset = resetForHit(windows, pane.agent);
  const booked = pane.limit?.continue_at;
  const when = pane.limit?.hit_at ? t("The agent stopped on its plan limit {ago}.", { ago: ago(pane.limit.hit_at, now) }) : "";
  const rest = booked
    ? t("At {time} remuda says “continue” to it, as you booked.", { time: resetTime(booked, now) })
    : reset
      ? t("The limit resets {time}.", { time: resetTime(reset, now) })
      : t("When the limit resets is not known: remuda has no reading of this agent's limits on this machine.");
  const actions: BandAction[] = viewOnly ? [] : booked ? [{ id: "calloff" }] : reset ? [{ id: "continue", reset }] : [];
  return { kind: "limit", tone: "red", title: t("Blocked: the plan limit is reached"), label: t("Blocked"), ...NONE, detail: [when, rest].filter(Boolean).join(" "), actions };
}

function noteBand({ pane, speaker, hidden }: BandInput): Band {
  if (hidden) return { kind: "note", tone: "red", title: t("An agent in a hidden folder needs you"), label: t("Needs you"), ...NONE };
  return { kind: "note", tone: "red", title: t("{agent} may be stuck", { agent: speaker }), label: t("Blocked"), ...NONE, detail: pane.radar?.alert ?? "", actions: [{ id: "terminal" }] };
}

function askTitle(speaker: string, question: Question | null | undefined, pane: Pane): string {
  const reason = reasonOf(pane, question ? dialogKind(question) : undefined);
  const head = question ? commandOf(question).head : "";
  const words = reason === "permission" ? t("{agent} asks permission", { agent: speaker }) : reason === "question" ? t("{agent} asks a question", { agent: speaker }) : t("{agent} is waiting for you", { agent: speaker });
  return head ? `${words} · ${head}` : words;
}

function askBand({ pane, speaker, question, hidden, viewOnly, now }: BandInput): Band {
  if (hidden) return { kind: "ask", tone: "amber", title: t("An agent in a hidden folder needs you"), label: t("Needs you"), ...NONE };
  const label = t("Decision needed");
  if (pane.status !== "input") {
    const since = pane.radar?.since;
    const when = since ? ago(since, now) : "";
    return { kind: "ask", tone: "amber", title: when ? t("{agent} asked {ago}", { agent: speaker, ago: when }) : t("{agent} asked", { agent: speaker }), label, ...NONE, detail: t("The dialog is no longer on its screen.") };
  }
  const title = askTitle(speaker, question, pane);
  if (question === undefined) return { kind: "ask", tone: "amber", title, label, ...NONE };
  if (question === null) return { kind: "ask", tone: "amber", title, label, ...NONE, keys: !viewOnly, detail: t("The agent is waiting for an answer — check the terminal, or:") };
  const { command } = commandOf(question);
  const { head, ask } = questionLines(question.text);
  const detail = ask && ask !== head && ask !== command ? ask : "";
  if (!choosable(question)) return { kind: "ask", tone: "amber", title, label, ...NONE, command, detail: t("Several choices: Enter ticks one, then go down to Submit"), keys: !viewOnly };
  if (viewOnly) return { kind: "ask", tone: "amber", title, label, ...NONE, command, detail };
  const permission = dialogKind(question) === "permission";
  const actions: BandAction[] = question.options.map((option, index) => ({ id: "option", index, n: option.n, label: option.label, primary: permission && index === 0 && isAllowOnce(option.label) }));
  actions.push({ id: "esc" });
  return { kind: "ask", tone: "amber", title, label, command, detail, actions, keys: false, asking: true };
}

function doneBand({ pane, session, hidden, lens, canOpenPR, now }: BandInput): Band {
  if (hidden) return { kind: "done", tone: "green", title: t("An agent in a hidden folder finished"), label: t("Finished"), ...NONE };
  const at = pane.radar?.last_active ?? pane.radar?.since;
  const fresh = session?.review?.fresh ?? 0;
  const title = [at ? t("Finished {ago}", { ago: ago(at, now) }) : t("Finished"), fresh > 0 ? tn(fresh, "{n} file to review", "{n} files to review") : ""].filter(Boolean).join(" · ");
  const pr = pane.pr;
  const detail = pr ? [pr.label, pr.status ? prWords(pr.status) : ""].filter(Boolean).join(" · ") : "";
  const actions: BandAction[] = [];
  if (pr && canOpenPR) actions.push({ id: "pr", label: pr.label });
  if (lens !== "changes") actions.push({ id: "review" });
  return { kind: "done", tone: "green", title, label: t("Finished"), ...NONE, detail, actions };
}
