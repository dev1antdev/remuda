// Waking one agent an idle sleep put to sleep: state kept per sleep key for this page's life. A wake in flight for a
// key is joined, never sent twice; a failed wake keeps why until the person presses Wake again; a sleep settled — the
// agent back, or the person having opened its shell — is never woken by a remount or reopening the pane. A viewer
// never reaches this. Only an HTTP refusal is a toast here; a job that failed is the panel's to say.

import { actions } from "@/app/store";
import { untilDone } from "@/features/updates/restartPane";
import { errMsg } from "@/lib/text";
import { wakePane } from "./api";

export type WakeState = { state: "idle" | "waking" | "failed"; why?: string };

type Entry = { state: "waking" | "failed"; why?: string; wake?: Promise<boolean> };

const entries = new Map<string, Entry>();
const opened = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

export function subscribeWakes(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function wakesVersion(): number {
  return version;
}

function publish() {
  version += 1;
  for (const fn of listeners) fn();
}

// stateOf is a sleep key's wake as the panel shows it: idle (not asked, or the agent back), waking, or failed with
// why (the job's error, or the refusal of the request)
export function stateOf(key: string): WakeState {
  const e = entries.get(key);
  return e ? { state: e.state, why: e.why } : { state: "idle" };
}

// wakeAgent wakes the pane's sleeping agent: a wake already in flight for this sleep is joined
export function wakeAgent(machineId: string, paneId: string, key: string): Promise<boolean> {
  const e = entries.get(key);
  if (e?.state === "waking" && e.wake) return e.wake;
  const wake = runWake(machineId, paneId, key);
  entries.set(key, { state: "waking", wake });
  publish();
  return wake;
}

async function runWake(machineId: string, paneId: string, key: string): Promise<boolean> {
  let why = "";
  try {
    const { job } = await wakePane(machineId, paneId);
    const ended = await untilDone(job);
    if (ended.ok) {
      entries.delete(key);
      opened.add(key); // settled: the panel goes and nothing remounting asks again
      publish();
      return true;
    }
    why = ended.error ?? "";
  } catch (e) {
    why = errMsg(e);
    actions.notify(why, { error: true });
  }
  entries.set(key, { state: "failed", why });
  publish();
  return false;
}

// markShellOpened remembers the person opened the asleep pane's shell: no panel, and reopening it wakes nothing
export function markShellOpened(key: string): void {
  opened.add(key);
  publish();
}

// shellOpened says the sleep is settled page-side: the agent is back or its shell was opened by the person
export function shellOpened(key: string): boolean {
  return opened.has(key);
}
