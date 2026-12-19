import { describe, expect, it } from "vitest";
import type { Machine, Pane, Session, Tab } from "./api";
import { DEFAULT_RADAR } from "./radar";
import type { Asked } from "./questions";
import {
  agentKey,
  askWords,
  elbowOf,
  fleetTally,
  inboxAsk,
  inboxShape,
  livePins,
  opensWords,
  pinnedRows,
  reasonOf,
  reasonWords,
  shapeOf,
  stepAgent,
  subagentCount,
  subagentsFolded,
  subagentsOf,
  syncTip,
  syncWords,
  tallyOf,
  toggledSubagents,
  togglePin,
  waitingAgents,
  walkOrder,
} from "./sidebarAgents";

const now = 1_000_000_000_000;
const ago = (minutes: number) => now - minutes * 60_000;

let ids = 0;
const pane = (over: Partial<Pane> = {}): Pane => ({ id: `p${++ids}`, title: "", agent: "claude", cwd: "/x", focused: false, status: "idle", cols: 80, rows: 24, ...over }) as Pane;
const tab = (panes: Pane[]): Tab => ({ id: `t${++ids}`, number: 1, label: "", named: false, status: "idle", panes }) as unknown as Tab;
const session = (name: string, panes: Pane[], over: Partial<Session> = {}): Session => ({ id: `w${++ids}`, name, status: "idle", active_tab_id: "", tabs: [tab(panes)], ...over }) as Session;
const machine = (id: string, sessions: Session[], state: Machine["state"] = "connected"): Machine => ({ id, label: id.toUpperCase(), state, sessions }) as unknown as Machine;

describe("shapeOf", () => {
  it("gives the shapes that read without colour: a question asks, a note or limit stops, and each state has its mark", () => {
    expect(shapeOf(pane({ radar: { state: "working" } }), "working")).toBe("working");
    expect(shapeOf(pane({ radar: { state: "blocked" } }), "blocked")).toBe("asking");
    expect(shapeOf(pane({ radar: { state: "blocked", alert: "waiting 20 min" } }), "blocked")).toBe("note");
    expect(shapeOf(pane({ radar: { state: "working", alert: "stuck 25 min" } }), "working")).toBe("note");
    expect(shapeOf(pane({ radar: { state: "idle" }, limit: { hit_at: "2026-11-02T03:00:00Z" } }), "idle")).toBe("note");
    expect(shapeOf(pane({ radar: { state: "done" }, limit: { hit_at: "2026-11-02T03:00:00Z" } }), "done")).toBe("note");
    expect(shapeOf(pane({ radar: { state: "done" } }), "done")).toBe("done");
    for (const d of ["idle", "idle_fresh", "idle_stale", "unknown"] as const) expect(shapeOf(pane({ radar: { state: "idle" } }), d)).toBe("idle");
    expect(shapeOf(pane({ agent: "", asleep: { agent: "claude", at: "2026-12-16T09:00:00Z", unseen: true } }), "idle")).toBe("asleep");
    expect(shapeOf(pane({ asleep: { agent: "claude", at: "2026-12-16T09:00:00Z" } }), "done")).toBe("done"); // an agent running is never asleep
  });

  it("still marks working while a plan limit's hit is waiting for its state to settle", () => {
    expect(shapeOf(pane({ radar: { state: "working" }, limit: { hit_at: "2026-11-02T03:00:00Z" } }), "working")).toBe("working");
  });
});

describe("subagentsFold", () => {
  it("folds an agent's subagents unless a saved choice says otherwise", () => {
    expect(subagentsFolded({}, "gog|p1")).toBe(true);
    expect(subagentsFolded({ "gog|p1": false }, "gog|p1")).toBe(false);
    expect(subagentsFolded({ "gog|p1": true }, "gog|p1")).toBe(true);
  });

  it("toggles one agent's fold from absent to explicit, and back, leaving others untouched", () => {
    const original = { "gog|other": true };
    const opened = toggledSubagents(original, "gog|p1");
    expect(opened).toEqual({ "gog|other": true, "gog|p1": false });
    expect(toggledSubagents(opened, "gog|p1")).toEqual({ "gog|other": true, "gog|p1": true });
    expect(toggledSubagents({ "gog|p1": false }, "gog|p1")).toEqual({ "gog|p1": true });
  });
});

