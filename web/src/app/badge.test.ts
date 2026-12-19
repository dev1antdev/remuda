import { describe, expect, it } from "vitest";
import type { Machine, Pane, Session } from "@/features/roster/api";
import { DEFAULT_RADAR } from "@/features/roster/radar";
import { stepAgent } from "@/features/roster/sidebarAgents";
import { badgeOf, needOf, needingMe, needsMe, pressing, sameBadge, SHELL_TONE, titleFor } from "./badge";

const NOW = 1_700_000_000_000;

function pane(id: string, agent: string, radar?: Pane["radar"]): Pane {
  return { id, title: id, agent, cwd: `/w/${id}`, focused: false, status: agent ? "idle" : "shell", cols: 80, rows: 24, radar };
}

function session(id: string, panes: Pane[]): Session {
  return { id, name: id, status: "idle", active_tab_id: `${id}-t`, tabs: [{ id: `${id}-t`, label: "1", number: 1, named: false, status: "idle", panes }] };
}

function machine(id: string, panes: Pane[], state: Machine["state"] = "connected"): Machine {
  return { id, label: id, state, sessions: [session(`${id}-s`, panes)] } as unknown as Machine;
}

describe("titleFor", () => {
  it("counts in front only while someone needs the person", () => {
    expect(titleFor(0)).toBe("remuda");
    expect(titleFor(1)).toBe("(1) remuda");
    expect(titleFor(12)).toBe("(12) remuda");
  });
});

describe("needsMe", () => {
  it("is a question, a watchdog note or a finish not looked at", () => {
    expect(needsMe(pane("b", "codex", { state: "blocked" }), DEFAULT_RADAR, NOW)).toBe(true);
    expect(needsMe(pane("d", "claude", { state: "done" }), DEFAULT_RADAR, NOW)).toBe(true);
    expect(needsMe(pane("a", "claude", { state: "working", alert: "stuck" }), DEFAULT_RADAR, NOW)).toBe(true);
    expect(needsMe(pane("w", "claude", { state: "working" }), DEFAULT_RADAR, NOW)).toBe(false);
    expect(needsMe(pane("f", "gemini", { state: "idle", last_active: NOW - 5 * 60_000 }), DEFAULT_RADAR, NOW)).toBe(false);
  });
});

describe("needingMe, as Alt+N walks it", () => {
  const roster = [
    machine("local", [pane("w", "claude", { state: "working" }), pane("b", "codex", { state: "blocked" }), pane("s", "", { state: "blocked" })]),
    machine("away", [pane("x", "claude", { state: "blocked" })], "connecting"),
    machine("gog", [pane("d", "claude", { state: "done" }), pane("a", "claude", { state: "working", alert: "stuck" })]),
  ];
  const walk = (from: string) => {
    const next = stepAgent(needingMe(roster, DEFAULT_RADAR, NOW), from, 1);
    return next && `${next.machineId}|${next.paneId}`;
  };
  it("goes round the Needs-you queue in its order first, then the other needs in the roster's order, a machine away and a shell left out", () => {
    expect(walk("")).toBe("local|b");
    expect(walk("local|b")).toBe("gog|a");
    expect(walk("gog|a")).toBe("gog|d");
    expect(walk("gog|d")).toBe("local|b");
    expect(walk("local|w")).toBe("local|b");
  });
  it("puts the longest wait first across machines, a finish after every queued agent, and a scratch question after the queue yet reachable", () => {
    const recent = pane("r", "claude", { state: "blocked", since: NOW - 60_000 });
    const old = pane("o", "codex", { state: "blocked", since: NOW - 6 * 60_000 });
    const dup = pane("u", "claude", { state: "blocked", since: NOW - 2 * 60_000 });
    const stuck = pane("a", "claude", { state: "working", alert: "stuck 25 min" });
    const finished = pane("d", "claude", { state: "done" });
    const scratch = pane("q", "claude", { state: "blocked" });
    const local = machine("local", [recent, finished, dup]);
    local.sessions[0]!.tabs.push({ ...local.sessions[0]!.tabs[0]!, id: "local-t2" });
    local.sessions.push({ ...session("scratch", [scratch]), scratch: true });
    const gog = machine("gog", [old, stuck]);
    const order = needingMe([local, gog], DEFAULT_RADAR, NOW).map((a) => `${a.machineId}|${a.paneId}`);
    expect(order).toEqual(["gog|o", "local|u", "local|r", "gog|a", "local|d", "local|q"]);
    expect(new Set(order).size).toBe(order.length);
  });
  it("finds nobody when every agent is fine", () => {
    expect(needingMe([machine("local", [pane("w", "claude", { state: "working" })])], DEFAULT_RADAR, NOW)).toEqual([]);
  });
});

