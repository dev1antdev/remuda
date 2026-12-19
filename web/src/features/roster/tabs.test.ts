import { describe, expect, it } from "vitest";
import type { Pane, Tab } from "./api";
import { closeTabAsk, othersNeedYou, paneWordParts, paneWords, pickerRows, STATUS_WORDS, tabAgent, tabFaces, tabPane } from "./tabs";

const pane = (over: Partial<Pane> = {}): Pane => ({ id: "p", title: "", agent: "claude", cwd: "/x", focused: false, status: "idle", cols: 80, rows: 24, ...over }) as Pane;
const tab = (id: string, number: number, panes: Pane[], over: Partial<Tab> = {}): Tab => ({ id, number, label: "", named: false, status: "idle", panes, ...over }) as unknown as Tab;

describe("tabAgent", () => {
  it("is the focused agent pane's kind, else the first agent's, none for shells", () => {
    expect(tabAgent(tab("a", 1, [pane({ agent: "" }), pane({ agent: "codex" }), pane({ agent: "claude", focused: true })]))).toBe("claude");
    expect(tabAgent(tab("a", 1, [pane({ agent: "", focused: true }), pane({ agent: "codex" })]))).toBe("codex");
    expect(tabAgent(tab("a", 1, [pane({ agent: "" })]))).toBe("");
  });
});

describe("tabPane", () => {
  it("is the focused pane, else the first, none for a tab with no panes", () => {
    const a = pane({ id: "a" });
    const b = pane({ id: "b", focused: true });
    expect(tabPane(tab("t", 1, [a, b]))).toBe(b);
    expect(tabPane(tab("t", 1, [a, pane({ id: "c" })]))).toBe(a);
    expect(tabPane(tab("t", 1, []))).toBeUndefined();
  });
});

describe("tabFaces", () => {
  it("names a tab by its agent or as a terminal, keeps a name of the person's own and tells twins apart by number", () => {
    const faces = tabFaces([
      tab("t1", 1, [pane()]),
      tab("t2", 2, [pane({ agent: "" })]),
      tab("t3", 3, [pane({ agent: "" })], { named: true, label: "kubectl" }),
      tab("t4", 4, [pane({ agent: "codex" })]),
    ]);
    expect([...faces.values()]).toEqual([
      { label: "Claude Code", agent: "claude" },
      { label: "terminal", agent: "" },
      { label: "kubectl", agent: "" },
      { label: "Codex", agent: "codex" },
    ]);
    const twins = tabFaces([tab("t1", 1, [pane()]), tab("t2", 2, [pane({ agent: "" })]), tab("t5", 5, [pane()]), tab("t6", 6, [pane({ agent: "" })])]);
    expect([...twins.values()].map((f) => f.label)).toEqual(["Claude Code 1", "terminal 2", "Claude Code 5", "terminal 6"]);
  });

  it("leaves out the names the person gave while masked, telling the twins apart again", () => {
    const masked = tabFaces([tab("t1", 1, [pane()], { named: true, label: "acme-billing" }), tab("t3", 3, [pane({ agent: "" })], { named: true, label: "kubectl prod" }), tab("t4", 4, [pane()])], true);
    expect([...masked.values()].map((f) => f.label)).toEqual(["Claude Code 1", "terminal", "Claude Code 4"]);
  });
});

describe("paneWords", () => {
  it("names a tab of one pane by the strip's words for it: its agent, a twin's number, the person's own name", () => {
    const claude = tab("t1", 1, [pane()]);
    expect(paneWords([claude], claude, claude.panes[0]!)).toBe("Claude Code");
    const twin = tab("t2", 2, [pane()]);
    expect(paneWords([claude, twin], twin, twin.panes[0]!)).toBe("Claude Code 2");
    const named = tab("t3", 3, [pane()], { named: true, label: "billing" });
    expect(paneWords([named], named, named.panes[0]!)).toBe("billing");
    const shell = tab("t4", 4, [pane({ agent: "" })]);
    expect(paneWords([shell], shell, shell.panes[0]!)).toBe("terminal");
  });

  it("never says a name of the person's own while the screen is shared", () => {
    const named = tab("t3", 3, [pane()], { named: true, label: "billing" });
    expect(paneWords([named], named, named.panes[0]!, true)).toBe("Claude Code");
  });

  it("names a split tab's pane by its agent, or as a terminal for a shell", () => {
    const split = tab("t5", 5, [pane({ agent: "codex" }), pane({ agent: "", focused: true })]);
    const codex = split.panes[0]!;
    const shell = split.panes[1]!;
    expect(paneWords([split], split, codex)).toBe("Codex");
    expect(paneWords([split], split, shell)).toBe("terminal");
  });
});

