// The agents' plan limits as the page shows them: a machine's own windows and accounts — the words, tones and orders
// for them. The pure part.

import type { LimitAccount, LimitError, LimitSpend, LimitWindow, Machine } from "@/features/roster/api";
import { locale, t, tc } from "@/lib/i18n";

export type LimitTone = "" | "amber" | "red";

const AGENT_ORDER = ["claude", "codex", "opencode-go"];
const WINDOW_ORDER = ["5h", "week", "month"];

const orderOf = (list: string[], value: string) => {
  const i = list.indexOf(value);
  return i < 0 ? list.length : i;
};

// lessWindow orders two windows as a machine lists them: claude, codex, opencode-go; 5h, week, month; the plan's own
// before a scoped one
export function lessWindow(a: LimitWindow, b: LimitWindow): number {
  if (a.agent !== b.agent) {
    const ia = orderOf(AGENT_ORDER, a.agent);
    const ib = orderOf(AGENT_ORDER, b.agent);
    return ia !== ib ? ia - ib : a.agent.localeCompare(b.agent);
  }
  if (a.name !== b.name) {
    const ia = orderOf(WINDOW_ORDER, a.name);
    const ib = orderOf(WINDOW_ORDER, b.name);
    return ia !== ib ? ia - ib : a.name.localeCompare(b.name);
  }
  const sa = a.scope ?? "";
  const sb = b.scope ?? "";
  if ((sa === "") !== (sb === "")) return sa === "" ? -1 : 1;
  return sa.localeCompare(sb);
}

// machineWindows is that machine's windows not reset yet, in the server's order
export function machineWindows(machine: Machine | undefined, now: number): LimitWindow[] {
  return (machine?.limits?.windows ?? []).filter((w) => Date.parse(w.resets_at) > now).sort(lessWindow);
}

// agentName is the agent a window belongs to, as a person calls it
export const agentName = (agent: string) => (agent === "claude" ? "Claude" : agent === "codex" ? "Codex" : agent === "opencode-go" ? "OpenCode Go" : agent);

// windowName is a window's length in words: "5 h", "week", "month"
export function windowName(name: string): string {
  if (name === "5h") return t("5 h");
  if (name === "week") return t("week");
  if (name === "month") return t("month");
  return name;
}

// windowTitle is a window's name with its scope when it has one: "weekly", "weekly · Fable"
export function windowTitle(w: Pick<LimitWindow, "name" | "scope">): string {
  const name = windowName(w.name);
  return w.scope ? `${name} · ${w.scope}` : name;
}

// limitTone is the colour a window's use earns: amber from 80 %, red at the limit
export function limitTone(used: number): LimitTone {
  if (used >= 100) return "red";
  if (used >= 80) return "amber";
  return "";
}

// gravest is the tone of the most used window
export const gravest = (windows: LimitWindow[]): LimitTone => limitTone(Math.max(0, ...windows.map((w) => w.used)));

// resetTime is when a window resets: the time of day today, else the weekday and time within a week
export function resetTime(resetsAt: string, now: number): string {
  const at = new Date(resetsAt);
  const time = at.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === new Date(now).toDateString()) return time;
  return `${at.toLocaleDateString(locale(), { weekday: "short" })} ${time}`;
}

// limitWords is one window in a line: "Claude 5 h: 62 %, resets 14:00"
export function limitWords(w: LimitWindow, now: number): string {
  return t("{agent} {window}: {used} %, resets {time}", { agent: agentName(w.agent), window: windowTitle(w), used: Math.floor(w.used), time: resetTime(w.resets_at, now) });
}

// FORECAST_AHEAD_MS is how much earlier than its reset a run-out is a concern, the server's push's threshold
export const FORECAST_AHEAD_MS = 30 * 60e3;

// runsOutEarly is how much earlier than its reset the window is forecast to run out, 0 when it is not
export function runsOutEarly(w: LimitWindow): number {
  const out = w.forecast?.runs_out_at;
  return out ? Math.max(0, Date.parse(w.resets_at) - Date.parse(out)) : 0;
}

// forecastWords is the window's forecast in words — "runs out ≈ 15:40 at this pace", "lasts to its reset at this pace" —
// "" when its readings say no pace
export function forecastWords(w: LimitWindow, now: number): string {
  const f = w.forecast;
  if (f?.runs_out_at) return t("runs out ≈ {time} at this pace", { time: resetTime(f.runs_out_at, now) });
  if (f?.lasts) return t("lasts to its reset at this pace");
  return "";
}

// forecastTone is the colour of the forecast: amber for a run-out well before the reset, quiet otherwise
export const forecastTone = (w: LimitWindow): LimitTone => (runsOutEarly(w) >= FORECAST_AHEAD_MS ? "amber" : "");

// limitLine is one window and its forecast in a line, for a tooltip or the machine's ⓘ
export function limitLine(w: LimitWindow, now: number): string {
  const forecast = forecastWords(w, now);
  return forecast ? `${limitWords(w, now)} · ${forecast}` : limitWords(w, now);
}

// resetForHit is the moment an agent stopped on a limit can carry on: once every window of its at the limit has reset —
// the latest of their resets, since a full week still blocks after the 5 hours come back — else the latest of the
// windows at 95 % or more; none when no window says so. A model-scoped window never counts: its limit is not the plan's.
export function resetForHit(windows: LimitWindow[], agent: string): string | undefined {
  const own = windows.filter((w) => w.agent === agent && !w.scope);
  for (const floor of [99.5, 95]) {
    const full = own.filter((w) => w.used >= floor).sort((a, b) => Date.parse(b.resets_at) - Date.parse(a.resets_at));
    if (full.length) return full[0]!.resets_at;
  }
  return undefined;
}

// spendWords is a monthly spend limit's figures in its own currency: "$91.23 of $1,500"
export function spendWords(spend: LimitSpend): string {
  const format = (n: number) => {
    try {
      return new Intl.NumberFormat(locale(), { style: "currency", currency: spend.currency || "USD" }).format(n);
    } catch {
      return `${n.toFixed(2)} ${spend.currency}`;
    }
  };
  return t("{used} of {limit}", { used: format(spend.used), limit: format(spend.limit) });
}

// errorWords is why an account could not be read, in a sentence
export function errorWords(account: Pick<LimitAccount, "error" | "detail">): string {
  switch (account.error) {
    case "expired":
      return t("Sign-in expired: it renews with the next Claude Code session on this machine.");
    case "locked":
      return t("The sign-in is in a locked Keychain on this machine.");
    case "signed_out":
      return t("Not signed in on this machine.");
    case "refused":
      return t("The provider refused the sign-in.");
    case "no_subscription":
      return t("This account has no plan limits.");
    case "rate_limited":
      return t("The provider asked to wait; remuda reads it again later.");
    case "failed":
      return t("Could not be read: {detail}.", { detail: account.detail ?? "" });
    default:
      return "";
  }
}

// errorShort is why an account could not be read in a couple of words for the status bar
export function errorShort(code: LimitError | undefined): string {
  switch (code) {
    case "expired":
      return t("expired");
    case "locked":
      return t("locked");
    case "signed_out":
      return t("signed out");
    case "refused":
      return t("refused");
    case "no_subscription":
      return t("no plan");
    case "rate_limited":
      return tc("limits", "waiting");
    case "failed":
      return t("no answer");
    default:
      return "";
  }
}

// planWords is a plan's name as a person reads it: "Team", "Plus"
export function planWords(plan: string): string {
  return plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : "";
}
