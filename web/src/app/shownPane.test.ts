import { describe, expect, it } from "vitest";
import type { Machine, Pane, Session, Tab } from "@/features/roster/api";
import { DEFAULT_RADAR } from "@/features/roster/radar";
import { entries, entryItems } from "@/features/roster/workspaces";
import { heldSelection, shownPane, type Located, type SidebarOrder } from "./shownPane";

const pane = (id: string, agent = "", focused = false) => ({ id, agent, cwd: "/tmp", title: "", status: "idle", focused, cols: 80, rows: 24 }) as unknown as Pane;
const tab = (id: string, panes: Pane[]) => ({ id, label: id, number: 1, named: false, status: "idle", panes }) as unknown as Tab;
const session = (id: string, tabs: Tab[], over: Partial<Session> = {}) => ({ id, name: id, dir: `/tmp/${id}`, active_tab_id: tabs[0]?.id ?? "", tabs, ...over }) as unknown as Session;
const machine = (id: string, sessions: Session[]) => ({ id, label: id, state: "connected", sessions }) as unknown as Machine;
const roster = (machines: Machine[]): Located[] => machines.flatMap((m) => m.sessions.flatMap((s) => s.tabs.flatMap((t) => t.panes.map((p) => ({ machine: m, session: s, tab: t, pane: p })))));

// orderOf lays a machine's workspaces out in the given session-id order, the way a sidebar order would
const orderOf = (ids: string[]): SidebarOrder => (m) => {
  const items = entries(m, { ...DEFAULT_RADAR, order: "herdr" }).flatMap(entryItems);
  return [...items].sort((a, b) => ids.indexOf(a.session.id) - ids.indexOf(b.session.id));
};
const herdr: SidebarOrder = (m) => entries(m, { ...DEFAULT_RADAR, order: "herdr" }).flatMap(entryItems);
const at = (panes: Located[], id: string) => panes.find((x) => x.pane.id === id)!;

describe("shownPane", () => {
  it("is the pane asked for while the roster has it, the floating terminal's own shell too", () => {
    const panes = roster([machine("local", [session("scratch", [tab("s1", [pane("w1:p1", "claude")])], { scratch: true }), session("api", [tab("t1", [pane("w2:p1", "codex")])])])]);
    expect(shownPane(panes, { machineId: "local", paneId: "w2:p1" })?.pane.id).toBe("w2:p1");
    expect(shownPane(panes, { machineId: "local", paneId: "w1:p1" })?.pane.id).toBe("w1:p1");
  });
  it("falls back to the first agent pane, never one in the floating terminal's shell where an agent was started", () => {
    const panes = roster([
      machine("local", [session("scratch", [tab("s1", [pane("w1:p1", "claude")])], { scratch: true }), session("web", [tab("t1", [pane("w3:p1")])]), session("api", [tab("t1", [pane("w2:p1", "codex")])])]),
    ]);
    expect(shownPane(panes, null)?.pane.id).toBe("w2:p1");
    expect(shownPane(panes, { machineId: "local", paneId: "w9:p9" })?.pane.id).toBe("w2:p1");
  });
  it("falls back to the first pane that is not the drawer's when no agent runs, and to nothing on an empty roster", () => {
    expect(shownPane(roster([machine("local", [session("scratch", [tab("s1", [pane("w1:p1", "claude")])], { scratch: true }), session("web", [tab("t1", [pane("w3:p1")])])])]), null)?.pane.id).toBe("w3:p1");
    expect(shownPane(roster([machine("local", [session("scratch", [tab("s1", [pane("w1:p1", "claude")])], { scratch: true })])]), null)).toBeNull();
    expect(shownPane([], null)).toBeNull();
  });
});

