import { describe, expect, it } from "vitest";
import type { Health, Machine } from "@/features/roster/api";
import { awayWords, cardBars, offerOf, offerWords, runningOn, runningWords, updateLine } from "./cards";
import type { Usage } from "./load";

const now = Date.parse("2026-12-22T12:00:00Z");

const health = { at: new Date(now - 5 * 60e3).toISOString(), disk_free_gb: 80, disk_used_pct: 45, load1: 2, cores: 4 } as Health;
const usage: Usage = { at: "", cores: 8, mem_kb: 16 * 1024 * 1024, total: { cpu: 12, rss_kb: 4 * 1024 * 1024 }, cpu_known: true, workspaces: [] };

const pane = (agent: string, state: "working" | "idle") => ({ id: `p-${agent}-${state}`, agent, radar: { state } });
const machine = (over: Partial<Machine> = {}): Machine =>
  ({ id: "m", label: "Mac", host: "", state: "connected", sessions: [{ id: "w1", tabs: [{ panes: [pane("claude", "working"), pane("", "idle"), pane("codex", "idle")] }] }], health, ...over }) as unknown as Machine;

describe("a Fleet card's bars", () => {
  it("shows the terminals' weight, Processor and Memory, when remuda read them", () => {
    const bars = cardBars(usage, health);
    expect(bars.map((bar) => bar.key)).toEqual(["cpu", "memory"]);
    expect(bars[1]!.share).toBeCloseTo(0.25);
  });
  it("falls back to the host's own load and disk from the vitals, as a viewer link sees them", () => {
    const bars = cardBars(undefined, health);
    expect(bars.map((bar) => bar.key)).toEqual(["load", "disk"]);
    expect(bars[0]!.share).toBeCloseTo(0.5);
    expect(bars[1]!.share).toBeCloseTo(0.45);
  });
  it("draws no bar for a machine with no reading or one that failed", () => {
    expect(cardBars(undefined, undefined)).toEqual([]);
    expect(cardBars(undefined, { ...health, error: "ssh timed out" })).toEqual([]);
  });
  it("turns a full disk and a loaded host amber then red", () => {
    expect(cardBars(undefined, { ...health, disk_used_pct: 85, load1: 4 }).map((bar) => bar.tone)).toEqual(["red", "amber"]);
  });
});

describe("who runs on a machine", () => {
  it("counts the panes that run an agent, and those at work", () => {
    expect(runningOn(machine())).toEqual({ agents: 2, working: 1, workspaces: 1 });
    expect(runningWords({ agents: 2, working: 1, workspaces: 1 })).toBe("2 agents, 1 at work");
    expect(runningWords({ agents: 1, working: 0, workspaces: 1 })).toBe("1 agent");
    expect(runningWords({ agents: 0, working: 0, workspaces: 1 })).toBe("No agent runs here");
  });
});

describe("a machine that does not answer", () => {
  it("says since when it was read and that its agents keep running", () => {
    expect(awayWords(machine({ state: "error" }), now)).toBe("Last read 5 min ago · its agents keep running");
    expect(awayWords(machine({ state: "error", health: undefined }), now)).toBe("Not reached yet · its agents keep running");
    expect(awayWords(machine({ state: "connecting" }), now)).toBe("Connecting…");
  });
});

describe("the card's one button", () => {
  const update = [{ key: "agents", text: "Claude Code 2.2.0 is out", update: "pick" }];
  it("offers the update when one is out, a look when none is, and Reconnect for a machine in error", () => {
    expect(offerOf(machine(), update, false)).toBe("update");
    expect(offerOf(machine(), [], false)).toBe("check");
    expect(offerOf(machine({ state: "error" }), update, false)).toBe("reconnect");
    expect(offerOf(machine({ state: "connecting" }), [], false)).toBeNull();
    expect([offerWords("update"), offerWords("check"), offerWords("reconnect")]).toEqual(["Update…", "Check for updates", "Reconnect"]);
  });
  it("offers a viewer nothing to press", () => {
    expect(offerOf(machine(), update, true)).toBeNull();
    expect(offerOf(machine({ state: "error" }), [], true)).toBeNull();
  });
});

describe("the update line", () => {
  it("names the first concern and counts the others", () => {
    expect(updateLine([], true)).toBe("All up to date");
    expect(updateLine([], false)).toBe("Vitals not read yet");
    expect(updateLine([{ key: "a", text: "Disk 91% full" }], true)).toBe("Disk 91% full");
    expect(updateLine([{ key: "a", text: "Disk 91% full" }, { key: "b", text: "x" }, { key: "c", text: "y" }], true)).toBe("Disk 91% full · and 2 more");
  });
});
