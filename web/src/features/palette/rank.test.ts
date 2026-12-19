import { afterEach, describe, expect, it } from "vitest";
import type { Machine } from "@/features/roster/api";
import { setLang } from "@/lib/i18n";
import { DEFAULT_RADAR } from "@/features/roster/radar";
import { arrange, MAX_RECENT, paneEntries, paneTitle, rank, recordable, remember, selectedAt, SHOWN_RECENT, tabName, type Entry } from "./rank";

afterEach(() => setLang("en"));

const entry = (title: string, keywords: string[] = []): Entry => ({ id: title, kind: "command", title, keywords, run: () => {} });
const titles = (entries: Entry[]) => entries.map((e) => e.title);

describe("rank", () => {
  const all = [entry("Go to the Wall", ["mode", "wall"]), entry("Show the terminal", ["lens"]), entry("New workspace on local…", ["start", "agent"]), entry("Wallpaper", ["mode"])];

  it("keeps every entry in its order when nothing is typed", () => {
    expect(rank(all, "  ")).toBe(all);
  });
  it("puts the start of a title before the start of a word in it, and that before its initials", () => {
    expect(titles(rank(all, "wall"))).toEqual(["Wallpaper", "Go to the Wall"]);
    expect(titles(rank(all, "gw"))).toEqual(["Go to the Wall"]);
    expect(titles(rank(all, "gtw"))).toEqual(["Go to the Wall"]);
  });
  it("hits a keyword, but a title hit comes first", () => {
    expect(titles(rank(all, "mode"))).toEqual(["Go to the Wall", "Wallpaper"]);
    expect(titles(rank([entry("Alerts", ["agent"]), entry("New agent", [])], "agent"))).toEqual(["New agent", "Alerts"]);
  });
  it("needs every word to hit, in any order", () => {
    expect(titles(rank(all, "wall go"))).toEqual(["Go to the Wall"]);
    expect(titles(rank(all, "wall nowhere"))).toEqual([]);
  });
  it("takes a regex character as typed", () => {
    expect(titles(rank([entry("a (b)")], "(b"))).toEqual(["a (b)"]);
  });
});

describe("arrange", () => {
  const cmd = (id: string, more: Partial<Entry> = {}): Entry => ({ id, kind: "command", title: id, keywords: [], run: () => {}, ...more });
  const paneE = (paneId: string, current = false): Entry => ({
    id: `pane:local|${paneId}`,
    kind: "pane",
    title: paneId,
    keywords: [],
    pane: { machineId: "local", paneId, agent: "claude", display: "idle", mark: "◦", current, folder: { name: "w" } },
    run: () => {},
  });
  const panes = [paneE("p1"), paneE("p2", true)];
  const all = [...panes, cmd("global"), cmd("keys"), cmd("rename-tab", { here: true }), cmd("close", { danger: true, here: true }), cmd("other"), cmd("search", { always: true })];
  const ids = (entries: Entry[]) => entries.map((e) => e.id);

  it("lays the empty query out as pinned, recent, agents, context, commands, then the always rows, each entry once", () => {
    const out = arrange(all, "", ["local|p2", "local|p2", "gone"], ["keys", "rename-tab", "global", "close", "search", "missing", "keys", "pane:local|p2"]);
    expect(out.map((s) => s.kind)).toEqual(["pinned", "recent", "agents", "here", "commands", "always"]);
    expect(out.map((s) => ids(s.entries))).toEqual([["pane:local|p2"], ["keys", "rename-tab", "global"], ["pane:local|p1"], ["close"], ["other"], ["search"]]);
  });
  it("keeps the pane on screen out of the recent list and puts it back among the agents", () => {
    const out = arrange(panes, "", [], ["pane:local|p2"]);
    expect(out.map((s) => s.kind)).toEqual(["agents"]);
    expect(ids(out[0]!.entries)).toEqual(["pane:local|p1", "pane:local|p2"]);
  });
  it("shows at most SHOWN_RECENT recent entries, the rest of the commands after them", () => {
    const many = Array.from({ length: SHOWN_RECENT + 3 }, (_, i) => cmd(`c${i}`));
    const out = arrange(many, "", [], many.map((e) => e.id).reverse());
    expect(out.map((s) => s.kind)).toEqual(["recent", "commands"]);
    expect(ids(out[0]!.entries)).toEqual(["c7", "c6", "c5", "c4", "c3"].slice(0, SHOWN_RECENT));
    expect(ids(out[1]!.entries)).toEqual(["c0", "c1", "c2"]);
  });
  it("keeps typed search as ranked agents then ranked commands then the always rows, pins and recency ignored", () => {
    const out = arrange(all, "p", ["local|p2"], ["keys"]);
    expect(out.map((s) => s.kind)).toEqual(["agents", "always"]);
    expect(ids(out[0]!.entries)).toEqual(["pane:local|p1", "pane:local|p2"]);
    const name = arrange(all, "rename", ["local|p2"], ["keys"]);
    expect(name.map((s) => s.kind)).toEqual(["commands", "always"]);
    expect(ids(name[0]!.entries)).toEqual(["rename-tab"]);
    const key = arrange(all, "key", [], []);
    expect(key.map((s) => s.kind)).toEqual(["commands", "always"]);
    expect(key.map((s) => ids(s.entries))).toEqual([["keys"], ["search"]]);
  });
  it("treats a blank query as nothing typed", () => {
    expect(arrange(all, "  \t ", ["local|p2"], ["keys"])).toEqual(arrange(all, "", ["local|p2"], ["keys"]));
  });
});

