import { describe, expect, it } from "vitest";
import type { LimitWindow, Machine, Pane, Session, Tab } from "./api";
import { datumOf, herdGroups, herdRows, walkOrder } from "./herd";
import { agentKey } from "./sidebarAgents";

const now = Date.parse("2026-12-22T12:00:00Z");
const ago = (minutes: number) => now - minutes * 60_000;

let ids = 0;
const pane = (over: Partial<Pane> = {}): Pane => ({ id: `p${++ids}`, title: "", agent: "claude", cwd: "/x", focused: false, status: "idle", cols: 80, rows: 24, ...over }) as Pane;
const tab = (panes: Pane[]): Tab => ({ id: `t${++ids}`, number: 1, label: "", named: false, status: "idle", panes }) as unknown as Tab;
const session = (name: string, panes: Pane[], over: Partial<Session> = {}): Session => ({ id: `w${++ids}`, name, status: "idle", active_tab_id: "", dir: `/p/${name}`, folder: `/p/${name}`, tabs: [tab(panes)], ...over }) as Session;
const machine = (id: string, sessions: Session[], state: Machine["state"] = "connected"): Machine => ({ id, label: id.toUpperCase(), state, sessions }) as unknown as Machine;

const asking = pane({ radar: { state: "blocked", since: ago(2) } });
const asked = pane({ radar: { state: "blocked", since: ago(9) } });
const stuck = pane({ radar: { state: "working", since: ago(40), alert: "stuck 25 min" } });
const working = pane({ radar: { state: "working", since: ago(5) } });
const done = pane({ radar: { state: "done", last_active: ago(3) } });
const idle = pane({ radar: { state: "idle", last_active: ago(60) } });
const shell = pane({ agent: "" });
const sleeper = pane({ agent: "", asleep: { agent: "claude", title: "Fix the tests", at: "2026-12-22T09:00:00Z" } });

const fleet = [machine("gog", [session("api", [asking, working]), session("web", [done]), session("notes", [shell]), session("old", [sleeper])]), machine("pi", [session("cli", [stuck, asked, idle])]), machine("away", [session("lost", [pane()])], "error")];

const ids2 = (rows: { pane: Pane }[]) => rows.map((r) => r.pane.id);

describe("the herd's rows", () => {
  it("lists every agent, an agent asleep and a shell-only workspace once, and nothing of a machine that is away or a scratch terminal", () => {
    const scratch = session("scratch", [pane({ agent: "" })], { scratch: true });
    const rows = herdRows([...fleet, machine("mac", [scratch])], []);
    expect(rows.map((r) => r.kind).sort()).toEqual(["agent", "agent", "agent", "agent", "agent", "agent", "asleep", "shell"]);
    expect(rows.some((r) => r.machine.id === "away")).toBe(false);
    expect(rows.filter((r) => r.kind === "shell").map((r) => r.pane.id)).toEqual([shell.id]);
  });

  it("puts Needs you first, the oldest wait first — a note and a question alike — then Working, Ready and Resting", () => {
    const rows = herdRows(fleet, []);
    expect(rows.map((r) => r.group)).toEqual(["needs", "needs", "needs", "working", "ready", "resting", "resting", "resting"]);
    expect(ids2(rows).slice(0, 3)).toEqual([stuck.id, asked.id, asking.id]);
    expect(rows[3]!.pane).toBe(working);
    expect(rows[4]!.pane).toBe(done);
    expect(rows[5]!.pane).toBe(idle); // the most recent activity first; the agent asleep and the shell after
  });

  it("counts a plan-limit stop as needing the person", () => {
    const limited = pane({ radar: { state: "idle", last_active: ago(1) }, limit: { hit_at: new Date(ago(1)).toISOString() } });
    expect(herdRows([machine("gog", [session("api", [limited])])], [])[0]!.group).toBe("needs");
  });

  it("sorts a pinned agent first inside its group, and a pinned agent that starts asking joins Needs you", () => {
    const quiet = pane({ radar: { state: "idle", last_active: ago(2) } });
    const pinned = pane({ radar: { state: "idle", last_active: ago(500) } });
    const one = [machine("gog", [session("api", [quiet, pinned])])];
    expect(ids2(herdRows(one, [agentKey("gog", pinned.id)]))).toEqual([pinned.id, quiet.id]);
    const waiting = pane({ radar: { state: "blocked", since: ago(1) } });
    const two = [machine("gog", [session("api", [waiting, pinned])])];
    const rows = herdRows(two, [agentKey("gog", pinned.id)]);
    expect(rows[0]!.pane).toBe(waiting);
    expect(rows[0]!.group).toBe("needs");
  });

  it("marks each row's shape without colour", () => {
    const rows = herdRows(fleet, []);
    expect(rows.map((r) => r.shape)).toEqual(["note", "asking", "asking", "working", "done", "idle", "asleep", "idle"]);
  });
});

