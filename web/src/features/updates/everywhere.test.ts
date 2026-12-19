import { describe, expect, it } from "vitest";
import type { Step, StepRun } from "./api";
import { byMachine, hostRestarting, machineTick, pendingKeys, pickable, pickedSteps, shownSteps, stateWords, stepKey, summaryWords, toggledMachine } from "./everywhere";

const step = (machine: string, what: string, state: StepRun["state"] = "waiting", error?: string, pending = false): StepRun => ({ machine, label: machine.toUpperCase(), what, title: what, command: what, pending, state, error });
const offer = (machine: string, what: string, pending = false): Step => ({ machine, label: machine.toUpperCase(), what, title: what, command: what, pending });

describe("Update everywhere", () => {
  it("groups the steps by machine in the server's order", () => {
    const groups = byMachine([step("gog", "herdr"), step("gog", "claude"), step("roofr", "claude"), step("local", "remuda-release")]);
    expect(groups.map((g) => [g.label, g.steps.map((s) => s.what)])).toEqual([
      ["GOG", ["herdr", "claude"]],
      ["ROOFR", ["claude"]],
      ["LOCAL", ["remuda-release"]],
    ]);
  });
  it("says how far a run is, then what it came to", () => {
    const steps = [step("gog", "herdr", "ok"), step("gog", "claude", "failed", "npm refused"), step("roofr", "claude", "running"), step("x", "kimi", "skipped")];
    expect(summaryWords(steps, false)).toBe("3 of 4 done");
    expect(summaryWords(steps.map((s) => (s.state === "running" ? { ...s, state: "ok" as const } : s)), true)).toBe("2 updated, 1 failed, 1 skipped");
    expect(stateWords(steps[1]!)).toBe("failed: npm refused");
    expect(stateWords(steps[2]!)).toBe("running…");
  });
  it("reads a run gone with the page's own remuda as its restart, not as a failure", () => {
    expect(hostRestarting([step("gog", "herdr", "ok"), step("local", "remuda-release", "running")], "local")).toBe(true);
    expect(hostRestarting([step("local", "remuda-release", "ok")], "local")).toBe(true);
    expect(hostRestarting([step("gog", "herdr", "running"), step("local", "remuda-release")], "local")).toBe(false);
    expect(hostRestarting([step("gog", "remuda-release", "running")], "local")).toBe(false);
    expect(hostRestarting([step("local", "remuda-release", "failed")], "local")).toBe(false);
  });
});

describe("Picking updates", () => {
  const plan = [offer("gog", "claude", true), offer("gog", "codex"), offer("local", "opencode", true), offer("local", "remuda-release")];

  it("shows only pending steps across the fleet, and every step a machine offers alone", () => {
    expect(shownSteps(plan).map(stepKey)).toEqual(["gog|claude", "local|opencode"]);
    expect(shownSteps(plan, "gog").map(stepKey)).toEqual(["gog|claude", "gog|codex"]);
    expect(shownSteps(plan, "local").map(stepKey)).toEqual(["local|opencode", "local|remuda-release"]);
    expect(shownSteps(plan, "absent")).toEqual([]);
  });

  it("ticks the pending steps to begin with, and keeps the server's order whatever the ticks' order", () => {
    expect(pendingKeys(plan)).toEqual(["gog|claude", "local|opencode"]);
    expect(pickedSteps(plan, ["local|opencode", "gog|claude", "gog|codex"]).map(stepKey)).toEqual(["gog|claude", "gog|codex", "local|opencode"]);
    expect(pickedSteps(plan, [])).toEqual([]);
  });

  it("ticks and unticks a machine's group whole, leaving other machines as they were", () => {
    const gog = plan.filter((s) => s.machine === "gog");
    const none: string[] = [];
    expect(machineTick(gog, none)).toBe("none");
    expect(toggledMachine(gog, none)).toEqual(["gog|claude", "gog|codex"]);
    expect(machineTick(gog, ["gog|claude"])).toBe("some");
    expect(toggledMachine(gog, ["gog|claude", "local|opencode"])).toEqual(["gog|claude", "local|opencode", "gog|codex"]);
    expect(machineTick(gog, ["gog|claude", "gog|codex"])).toBe("all");
    expect(toggledMachine(gog, ["gog|claude", "gog|codex", "local|opencode"])).toEqual(["local|opencode"]);
  });

  it("folds the updates picked in the Update… window and leaves MCP, deploy and restarts on their own rows", () => {
    expect(plan.concat(offer("local", "remuda", true), offer("local", "restart-claude")).map((s) => s.what).map(pickable)).toEqual([true, true, true, true, false, false]);
    expect(pickable("mcp")).toBe(false);
    expect(pickable("remuda")).toBe(false);
    expect(pickable("remuda-release")).toBe(true);
    expect(pickable("core")).toBe(true);
  });
});
