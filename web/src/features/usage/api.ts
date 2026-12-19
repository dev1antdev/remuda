// Usage: what the agents cost over a period, per machine; budgets: the limits on it.

import { getJSON, sendJSON } from "@/lib/http";
import type { PlanOffer } from "./offers";

export type Period = "day" | "week" | "month";

// Budget is one limit: its scope (every machine, a machine, a folder on it), the sum and the period
export type Budget = {
  id: string;
  machine?: string; // "" or absent = every machine
  dir?: string; // only with a machine
  limit: number; // USD, API-equivalent
  period: Period;
  note?: string;
};

// BudgetStatus is a budget with what its period has cost so far; collected is absent while the spend is not read yet,
// missing names the machines of its scope that gave no report (not counted)
export type BudgetStatus = Budget & { spent: number; start: string; collected?: string; missing?: string[] };

export const fetchBudgets = (): Promise<BudgetStatus[]> => getJSON("/api/budgets");

// the list is replaced whole; the answer is every budget with its spend
export const putBudgets = (list: Budget[]): Promise<BudgetStatus[]> => sendJSON("PUT", "/api/budgets", list);

export type UsageTotals = { input: number; output: number; cache_read: number; cache_write: number; cache_write_1h?: number; cost: number; turns: number; unknown: number };
export type UsageReport = {
  since: string;
  total: UsageTotals;
  days: (UsageTotals & { date: string })[];
  projects: (UsageTotals & { project: string; dir: string; sessions: number })[];
  models: (UsageTotals & { model: string; name: string })[];
  sessions: (UsageTotals & { session: string; project: string; dir: string; model: string; first: string; last: string })[];
  files: number;
};
export type UsageMachine = { id: string; label: string; report?: UsageReport; error?: string };
export const fetchUsage = (days: number, machine: string, tz: string): Promise<{ since: string; days: number; machines: UsageMachine[] }> => {
  const p = new URLSearchParams({ days: String(days), tz });
  if (machine) p.set("machine", machine);
  return getJSON(`/api/usage?${p}`);
};

// bookContinue keeps the person's word to say "continue" to an agent a plan limit stopped, at the moment given
export const bookContinue = (machine: string, pane: string, at: string): Promise<{ continue_at: string }> => sendJSON("POST", "/api/limits/continue", { machine, pane, at });

// cancelContinue calls such a booking off
export const cancelContinue = (machine: string, pane: string): Promise<unknown> => sendJSON("DELETE", "/api/limits/continue", { machine, pane });

// the plan limits' open offers: a held card or schedule, to run once on the other vendor's agent, or let be
export const fetchOffers = (): Promise<{ offers: PlanOffer[] }> => getJSON("/api/limits/offers");
export const runOffer = (id: string): Promise<{ words: string }> => sendJSON("POST", `/api/limits/offers/${encodeURIComponent(id)}/run`, {});
export const declineOffer = (id: string): Promise<unknown> => sendJSON("DELETE", `/api/limits/offers/${encodeURIComponent(id)}`);


// ---- the year's heatmap: each machine's last 365 days, each day's spend folder by folder (internal/usage, book.go) ----

// YearCell is one folder's day: its folder an index into the machine's folders
export type YearCell = { f: number; c: number; t: number; n: number };
// YearFolder is a folder over the year: its sessions, the longest of them in seconds, its tokens by model id
export type YearFolder = { project: string; dir?: string; sessions: number; longest: number; models?: Record<string, number> };
// YearMachine is one machine's year as far as it was read: reading is the ended days still being read, today_at when today was
export type YearMachine = { id: string; label: string; reading?: number; busy?: boolean; today_at?: string; away?: boolean; error?: string; folders: YearFolder[]; days: { date: string; cells: YearCell[] }[] };
export type UsageYear = { from: string; to: string; zone: string; names: Record<string, string>; machines: YearMachine[] };

export const fetchUsageYear = (tz: string): Promise<UsageYear> => getJSON(`/api/usage/days?${new URLSearchParams({ tz })}`);