describe("inboxShape", () => {
  it("marks a watchdog note blocked and everything else waiting", () => {
    expect(inboxShape(pane({ radar: { state: "blocked" } }))).toBe("asking");
    expect(inboxShape(pane({ radar: { state: "working", alert: "stuck 25 min" } }))).toBe("note");
    expect(inboxShape(pane({ radar: { state: "blocked", alert: "waiting 15 min" } }))).toBe("note");
  });
});

describe("waitingAgents", () => {
  it("lists every agent that asks or carries a note on a connected machine, the oldest wait first", () => {
    const recent = pane({ radar: { state: "blocked", since: ago(2) } });
    const old = pane({ radar: { state: "working", since: ago(40), alert: "stuck 25 min" } });
    const unstamped = pane({ radar: { state: "blocked" } });
    const away = pane({ radar: { state: "blocked", since: ago(90) } });
    const scratch = pane({ agent: "claude", radar: { state: "blocked", since: ago(99) } });
    const machines = [
      machine("gog", [session("api", [recent, pane({ radar: { state: "working" } })]), session("db", [unstamped]), session("scratch", [scratch], { scratch: true })]),
      machine("mac", [session("web", [old])]),
      machine("pi", [session("x", [away])], "error"),
    ];
    expect(waitingAgents(machines).map((w) => w.key)).toEqual([agentKey("mac", old.id), agentKey("gog", recent.id), agentKey("gog", unstamped.id)]);
  });

  it("lists each waiting pane once, though it stands in two tabs, and once per machine for the same pane id", () => {
    const waiting = pane({ radar: { state: "blocked", since: ago(5) } });
    const twice = session("api", [waiting]);
    twice.tabs.push(tab([waiting]));
    const machines = [machine("gog", [twice]), machine("mac", [session("web", [waiting])])];
    expect(waitingAgents(machines).map((w) => w.key)).toEqual([agentKey("gog", waiting.id), agentKey("mac", waiting.id)]);
  });

  it("leaves out the resolved, a scratch session and the machines not connected", () => {
    const resolved = pane({ radar: { state: "working", since: ago(10) } });
    const stuck = pane({ radar: { state: "working", since: ago(30), alert: "stuck 25 min" } });
    const away = pane({ radar: { state: "blocked", since: ago(60) } });
    const machines = [
      machine("gog", [session("api", [resolved, stuck])]),
      machine("pi", [session("x", [away])], "connecting"),
      machine("box", [session("y", [away])], "error"),
    ];
    expect(waitingAgents(machines).map((w) => w.key)).toEqual([agentKey("gog", stuck.id)]);
  });
});

describe("reasonOf", () => {
  it("names a permission or a question by the dialog, a stuck agent by its note, and nothing guessed", () => {
    expect(reasonOf(pane({ radar: { state: "blocked" } }), "permission")).toBe("permission");
    expect(reasonOf(pane({ radar: { state: "blocked", alert: "waiting for your answer for 15 min" } }), "question")).toBe("question");
    expect(reasonOf(pane({ radar: { state: "blocked" } }), "unknown")).toBe("unknown");
    expect(reasonOf(pane({ radar: { state: "blocked" } }), undefined)).toBe("unknown");
    expect(reasonOf(pane({ radar: { state: "working", alert: "stuck 25 min" } }), undefined)).toBe("stuck");
    expect(reasonOf(pane({ radar: { state: "working", alert: "stuck 25 min" } }), "permission")).toBe("stuck");
    expect(reasonOf(pane({ radar: { state: "working" } }), undefined)).toBe("unknown");
  });

  it("says each reason in words", () => {
    expect(reasonWords("permission")).toBe("Permission");
    expect(reasonWords("question")).toBe("Question");
    expect(reasonWords("stuck")).toBe("Stuck");
    expect(reasonWords("unknown")).toBe("Reason unknown");
  });

  it("says where a row opens its agent, as the open.lens pref sets it", () => {
    expect(opensWords("terminal")).toBe("Opens in the terminal");
    expect(opensWords("chat")).toBe("Opens the chat");
    expect(opensWords("keep")).toBe("Opens in the lens on screen");
  });
});