describe("paneWordParts", () => {
  // a tab named by the person, beside the faces of the workspace's other tabs
  const named = (id: string, number: number, label: string) => tab(id, number, [pane({ id: `p-${id}` })], { named: true, label });
  const parts = (me: Tab, others: Tab[], masked = false) => {
    const parts = paneWordParts([me, ...others], me, me.panes[0]!, masked);
    expect(parts.head + parts.tail).toBe(paneWords([me, ...others], me, me.panes[0]!, masked));
    return parts;
  };
  const TWO = "Draw every screen of the page at two widths";
  const THREE = "Draw every screen of the page at three widths";

  it("leaves the words whole when no other face shares their first word, or they are a whole-word prefix of one", () => {
    expect(parts(named("t1", 1, "Claude Code"), [named("t2", 2, "Codex")])).toEqual({ head: "Claude Code", tail: "" });
    expect(parts(named("t1", 1, "Fix tests"), [named("t2", 2, "Fix tests again")])).toEqual({ head: "Fix tests", tail: "" });
    expect(parts(named("t1", 1, "Deploy"), [named("t2", 2, "Deploy")])).toEqual({ head: "Deploy", tail: "" });
    expect(parts(named("t1", 1, "Claude Code"), [tab("t2", 2, [pane({ id: "p2", agent: "" })])])).toEqual({ head: "Claude Code", tail: "" });
  });

  it("splits at the first whole word that differs from the face that shares the most, keeping the ending whole", () => {
    expect(parts(named("t1", 1, TWO), [named("t2", 2, THREE)])).toEqual({ head: "Draw every screen of the page at ", tail: "two widths" });
    expect(parts(named("t1", 1, THREE), [named("t2", 2, TWO)])).toEqual({ head: "Draw every screen of the page at ", tail: "three widths" });
    expect(parts(named("t1", 1, "Fix tests again"), [named("t2", 2, "Fix tests")])).toEqual({ head: "Fix tests ", tail: "again" });
    expect(parts(named("t1", 1, "a b c d"), [named("t2", 2, "a b x"), named("t3", 3, "a y")])).toEqual({ head: "a b ", tail: "c d" });
    expect(parts(named("t1", 1, "Check A: x"), [named("t2", 2, "Check B: x"), named("t3", 3, "Other")])).toEqual({ head: "Check ", tail: "A: x" });
  });

  it("keeps a twin's number as the tail of the vendor's name", () => {
    const one = tab("t1", 1, [pane({ id: "a" })]);
    const two = tab("t2", 2, [pane({ id: "b" })]);
    const parts = paneWordParts([one, two], two, two.panes[0]!);
    expect(parts).toEqual({ head: "Claude Code ", tail: "2" });
    expect(paneWordParts([one, two], one, one.panes[0]!)).toEqual({ head: "Claude Code ", tail: "1" });
  });

  it("compares only the masked faces while the screen is shared, never a name of the person's own", () => {
    const billing = named("t1", 1, "acme-billing");
    const payroll = named("t2", 4, "payroll");
    expect(paneWordParts([billing, payroll], billing, billing.panes[0]!, true)).toEqual({ head: "Claude Code ", tail: "1" });
    expect(paneWordParts([billing, payroll], payroll, payroll.panes[0]!, true)).toEqual({ head: "Claude Code ", tail: "4" });
  });

  it("names a split tab's pane as the vendor and splits nothing when that name is a prefix of another face", () => {
    const split = tab("t1", 1, [pane({ id: "a", agent: "claude" }), pane({ id: "b", agent: "codex" }), pane({ id: "c", agent: "" })]);
    const twin = tab("t2", 2, [pane({ id: "d" })]);
    expect(paneWordParts([split, twin], split, split.panes[0]!)).toEqual({ head: "Claude Code", tail: "" });
    expect(paneWordParts([split, twin], split, split.panes[2]!)).toEqual({ head: "terminal", tail: "" });
  });
});

