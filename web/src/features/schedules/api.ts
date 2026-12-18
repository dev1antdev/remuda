// Schedules: prompts to an agent on a timetable, a fresh agent started in a folder, or one of the scenes.

import type { Denial } from "@/features/agents/deny";
import type { UsageTotals } from "@/features/usage/api";
import { getJSON, sendJSON } from "@/lib/http";

export type ScheduleKind = "prompt" | "agent" | "scene";
// why a run was skipped: the agent still works, waits for an answer, has not taken its prompt yet, its machine has not said,
// the run before is still on its way, a scene's tidy found an agent at work, or its agent's plan window holds a new start
// (an offer to run it on the other vendor goes out)
export type SkipReason = "working" | "asking" | "starting" | "unsure" | "running" | "at-work" | "limit";

// Started is where an agent schedule's last run put its agent, watched until it has answered: the next run waits for it
export type Started = { machine: string; pane: string; tab: string; workspace: string; made_workspace: boolean; worked: boolean; at: string };

export type Schedule = {
  id?: string;
  kind?: ScheduleKind; // prompt when absent (a record from before the kinds)
  machine: string;
  dir: string;
  label: string;
  cron: string;
  prompt: string;
  agent?: string; // an agent schedule's kind of agent
  model?: string; // the model as the agent's own CLI names it, "" for its default
  args?: string; // extra arguments, as typed
  close?: boolean; // take the tab down once the agent has answered
  scene?: string; // a scene schedule's scene, by its id
  deny_prompts?: boolean; // its Claude Code denies what would wait on a permission prompt; absent on a record from before the switch (off)
  enabled: boolean;
  next?: string; // the coming run, filled in by the list
  last_run?: string;
  last_result?: string;
  last_ok?: boolean;
  skipped?: SkipReason; // set when the last run was skipped
  last_pane?: Started;
  last_denied?: Denial[]; // the calls the last run's agent was denied without asking
};
export const fetchSchedules = (): Promise<Schedule[]> => getJSON("/api/schedules");
export const putSchedule = (s: Schedule): Promise<Schedule> => sendJSON("PUT", "/api/schedules", s);
export const deleteSchedule = (id: string): Promise<void> => sendJSON("DELETE", `/api/schedules/${encodeURIComponent(id)}`);
// What one run of an agent automation came to: running, measured, or missing (with why the server keeps).
export type RunState = "running" | "measured" | "missing";
export type RunSpend = { at: string; state: RunState; spent?: UsageTotals };
export type ScheduleSpend = { runs: number; measured: number; running: number; missing: number; total: UsageTotals; last: RunSpend };
export type ScheduleSpendReport = {
  since: string;
  days: number;
  counted: Record<string, string>;
  prompt_counted_since: string;
  not_on_windows: string[];
  schedules: Record<string, ScheduleSpend>;
};
// fetchScheduleSpend is each automation's runs over the period, for the Automations panel
export const fetchScheduleSpend = (days: number, tz: string): Promise<ScheduleSpendReport> =>
  getJSON(`/api/schedules/spend?days=${days}&tz=${encodeURIComponent(tz)}`);
// fetchNext is a cron's next runs on the host's clock, for the form before it is saved; a cron the server cannot read throws its reason
export const fetchNext = (cron: string): Promise<{ next: string[] }> => getJSON(`/api/schedules/next?cron=${encodeURIComponent(cron)}`);
export const runSchedule = (id: string): Promise<Schedule> => sendJSON<Schedule>("POST", `/api/schedules/${encodeURIComponent(id)}/run`);