describe("remember", () => {
  it("puts the id first, once, keeping at most MAX_RECENT", () => {
    expect(remember([], "keys")).toEqual(["keys"]);
    expect(remember(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    let recent: string[] = [];
    for (let i = 0; i < MAX_RECENT + 4; i++) recent = remember(recent, `c${i}`);
    expect(recent).toHaveLength(MAX_RECENT);
    expect(recent[0]).toBe(`c${MAX_RECENT + 3}`);
    expect(recent[MAX_RECENT - 1]).toBe("c4");
  });
});

describe("recordable", () => {
  it("keeps danger commands and the search row out of the recent list", () => {
    expect(recordable(entry("a"))).toBe(true);
    expect(recordable({ ...entry("a"), danger: true })).toBe(false);
    expect(recordable({ ...entry("a"), always: true })).toBe(false);
  });
});

describe("selectedAt", () => {
  const list = [entry("a"), entry("b"), entry("c")];
  it("follows the entry by id across a reorder, else the first row", () => {
    expect(selectedAt(list, "c")).toBe(2);
    expect(selectedAt([list[1]!, list[0]!, list[2]!], "a")).toBe(1);
    expect(selectedAt(list, null)).toBe(0);
    expect(selectedAt(list, "gone")).toBe(0);
    expect(selectedAt([], "a")).toBe(0);
  });
});

describe("paneEntries", () => {
  const now = 1_000_000_000;
  const pane = (id: string, agent: string, radar?: { state: "working" | "idle" | "blocked"; last_active?: number; alert?: string }, cwd = `/home/me/${id}`) => ({ id, title: "", agent, cwd, focused: false, status: "idle" as const, cols: 80, rows: 24, radar });
  const tab = (id: string, panes: ReturnType<typeof pane>[], label = "") => ({ id, label, number: 1, named: !!label, status: "idle" as const, panes });
  const machines = [
    {
      id: "local",
      label: "mac",
      state: "connected",
      sessions: [
        { id: "w1", name: "remuda", status: "idle", active_tab_id: "t1", tabs: [tab("t1", [pane("p1", "claude", { state: "idle", last_active: now - 60_000 }), pane("p2", "", undefined, "/home/me/site")]), tab("t2", [pane("p3", "codex", { state: "working" })], "deploy")] },
      ],
    },
    { id: "gog", label: "gog", state: "connected", sessions: [{ id: "w2", name: "site", status: "idle", active_tab_id: "t3", tabs: [tab("t3", [pane("p4", "claude", { state: "blocked", alert: "stuck" })])] }] },
  ] as unknown as Machine[];

  it("lists each machine's liveliest first, shells last, with where and what", () => {
    const entries = paneEntries(machines, DEFAULT_RADAR, now, 0, null, () => {});
    expect(entries.map((e) => [e.title, e.hint, e.detail])).toEqual([
      ["Codex", "remuda", "working"],
      ["Claude Code", "remuda", "idle, just stopped · last turn 1 min ago"],
      ["site", "remuda", "shell"],
      ["Claude Code", "site · gog", "stuck"],
    ]);
    expect(entries.map((e) => e.pane!.mark)).toEqual(["⣷", "◦", "$", "!"]);
  });
  it("leaves the floating terminal's own shell out", () => {
    const withScratch = [
      ...machines,
      { id: "roofr", label: "roofr", state: "connected", sessions: [{ id: "w9", name: "scratch", status: "idle", active_tab_id: "t9", scratch: true, tabs: [tab("t9", [pane("p9", "")])] }] },
    ] as unknown as Machine[];
    expect(paneEntries(withScratch, DEFAULT_RADAR, now, 0, null, () => {}).map((e) => e.id)).not.toContain("pane:roofr|p9");
  });
  it("marks the current pane and runs the open with its ids", () => {
    const opened: string[] = [];
    const entries = paneEntries(machines, DEFAULT_RADAR, now, 0, { machineId: "gog", paneId: "p4" }, (m, p) => opened.push(`${m}/${p}`));
    expect(entries.map((e) => e.pane!.current)).toEqual([false, false, false, true]);
    entries[0]!.run();
    expect(opened).toEqual(["local/p3"]);
  });
  it("is found by its workspace, machine, agent, folder or tab name; an agent before a shell named like its folder", () => {
    const entries = paneEntries(machines, DEFAULT_RADAR, now, 0, null, () => {});
    expect(rank(entries, "gog").map((e) => e.id)).toEqual(["pane:gog|p4"]);
    expect(rank(entries, "deploy").map((e) => e.id)).toEqual(["pane:local|p3"]);
    expect(rank(entries, "site").map((e) => e.id)).toEqual(["pane:gog|p4", "pane:local|p2"]);
  });
  it("names a pane and a tab in a command's words, never by the person's own names while its folder is hidden", () => {
    const deploy = machines[0]!.sessions[0]!.tabs[1]!;
    const codex = deploy.panes[0]!;
    const titled = { ...codex, title: "Migrating acme-billing to v2" };
    expect(paneTitle(titled, deploy, "remuda", { ...DEFAULT_RADAR, rowLabel: "both" }, false)).toBe("deploy · Migrating acme-billing to v2");
    expect(paneTitle(titled, deploy, "remuda", { ...DEFAULT_RADAR, rowLabel: "both" }, true)).toBe("Codex");
    expect(paneTitle({ ...codex, agent: "" }, deploy, "remuda", DEFAULT_RADAR, true)).toBe("shell");
    expect(tabName(deploy, false)).toBe("“deploy”");
    expect(tabName(deploy, true)).toBe("1");
    expect(tabName(machines[0]!.sessions[0]!.tabs[0]!, false)).toBe("1");
  });
  it("calls a shell a shell in the page's language, and finds it by the English word too", () => {
    setLang("ru");
    const entries = paneEntries(machines, DEFAULT_RADAR, now, 0, null, () => {});
    expect(entries.find((e) => e.id === "pane:local|p2")!.detail).toBe("терминал");
    expect(paneTitle(pane("p2", ""), machines[0]!.sessions[0]!.tabs[0]!, "remuda", DEFAULT_RADAR, true)).toBe("терминал");
    expect(rank(entries, "shell").map((e) => e.id)).toEqual(["pane:local|p2"]);
  });
  it("names a masked pane by its agent and the neutral names alone, and finds it by them only", () => {
    const entries = paneEntries(machines, DEFAULT_RADAR, now, 0, null, () => {}, (machine) => (machine.id === "gog" ? { folder: "Project A", machine: "Machine 2" } : null));
    const gog = entries.find((e) => e.id === "pane:gog|p4")!;
    expect([gog.title, gog.hint, gog.pane!.folder]).toEqual(["Claude Code", "Project A · Machine 2", { name: "Project A" }]);
    expect(rank(entries, "gog").map((e) => e.id)).toEqual([]);
    expect(rank(entries, "project").map((e) => e.id)).toEqual(["pane:gog|p4"]);
  });
});