describe("tallyOf", () => {
  it("counts the agents, the ones that need you — a stuck one among them, not among the working — the working and the finished", () => {
    const sessions = [session("a", [pane({ radar: { state: "working" } }), pane({ radar: { state: "working", alert: "stuck" } }), pane({ agent: "" })]), session("b", [pane({ radar: { state: "blocked" } }), pane({ radar: { state: "done" } })])];
    expect(tallyOf(sessions)).toEqual({ agents: 4, needs: 2, working: 1, done: 1 });
    expect(fleetTally([machine("gog", sessions), machine("pi", sessions, "connecting")])).toEqual({ agents: 4, needs: 2, working: 1, done: 1 });
  });
});

describe("pins", () => {
  const a = pane();
  const b = pane();
  const machines = [machine("gog", [session("api", [a, b])]), machine("pi", [], "error")];

  it("pins at the end and unpins", () => {
    expect(togglePin([], "gog|p1")).toEqual(["gog|p1"]);
    expect(togglePin(["gog|p1", "gog|p2"], "gog|p1")).toEqual(["gog|p2"]);
  });

  it("draws the pinned agents in pin order, the ones the roster shows", () => {
    const rows = pinnedRows(machines, [agentKey("gog", b.id), "pi|w1:p1", agentKey("gog", a.id)]);
    expect(rows.map((r) => r.row.pane)).toEqual([b, a]);
    expect(rows[0]!.row.session.name).toBe("api");
  });

  it("lets go of a pin whose agent is gone from a connected machine, or whose machine the fleet no longer has", () => {
    expect(livePins(machines, [agentKey("gog", a.id), "gog|w9:p9", "pi|w1:p1", "gone|w1:p1"])).toEqual([agentKey("gog", a.id), "pi|w1:p1"]);
    expect(livePins([], ["gog|w9:p9"])).toEqual(["gog|w9:p9"]);
    expect(livePins([machine("gog", [])], ["gog|w9:p9"])).toEqual(["gog|w9:p9"]);
  });

  it("keeps the line and the pin of an agent an idle sleep put to sleep", () => {
    const sleeper = pane({ agent: "", asleep: { agent: "claude", title: "Fix the tests", at: "2026-12-16T09:00:00Z", unseen: true } });
    const fleet = [machine("gog", [session("api", [sleeper])])];
    expect(pinnedRows(fleet, [agentKey("gog", sleeper.id)]).map((r) => r.row.pane)).toEqual([sleeper]);
    expect(walkOrder(fleet, DEFAULT_RADAR, []).map((a) => agentKey(a.machineId, a.paneId))).toEqual([agentKey("gog", sleeper.id)]);
  });

  it("keeps the pin of an agent whose pane stands as a bare shell for a while: asleep, restarting, after a reboot", () => {
    const asleep = pane({ agent: "" }); // its agent left, its shell stays, and waking starts it again in the same pane
    const fleet = [machine("gog", [session("api", [asleep], { asleep: { at: "2026-11-15T09:00:00Z", agents: 1 } })])];
    expect(livePins(fleet, [agentKey("gog", asleep.id)])).toEqual([agentKey("gog", asleep.id)]);
    expect(pinnedRows(fleet, [agentKey("gog", asleep.id)])).toEqual([]); // drawn again once an agent runs there
  });
});

describe("subagents", () => {
  it("names the working ones, counts the rest, and draws the last on a rounded elbow", () => {
    const p = pane({ subagents: { working: 4, session: "s1", list: [{ id: "agent-a", description: "explore · cart" }, { id: "agent-b", description: "test-runner" }] } });
    expect(subagentsOf(p)).toEqual({ list: p.subagents!.list, more: 2 });
    expect(subagentCount(p)).toBe(4);
    expect(subagentCount(pane())).toBe(0);
    expect([0, 1, 2].map((i) => elbowOf(i, 3))).toEqual(["├", "├", "└"]);
  });
});