describe("shownPane beside the pane that went", () => {
  const tabs3 = () => [tab("t1", [pane("p1")]), tab("t2", [pane("p2")]), tab("t3", [pane("p3")])];

  it("shows the tab to the right of the closed one, on the pane a click on that tab opens", () => {
    const old = roster([machine("local", [session("w", tabs3())])]);
    const right = tab("t3", [pane("p3"), pane("p3b", "", true)]);
    const next = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), right])])]);
    expect(shownPane(next, { machineId: "local", paneId: "p2" }, at(old, "p2"), herdr)?.pane.id).toBe("p3b");
  });

  it("shows the tab to the left when there is none to the right", () => {
    const old = roster([machine("local", [session("w", tabs3())])]);
    const next = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t2", [pane("p2")])])])]);
    expect(shownPane(next, { machineId: "local", paneId: "p3" }, at(old, "p3"), herdr)?.pane.id).toBe("p2");
  });

  it("walks further right when the neighbour went in the same change, then left", () => {
    const old = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t2", [pane("p2")]), tab("t3", [pane("p3")]), tab("t4", [pane("p4")])])])]);
    const bothRightGone = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t4", [pane("p4")])])])]);
    expect(shownPane(bothRightGone, { machineId: "local", paneId: "p2" }, at(old, "p2"), herdr)?.pane.id).toBe("p4");
    const allRightGone = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t2", [pane("p2")])])])]);
    expect(shownPane(allRightGone, { machineId: "local", paneId: "p3" }, at(old, "p3"), herdr)?.pane.id).toBe("p2");
  });

  it("shows the next pane of a split tab, else the previous, while the tab remains", () => {
    const old = roster([machine("local", [session("w", [tab("t1", [pane("p1"), pane("p2"), pane("p3")])])])]);
    expect(shownPane(roster([machine("local", [session("w", [tab("t1", [pane("p1"), pane("p3")])])])]), { machineId: "local", paneId: "p2" }, at(old, "p2"), herdr)?.pane.id).toBe("p3");
    expect(shownPane(roster([machine("local", [session("w", [tab("t1", [pane("p1"), pane("p2")])])])]), { machineId: "local", paneId: "p3" }, at(old, "p3"), herdr)?.pane.id).toBe("p2");
  });

  it("shows the workspace below in the same folder when the last tab closes, else the one above, on the pane its card opens", () => {
    const ws = (id: string, panes: Pane[], folder: string) => session(id, [tab(`${id}-t`, panes)], { folder });
    const old = roster([machine("local", [ws("wa", [pane("pa")], "/p"), ws("wb", [pane("pb")], "/p"), ws("wc", [pane("pc", "")], "/p")])]);
    const below = roster([machine("local", [ws("wa", [pane("pa")], "/p"), ws("wc", [pane("pc", "")], "/p")])]);
    // wc is a shell: its card opens its representative pane
    expect(shownPane(below, { machineId: "local", paneId: "pb" }, at(old, "pb"), herdr)?.pane.id).toBe("pc");
    const oldTop = roster([machine("local", [ws("wa", [pane("pa")], "/p"), ws("wb", [pane("pb")], "/p"), ws("wc", [pane("pc")], "/p")])]);
    const aboveOnly = roster([machine("local", [ws("wa", [pane("pa")], "/p"), ws("wb", [pane("pb")], "/p")])]);
    expect(shownPane(aboveOnly, { machineId: "local", paneId: "pc" }, at(oldTop, "pc"), herdr)?.pane.id).toBe("pb");
  });

  it("shows the nearest card of another folder on the same machine when its folder empties, never another machine", () => {
    const ws = (id: string, p: Pane, folder: string) => session(id, [tab(`${id}-t`, [p])], { folder });
    const old = roster([
      machine("local", [ws("w1", pane("p1"), "/a"), ws("w2", pane("p2"), "/b"), ws("w3", pane("p3"), "/c")]),
      machine("gog", [ws("w9", pane("p9"), "/z")]),
    ]);
    const next = roster([
      machine("local", [ws("w1", pane("p1"), "/a"), ws("w3", pane("p3"), "/c")]),
      machine("gog", [ws("w9", pane("p9"), "/z")]),
    ]);
    expect(shownPane(next, { machineId: "local", paneId: "p2" }, at(old, "p2"), orderOf(["w1", "w2", "w3", "w9"]))?.pane.id).toBe("p3");
    const topGone = roster([
      machine("local", [ws("w1", pane("p1"), "/a"), ws("w2", pane("p2"), "/b")]),
      machine("gog", [ws("w9", pane("p9"), "/z")]),
    ]);
    expect(shownPane(topGone, { machineId: "local", paneId: "p3" }, at(old, "p3"), orderOf(["w1", "w2", "w3", "w9"]))?.pane.id).toBe("p2");
  });

  it("falls back to the first agent pane when nothing is left on its machine, never one of the floating terminal's", () => {
    const old = roster([machine("local", [session("w", [tab("t1", [pane("p1")])], { folder: "/a" })])]);
    const next = roster([
      machine("local", [session("scratch", [tab("s1", [pane("s", "claude")])], { scratch: true })]),
      machine("gog", [session("w9", [tab("t9", [pane("p9", "codex")])], { folder: "/z" })]),
    ]);
    expect(shownPane(next, { machineId: "local", paneId: "p1" }, at(old, "p1"), herdr)?.pane.id).toBe("p9");
  });

  it("keeps the pane last on screen while the roster still has it, as the fresh object of the new roster", () => {
    const old = roster([machine("local", [session("w", [tab("t1", [pane("p1")])])])]);
    const next = roster([machine("local", [session("w", [tab("t1", [pane("p1")])])])]);
    expect(shownPane(next, { machineId: "local", paneId: "gone" }, at(old, "p1"))).toBe(at(next, "p1"));
  });

  it("stays on the neighbour chosen after a close on the next look with the same gone request", () => {
    const old = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t2", [pane("p2")]), tab("t3", [pane("p3")])])])]);
    const next = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t3", [pane("p3")])])])]);
    const first = shownPane(next, { machineId: "local", paneId: "p2" }, at(old, "p2"), herdr);
    expect(first?.pane.id).toBe("p3");
    const again = shownPane(next, { machineId: "local", paneId: "p2" }, first, herdr);
    expect(again).toBe(first);
  });

  it("shows the requested pane whatever was last on screen", () => {
    const old = roster([machine("local", [session("w", [tab("t1", [pane("p1")]), tab("t2", [pane("p2")])])])]);
    expect(shownPane(old, { machineId: "local", paneId: "p1" }, at(old, "p2"), herdr)?.pane.id).toBe("p1");
    expect(shownPane(old, { machineId: "local", paneId: "p2" }, at(old, "p1"), herdr)?.pane.id).toBe("p2");
  });

  it("falls back as ever when the pane last on screen was in a scratch session that went entirely", () => {
    const old = roster([machine("local", [session("scratch", [tab("s1", [pane("s1p", "claude")])], { scratch: true }), session("w", [tab("t1", [pane("p2", "codex")])], { folder: "/b" })])]);
    const next = roster([machine("local", [session("scratch", [tab("s2", [pane("s2p", "")])], { scratch: true }), session("w", [tab("t1", [pane("p2", "codex")])], { folder: "/b" })])]);
    expect(shownPane(next, null, at(old, "s1p"), herdr)?.pane.id).toBe("p2");
  });
});

describe("heldSelection", () => {
  it("holds the pane on screen only when nothing was asked for", () => {
    const [shown] = roster([machine("local", [session("web", [tab("t1", [pane("w3:p1")])])])]);
    expect(heldSelection({ machineId: "local", paneId: "w2:p1" }, shown!)).toBeNull();
    expect(heldSelection(null, null)).toBeNull();
    expect(heldSelection(null, shown!)).toEqual({ machineId: "local", paneId: "w3:p1" });
  });
});
