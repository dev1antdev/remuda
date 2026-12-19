// Update everywhere's words and picking: the steps grouped by machine in the server's order, which are shown and ticked,
// how a run stands, and its summary.

import type { Step, StepRun } from "./api";
import { tn, t } from "@/lib/i18n";

// stepKey names a step the way the server does: a machine and what on it.
export const stepKey = (step: Step): string => `${step.machine}|${step.what}`;

// shownSteps are the steps the picker shows: only pending ones across the fleet, or every step the machine offers.
export function shownSteps<S extends Step>(plan: S[], machineId?: string): S[] {
  if (machineId === undefined) return plan.filter((s) => s.pending);
  return plan.filter((s) => s.machine === machineId);
}

// pendingKeys are the steps ticked to begin with: the ones with something newer known.
export const pendingKeys = (steps: Step[]): string[] => steps.filter((s) => s.pending).map(stepKey);

// pickedSteps are the ticked steps, in the server's order whatever the ticks' order.
export const pickedSteps = <S extends Step>(steps: S[], picked: string[]): S[] => steps.filter((s) => picked.includes(stepKey(s)));

// machineTick says how much of a machine's group is ticked: all, some or none.
export function machineTick(group: Step[], picked: string[]): "all" | "some" | "none" {
  const n = group.filter((s) => picked.includes(stepKey(s))).length;
  if (n === 0) return "none";
  return n === group.length ? "all" : "some";
}

// toggledMachine ticks every step of the group unless all were ticked, then untickes them all, keeping the rest.
export function toggledMachine(group: Step[], picked: string[]): string[] {
  const keys = group.map(stepKey);
  return machineTick(group, picked) === "all" ? picked.filter((k) => !keys.includes(k)) : [...picked, ...keys.filter((k) => !picked.includes(k))];
}

// pickable says whether an update is chosen in the Update… window: MCP, deploying remuda itself and restarting chats
// keep their own rows in Updates on a machine.
export const pickable = (what: string): boolean => what !== "mcp" && what !== "remuda" && !what.startsWith("restart-");

// byMachine groups the steps by machine, keeping the server's order: the remotes first, the page's own host last
export function byMachine<S extends Step>(steps: S[]): { machine: string; label: string; steps: S[] }[] {
  const groups: { machine: string; label: string; steps: S[] }[] = [];
  for (const step of steps) {
    const last = groups[groups.length - 1];
    if (last && last.machine === step.machine) last.steps.push(step);
    else groups.push({ machine: step.machine, label: step.label, steps: [step] });
  }
  return groups;
}

// stateWords is a step's state as the dialog says it
export function stateWords(step: StepRun): string {
  switch (step.state) {
    case "waiting":
      return t("waiting");
    case "running":
      return t("running…");
    case "ok":
      return t("done");
    case "skipped":
      return step.error ? t("skipped: {why}", { why: step.error }) : t("skipped");
    default:
      return step.error ? t("failed: {why}", { why: step.error }) : t("failed");
  }
}

// summaryWords sums a finished run up: "7 updated, 1 failed"; while it goes, how far it is
export function summaryWords(steps: StepRun[], done: boolean): string {
  const ok = steps.filter((s) => s.state === "ok").length;
  const failed = steps.filter((s) => s.state === "failed").length;
  const skipped = steps.filter((s) => s.state === "skipped").length;
  if (!done) return t("{done} of {total} done", { done: ok + failed + skipped, total: steps.length });
  const words = [tn(ok, "{n} updated", "{n} updated")];
  if (failed) words.push(tn(failed, "{n} failed", "{n} failed"));
  if (skipped) words.push(tn(skipped, "{n} skipped", "{n} skipped"));
  return words.join(", ");
}

// hostRestarting says whether a run that cannot be read any more went down with the page's own remuda: its release step
// had started, so the server is restarting onto it (and the run, kept in its memory, is gone) — no failure to show
export const hostRestarting = (steps: StepRun[], host: string | undefined): boolean =>
  !!host && steps.some((s) => s.machine === host && s.what === "remuda-release" && (s.state === "running" || s.state === "ok"));