describe("needOf", () => {
  it("is a question for an open question, a note for any watchdog note, done for a finish, and nothing otherwise", () => {
    expect(needOf(pane("a", "claude", { state: "blocked" }), DEFAULT_RADAR, NOW)).toBe("question");
    expect(needOf(pane("a", "claude", { state: "working", alert: "stuck" }), DEFAULT_RADAR, NOW)).toBe("note");
    expect(needOf(pane("a", "claude", { state: "done" }), DEFAULT_RADAR, NOW)).toBe("done");
    expect(needOf(pane("a", "claude", { state: "working" }), DEFAULT_RADAR, NOW)).toBeNull();
    expect(needOf(pane("a", "claude", { state: "idle", last_active: NOW - 60_000 }), DEFAULT_RADAR, NOW)).toBeNull();
  });
  it("puts a note ahead of a question on the same agent; a shell counts for nothing", () => {
    expect(needOf(pane("a", "claude", { state: "blocked", alert: "waiting" }), DEFAULT_RADAR, NOW)).toBe("note");
    expect(needOf(pane("sh", "", { state: "blocked" }), DEFAULT_RADAR, NOW)).toBeNull();
  });
});

describe("SHELL_TONE", () => {
  it("keeps the Mac bridge's names: red for a question, amber for a note, green for a finish", () => {
    expect(SHELL_TONE).toEqual({ question: "red", note: "amber", done: "green" });
  });
});

describe("pressing", () => {
  it("keeps the more urgent need, a note ahead of a question ahead of a finish", () => {
    expect(pressing(null, "done")).toBe("done");
    expect(pressing("done", null)).toBe("done");
    expect(pressing("done", "question")).toBe("question");
    expect(pressing("question", "note")).toBe("note");
    expect(pressing("note", "question")).toBe("note");
    expect(pressing(null, null)).toBeNull();
  });
});

describe("badgeOf", () => {
  it("counts every agent that needs the person over connected machines and takes the most pressing need", () => {
    const machines = [
      machine("local", [pane("a", "claude", { state: "done" }), pane("b", "codex", { state: "working" }), pane("c", "claude", { state: "working", alert: "loop" })]),
      machine("gog", [pane("d", "claude", { state: "blocked" })]),
    ];
    expect(badgeOf(machines, DEFAULT_RADAR, NOW)).toEqual({ count: 3, need: "note" });
  });
  it("leaves out a machine that is not connected and reads zero with no need when nobody needs anyone", () => {
    expect(badgeOf([machine("gog", [pane("d", "claude", { state: "blocked" })], "error")], DEFAULT_RADAR, NOW)).toEqual({ count: 0, need: null });
    expect(badgeOf([machine("local", [pane("b", "codex", { state: "working" })])], DEFAULT_RADAR, NOW)).toEqual({ count: 0, need: null });
  });
  it("leaves out the one pane given, taking the need of the rest, and none for no pane given", () => {
    const machines = [
      machine("local", [pane("a", "claude", { state: "done" }), pane("b", "codex", { state: "working" }), pane("c", "claude", { state: "working", alert: "loop" })]),
      machine("gog", [pane("d", "claude", { state: "blocked" })]),
    ];
    expect(badgeOf(machines, DEFAULT_RADAR, NOW, { machineId: "local", paneId: "a" })).toEqual({ count: 2, need: "note" });
    expect(badgeOf(machines, DEFAULT_RADAR, NOW, { machineId: "gog", paneId: "d" })).toEqual({ count: 2, need: "note" });
    expect(badgeOf(machines, DEFAULT_RADAR, NOW, { machineId: "local", paneId: "d" })).toEqual({ count: 3, need: "note" });
    expect(badgeOf(machines, DEFAULT_RADAR, NOW, null)).toEqual(badgeOf(machines, DEFAULT_RADAR, NOW));
  });
});

describe("sameBadge", () => {
  it("compares the count and the need", () => {
    expect(sameBadge({ count: 1, need: "question" }, { count: 1, need: "question" })).toBe(true);
    expect(sameBadge({ count: 1, need: "question" }, { count: 2, need: "question" })).toBe(false);
    expect(sameBadge({ count: 1, need: "question" }, { count: 1, need: "note" })).toBe(false);
  });
});