describe("the walk", () => {
  const first = pane({ radar: { state: "idle", last_active: ago(60) } });
  const second = pane({ radar: { state: "working" } });
  const shell = pane({ agent: "" });
  const third = pane({ radar: { state: "done", last_active: ago(5) } });
  const machines = [machine("gog", [session("api", [first]), session("web", [second, shell])], "connected"), machine("mac", [session("cli", [third])])];

  it("goes through every agent in the order drawn, the pinned first, each once, shells left out", () => {
    const order = walkOrder(machines, DEFAULT_RADAR, [agentKey("mac", third.id)]).map((a) => agentKey(a.machineId, a.paneId));
    expect(order).toEqual([agentKey("mac", third.id), agentKey("gog", second.id), agentKey("gog", first.id)]);
  });

  it("walks the order by ticket prefix as drawn while the screen-sharing mode hides a workspace: under no prefix", () => {
    const acme = pane({ radar: { state: "idle" } });
    const docs = pane({ radar: { state: "idle" } });
    const fleet = [machine("gog", [session("ACME-12 login", [acme]), session("PR-7 docs", [docs])])];
    const prefixes = { ...DEFAULT_RADAR, order: "prefix" as const };
    const keys = (masked?: (machineId: string, s: Session) => boolean) => walkOrder(fleet, prefixes, [], masked).map((a) => a.paneId);
    expect(keys()).toEqual([acme.id, docs.id]);
    expect(keys((_m, s) => s.name.startsWith("ACME"))).toEqual([docs.id, acme.id]);
  });

  it("steps round and round, from the first when the pane on screen is none of them", () => {
    const order = walkOrder(machines, DEFAULT_RADAR, []);
    const keys = order.map((a) => agentKey(a.machineId, a.paneId));
    const step = (from: string, by: 1 | -1) => {
      const next = stepAgent(order, from, by);
      return next ? agentKey(next.machineId, next.paneId) : null;
    };
    expect(step(keys[0]!, 1)).toBe(keys[1]);
    expect(step(keys[keys.length - 1]!, 1)).toBe(keys[0]);
    expect(step(keys[0]!, -1)).toBe(keys[keys.length - 1]);
    expect(step("", 1)).toBe(keys[0]);
    expect(step("", -1)).toBe(keys[keys.length - 1]);
    expect(stepAgent([], "", 1)).toBeNull();
  });
});

describe("words", () => {
  it("says what an inbox row waits on: the ask, else the note, else an answer", () => {
    expect(askWords(pane({ radar: { state: "blocked" } }), "Bash command · rm -rf build")).toBe("Bash command · rm -rf build");
    expect(askWords(pane({ radar: { state: "blocked" } }), undefined)).toBe("waiting for your answer");
    expect(askWords(pane({ radar: { state: "working", alert: "stuck 25 min" } }), undefined)).toBe("stuck 25 min");
  });

  it("lays out what a Needs-you row says: reason, a known command with its head as code, else the words, never read for a hidden folder", () => {
    const asked: Asked = { line: "Bash command · go build ./...", kind: "permission", command: "go build ./...", head: "Bash command" };
    expect(inboxAsk(pane({ radar: { state: "blocked" } }), asked, false)).toEqual({ reason: "permission", head: "Bash command", ask: "go build ./...", code: true });
    expect(inboxAsk(pane({ radar: { state: "blocked" } }), { ...asked, command: "", head: "" }, false)).toEqual({ reason: "permission", head: "", ask: "Bash command · go build ./...", code: false });
    expect(inboxAsk(pane({ radar: { state: "blocked" } }), { line: "Which database?", kind: "question", command: "", head: "" }, false)).toEqual({ reason: "question", head: "", ask: "Which database?", code: false });
    expect(inboxAsk(pane({ radar: { state: "blocked" } }), undefined, false)).toEqual({ reason: "unknown", head: "", ask: "waiting for your answer", code: false });
    expect(inboxAsk(pane({ radar: { state: "working", alert: "stuck 25 min" } }), undefined, false)).toEqual({ reason: "stuck", head: "", ask: "stuck 25 min", code: false });
    expect(inboxAsk(pane({ radar: { state: "blocked" } }), asked, true)).toEqual({ reason: "unknown", head: "", ask: "waiting for your answer", code: false });
  });

  it("says the distance from the upstream with the zeros left out, nothing when level or unknown", () => {
    expect(syncWords({ ahead: 2, behind: 1 })).toBe("↑2 ↓1");
    expect(syncWords({ ahead: 0, behind: 3 })).toBe("↓3");
    expect(syncWords({ ahead: 0, behind: 0 })).toBe("");
    expect(syncWords(undefined)).toBe("");
    expect(syncTip({ ahead: 2, behind: 0 })).toBe("2 commits not pushed · as of the last fetch");
  });
});