describe("pickerRows", () => {
  it("gives a row per pane of every tab, in the strip's order, the pane on screen marked", () => {
    const a = pane({ id: "a", agent: "claude" });
    const b = pane({ id: "b", agent: "codex", title: "api" });
    const s = pane({ id: "s", agent: "", title: "my shell" });
    const tabs = [tab("t1", 1, [a]), tab("t2", 2, [b, s]), tab("t3", 3, [], { named: true, label: "kubectl" })];
    expect(pickerRows(tabs, a)).toEqual([
      { paneId: "a", label: "Claude Code", agent: "claude", status: "idle", on: true },
      { paneId: "b", label: "Codex · api", agent: "codex", status: "idle", on: false },
      { paneId: "s", label: "Codex · my shell", agent: "", status: "idle", on: false },
    ]);
    expect(pickerRows([tab("t4", 4, [pane({ id: "x", title: "api server" })])], a)[0]).toEqual({ paneId: "x", label: "Claude Code", agent: "claude", status: "idle", on: false });
  });

  it("tells twin tabs apart by number and leaves the person's names out while the screen is shared", () => {
    const a = pane({ id: "a" });
    const b = pane({ id: "b" });
    const tabs = [tab("t1", 1, [a]), tab("t2", 2, [b]), tab("t3", 3, [pane({ id: "c", agent: "", title: "my shell" })], { named: true, label: "acme-billing" })];
    expect(pickerRows(tabs, a).map((r) => r.label)).toEqual(["Claude Code 1", "Claude Code 2", "acme-billing"]);
    const masked = pickerRows(tabs, a, true);
    expect(masked.map((r) => r.label)).toEqual(["Claude Code 1", "Claude Code 2", "terminal"]);
    expect(masked[0]?.on).toBe(true);
  });

  it("marks the focused status of a split tab's pane by that pane", () => {
    const a = pane({ id: "a", agent: "codex" });
    const b = pane({ id: "b", agent: "" });
    const tabs = [tab("t1", 1, [a, b], { status: "input" })];
    const rows = pickerRows(tabs, b);
    expect(rows.map((r) => r.status)).toEqual(["idle", "idle"]);
    expect(rows[1]?.on).toBe(true);
  });
});

describe("othersNeedYou", () => {
  it("is true while another pane of the workspace waits for the person, not for the pane on screen or a working one", () => {
    const a = pane({ id: "a", status: "input" });
    const b = pane({ id: "b", status: "run" });
    const c = pane({ id: "c", status: "input" });
    expect(othersNeedYou([tab("t1", 1, [a]), tab("t2", 2, [b])], a)).toBe(false);
    expect(othersNeedYou([tab("t1", 1, [a]), tab("t2", 2, [b, c])], a)).toBe(true);
    expect(othersNeedYou([tab("t1", 1, [a])], a)).toBe(false);
  });
});

describe("STATUS_WORDS", () => {
  it("says every status in words", () => {
    expect(STATUS_WORDS).toEqual({ run: "working", input: "needs you", idle: "ready", done: "done", shell: "shell" });
  });
});

describe("closeTabAsk", () => {
  const tabs = [tab("t1", 1, [pane()], { named: true, label: "acme-billing" }), tab("t2", 2, [pane(), pane({ agent: "" })]), tab("t3", 3, [pane()])];
  it("names the tab as the strip does: the person's own name, else its agent and number", () => {
    expect(closeTabAsk(tabs, tabs[0]!, false, "api")).toBe("Close tab “acme-billing”? Its 1 pane and agent stop.");
    expect(closeTabAsk(tabs, tabs[1]!, false, "api")).toBe("Close tab “Claude Code 2”? Its 2 panes and agents stop.");
  });
  it("never says a name of the person's own while the screen is shared", () => {
    expect(closeTabAsk(tabs, tabs[0]!, true, "Project A")).toBe("Close tab “Claude Code 1”? Its 1 pane and agent stop.");
  });
  it("names the workspace that closes with the last tab", () => {
    expect(closeTabAsk([tabs[0]!], tabs[0]!, true, "Project A")).toBe("Close the last tab? Workspace “Project A” closes with it.");
  });
});