describe("the groupings", () => {
  const rows = herdRows(fleet, []);
  it("by attention returns the four groups in order, none that is empty", () => {
    expect(herdGroups(rows, "attention", fleet).map((g) => g.key)).toEqual(["needs", "working", "ready", "resting"]);
    expect(herdGroups(rows.filter((r) => r.group !== "ready"), "attention", fleet).map((g) => g.key)).toEqual(["needs", "working", "resting"]);
  });

  it("by project gathers a group per machine and folder, the liveliest first, the machine named on each", () => {
    const groups = herdGroups(rows, "project", fleet);
    expect(groups.map((g) => g.title)).toEqual(["api", "cli", "web", "old", "notes"].sort((a, b) => ["api", "cli", "web", "old", "notes"].indexOf(a) - ["api", "cli", "web", "old", "notes"].indexOf(b)).filter((n) => groups.some((g) => g.title === n)));
    expect(groups[0]!.machine?.id).toBe("gog");
    expect(groups[0]!.folder?.path).toBe("/p/api");
    expect(groups.find((g) => g.title === "cli")!.rows.map((r) => r.group)).toEqual(["needs", "needs", "resting"]);
  });

  it("keeps two checkouts of one repository under one project only when they share the folder", () => {
    const main = session("app", [pane({ radar: { state: "idle", last_active: ago(1) } })], { folder: "/p/app", dir: "/p/app" });
    const tree = session("feature", [pane({ radar: { state: "idle", last_active: ago(2) } })], { folder: "/p/app", dir: "/w/feature" });
    const groups = herdGroups(herdRows([machine("gog", [main, tree])], []), "project", []);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows).toHaveLength(2);
  });
});

describe("the datum", () => {
  const windows: LimitWindow[] = [{ agent: "claude", name: "5h", used: 100, resets_at: new Date(now + 3600_000).toISOString(), at: new Date(now).toISOString() }];
  const rowOf = (p: Pane, over: Partial<Session> = {}) => herdRows([machine("gog", [session("api", [p], over)])], [])[0]!;

  it("says a wait's age", () => {
    expect(datumOf(rowOf(asking), now, windows).text).toBe("2m");
  });
  it("says the time a plan-limit stop resumes, else its age", () => {
    const limited = pane({ radar: { state: "idle", last_active: ago(10) }, limit: { hit_at: new Date(ago(10)).toISOString() } });
    expect(datumOf(rowOf(limited), now, windows).text).toMatch(/^till /);
    expect(datumOf(rowOf(limited), now, []).text).toBe("10m");
  });
  it("says a working agent's context share, else for how long it works", () => {
    const heavy = pane({ radar: { state: "working", since: ago(5) }, usage: { context: 62_000, window: 100_000 } as Pane["usage"] });
    expect(datumOf(rowOf(heavy), now, windows).text).toBe("62%");
    expect(datumOf(rowOf(working), now, windows).text).toBe("5m");
  });
  it("says a finished agent's changed files, else its pull request, else its age", () => {
    expect(datumOf(rowOf(done, { review: { fresh: 4 } as Session["review"] }), now, windows).text).toBe("4 files");
    const merged = pane({ radar: { state: "done", last_active: ago(3) }, pr: { url: "u", label: "PR #12" } });
    expect(datumOf(rowOf(merged), now, windows).text).toBe("PR #12");
    expect(datumOf(rowOf(done), now, windows).text).toBe("3m");
  });
  it("says a resting agent's age since its last activity, a sleeper's since it slept", () => {
    expect(datumOf(rowOf(idle), now, windows).text).toBe("1h");
    expect(datumOf(rowOf(sleeper), now, windows).text).toBe("3h");
  });
});

describe("the walk", () => {
  it("goes through every agent in the herd's order — Needs you, oldest first, then the groups — shells left out, each once", () => {
    const order = walkOrder(fleet, []).map((a) => a.paneId);
    expect(order).toEqual([stuck.id, asked.id, asking.id, working.id, done.id, idle.id, sleeper.id]);
  });
  it("puts a pinned agent first inside its group", () => {
    const order = walkOrder(fleet, [agentKey("gog", asking.id)]).map((a) => a.paneId);
    expect(order.slice(0, 3)).toEqual([asking.id, stuck.id, asked.id]);
  });
});
