import { describe, expect, it } from "vitest";
import type { Creation, Machine, Pane, Session, Tab } from "./api";
import { DEFAULT_RADAR } from "./radar";
import { agentWords, branchShown, cardTarget, cardWords, entries, entryItems, folderCounts, foldKey, itemTitle, limited, itemWords, leadOf, primaryOf, progressOf, repositoryOf, representative, shortAge, since, stoppedOnLimit, type WorkspaceItem } from "./workspaces";

const now = 1_000_000_000_000;
const ago = (minutes: number) => now - minutes * 60_000;

let ids = 0;
const pane = (over: Partial<Pane> = {}): Pane => ({ id: `p${++ids}`, title: "", agent: "claude", cwd: "/x", focused: false, status: "idle", cols: 80, rows: 24, ...over }) as Pane;
const tab = (panes: Pane[], over: Partial<Tab> = {}): Tab => ({ id: `t${++ids}`, number: 1, label: "", named: false, status: "idle", panes, ...over }) as unknown as Tab;
const session = (name: string, tabs: Tab[], over: Partial<Session> = {}): Session => ({ id: `w${++ids}`, name, status: "idle", active_tab_id: tabs[0]?.id ?? "", tabs, ...over }) as Session;
const machine = (sessions: Session[], creating: Creation[] = []): Machine => ({ id: "gog", label: "GOG", state: "connected", sessions, creating }) as unknown as Machine;
const creation = (over: Partial<Creation> = {}): Creation => ({ id: `c${++ids}`, root: "/p/user-profiles", branch: "feature-y", step: "checkout", started: "2026-12-16T10:00:00Z", ...over });
const repo = (name: string, linked: boolean) => ({ repo_key: `/p/${name}/.git`, repo_name: name, linked, checkout_path: `/p/${name}` });

const fold = (list: ReturnType<typeof entries>) =>
  list.map((e) =>
    e.kind === "folder"
      ? `${e.folder.name}: ${[...e.folder.items.map((i) => i.session.name), ...e.folder.creating.map((c) => `+${c.branch}`)].join(", ")}`
      : e.kind === "section"
        ? `${e.section.title}: ${e.section.items.map((i) => i.session.name).join(", ")}`
        : e.kind === "creating"
          ? `creating:+${e.creation.branch}`
          : e.item.session.name,
  );

describe("entries", () => {

  it("makes every repository a folder with its workspaces, the main checkout first, the liveliest folder first", () => {
    const main = session("user-profiles", [tab([pane({ radar: { state: "idle", last_active: ago(60) } })])], { folder: "/p/user-profiles", dir: "/p/user-profiles", worktree: repo("user-profiles", false), branch: "main" });
    const tree = session("small-improvements", [tab([pane({ radar: { state: "working", since: ago(3) } })])], { folder: "/p/user-profiles", dir: "/w/small-improvements", worktree: repo("user-profiles", true) });
    const games = session("games-db", [tab([pane({ radar: { state: "done", last_active: ago(5) } })])], { folder: "/p/games-db", dir: "/p/games-db" });
    const quiet = session("notes", [tab([pane({ agent: "" })])], { folder: "/p/notes", dir: "/p/notes" });
    expect(fold(entries(machine([quiet, games, tree, main]), DEFAULT_RADAR))).toEqual(["user-profiles: user-profiles, small-improvements", "games-db: games-db", "notes: notes"]);
  });

  it("gathers two workspaces on one folder, and keeps herdr's order when asked", () => {
    const a = session("api", [tab([pane({ radar: { state: "idle", last_active: ago(30) } })])], { folder: "/p/backend", dir: "/p/backend" });
    const b = session("backend", [tab([pane({ radar: { state: "working" } })])], { folder: "/p/backend", dir: "/p/backend" });
    const c = session("web", [tab([pane({ radar: { state: "working" } })])], { folder: "/p/web", dir: "/p/web" });
    expect(fold(entries(machine([a, c, b]), DEFAULT_RADAR))).toEqual(["backend: backend, api", "web: web"]);
    expect(fold(entries(machine([a, c, b]), { ...DEFAULT_RADAR, order: "herdr" }))).toEqual(["backend: api, backend", "web: web"]);
  });

  it("takes the folder's icon from any of its workspaces", () => {
    const a = session("api", [tab([pane()])], { folder: "/p/backend", dir: "/p/backend" });
    const b = session("backend", [tab([pane()])], { folder: "/p/backend", dir: "/p/backend", icon: { emoji: "🦊" } });
    const [entry] = entries(machine([a, b]), DEFAULT_RADAR);
    expect(entry?.kind === "folder" && entry.folder.icon).toEqual({ emoji: "🦊" });
  });

  it("leaves the floating terminal's own shell out", () => {
    const games = session("games-db", [tab([pane()])], { folder: "/p/games-db", dir: "/p/games-db" });
    const scratch = session("scratch", [tab([pane({ agent: "" })])], { folder: "/home/me", dir: "/home/me", scratch: true });
    expect(fold(entries(machine([scratch, games]), { ...DEFAULT_RADAR, shells: true }))).toEqual(["games-db: games-db"]);
    expect(fold(entries(machine([scratch, games]), { ...DEFAULT_RADAR, order: "recent" }))).toEqual(["games-db"]);
  });

  it("lists every workspace by activity in the flat order", () => {
    const main = session("user-profiles", [tab([pane({ radar: { state: "idle", last_active: ago(60) } })])], { folder: "/p/user-profiles", worktree: repo("user-profiles", false) });
    const tree = session("small-improvements", [tab([pane({ radar: { state: "working" } })])], { folder: "/p/user-profiles", worktree: repo("user-profiles", true) });
    const games = session("games-db", [tab([pane({ radar: { state: "done", last_active: ago(5) } })])]);
    expect(fold(entries(machine([main, tree, games]), { ...DEFAULT_RADAR, order: "recent" }))).toEqual(["small-improvements", "games-db", "user-profiles"]);
  });
  it("gathers the workspaces by priority: the ones that need you, then the finished, the working, the idle", () => {
    const asking = session("api", [tab([pane({ radar: { state: "working", since: ago(2) } }), pane({ radar: { state: "blocked", since: ago(1) } })])]);
    const stuck = session("db", [tab([pane({ radar: { state: "working", since: ago(40), alert: "stuck 25 min" } })])]);
    const done = session("web", [tab([pane({ radar: { state: "done", last_active: ago(3) } })])]);
    const busy = session("cli", [tab([pane({ radar: { state: "working", since: ago(5) } })])]);
    const quiet = session("notes", [tab([pane({ agent: "" })])]);
    const sections = entries(machine([quiet, busy, done, stuck, asking]), { ...DEFAULT_RADAR, order: "priority" });
    expect(fold(sections)).toEqual(["Needs you: db, api", "Done: web", "Working: cli", "Idle: notes"]);
    expect(sections.map((e) => foldKey("gog", e))).toEqual(["gog|section:priority:needs", "gog|section:priority:done", "gog|section:priority:working", "gog|section:priority:idle"]);
  });

  it("gathers the workspaces by ticket prefix, after a folder too, the ones without last", () => {
    const pr = session("PR-12 checkout", [tab([pane()])]);
    const ins = session("api", [tab([pane()])], { branch: "feature/INS-4-cache" });
    const lower = session("web", [tab([pane()], { named: true, label: "plat-9 review" })]);
    const none = session("herdr-mods", [tab([pane()])], { branch: "main" });
    expect(fold(entries(machine([none, lower, ins, pr]), { ...DEFAULT_RADAR, order: "prefix" }))).toEqual(["INS-: api", "PLAT-: web", "PR-: PR-12 checkout", "No prefix: herdr-mods"]);
  });
});

describe("creations in the sidebar", () => {
  it("stands a creation in the folder of its repository, after the cards, and opens a folder for one alone", () => {
    const main = session("user-profiles", [tab([pane()])], { folder: "/p/user-profiles", dir: "/p/user-profiles", worktree: repo("user-profiles", false) });
    const c = creation();
    const list = entries(machine([main], [c]), DEFAULT_RADAR);
    expect(fold(list)).toEqual(["user-profiles: user-profiles, +feature-y"]);
    expect(list[0]?.kind === "folder" && list[0].folder.creating).toEqual([c]);
    const alone = entries(machine([], [creation({ root: "/p/alone", branch: "fix" })]), DEFAULT_RADAR);
    expect(fold(alone)).toEqual(["alone: +fix"]);
    expect(alone[0]?.kind === "folder" && alone[0].folder.path).toBe("/p/alone");
  });

  it("puts the creations first in the flat, priority and prefix orders", () => {
    const main = session("user-profiles", [tab([pane()])], { folder: "/p/user-profiles", dir: "/p/user-profiles" });
    const c = creation({ step: "queued" });
    for (const order of ["recent", "priority", "prefix"] as const) {
      const list = entries(machine([main], [c]), { ...DEFAULT_RADAR, order });
      expect(list[0], order).toEqual({ kind: "creating", creation: c });
      expect(entryItems(list[0]!)).toEqual([]);
      expect(foldKey("gog", list[0]!)).toBeNull();
    }
  });

  it("says the step of the creation on the workspace's own card", () => {
    const s = session("user-profiles", [tab([pane()])], { folder: "/p/user-profiles", dir: "/p/user-profiles", creating: "setup" });
    const [entry] = entries(machine([s]), DEFAULT_RADAR);
    const item = entry?.kind === "folder" ? entry.folder.items[0]! : null;
    expect(item && cardWords(item)).toBe("running the setup script…");
    expect(entry && item && entryItems(entry)).toEqual([item]);
    expect(entry && foldKey("gog", entry)).toBe("gog|folder:/p/user-profiles");
  });
});

describe("primaryOf", () => {
  it("marks the main checkout of a folder that holds worktrees, and none in a folder without", () => {
    const main = session("app", [tab([pane()])], { folder: "/p/app", dir: "/p/app", worktree: repo("app", false) });
    const tree = session("feature-x", [tab([pane()])], { folder: "/p/app", dir: "/w/feature-x", worktree: repo("app", true) });
    const [entry] = entries(machine([tree, main]), DEFAULT_RADAR);
    if (entry?.kind !== "folder") throw new Error("no folder");
    expect(primaryOf(entry.folder)?.session).toBe(main);
    const [alone] = entries(machine([main]), DEFAULT_RADAR);
    if (alone?.kind !== "folder") throw new Error("no folder");
    expect(primaryOf(alone.folder)).toBeNull();
  });
});

describe("cardWords", () => {
  const item = (s: Session): WorkspaceItem => entries(machine([s]), DEFAULT_RADAR).flatMap(entryItems)[0]!;
  it("says what the agent needs or answered, nothing while it only works, the tabs of a workspace of shells", () => {
    expect(cardWords(item(session("a", [tab([pane({ title: "Fix it", radar: { state: "working" } })])])))).toBe("");
    expect(cardWords(item(session("b", [tab([pane({ radar: { state: "blocked" } })])])))).toBe("waiting for your answer");
    expect(cardWords(item(session("c", [tab([pane({ radar: { state: "working", alert: "stuck 25 min" } })])])))).toBe("stuck 25 min");
    expect(cardWords(item(session("d", [tab([pane({ said: "All green.", radar: { state: "done" } })])])))).toBe("All green.");
    expect(cardWords(item(session("e", [tab([pane({ agent: "" })]), tab([pane({ agent: "" })])])))).toBe("2 tabs");
    expect(cardWords(item(session("f", [tab([pane({ agent: "" })])])))).toBe("terminal");
  });

  it("shows the lead agent's current progress while it works, its answer after it finishes, never an outdated one", () => {
    const progress = (paneId: string, text: string, outdated?: boolean) => [{ pane: paneId, agent: "claude", text, at: "2026-12-16T10:00:00Z", outdated }];
    const working = pane({ radar: { state: "working" } });
    expect(cardWords(item(session("g", [tab([working])], { progress: progress(working.id, "Running the tests") })))).toBe("Running the tests");

    const stale = pane({ radar: { state: "working" } });
    expect(cardWords(item(session("h", [tab([stale])], { progress: progress(stale.id, "Old news", true) })))).toBe("");
    expect(progressOf(session("h2", [tab([stale])], { progress: progress(stale.id, "Old news", true) }), stale.id)).toBeUndefined();

    const finished = pane({ said: "All green.", radar: { state: "done" } });
    expect(cardWords(item(session("i", [tab([finished])], { progress: progress(finished.id, "Running the tests") })))).toBe("All green.");

    const finishedQuiet = pane({ radar: { state: "done" } });
    expect(cardWords(item(session("j", [tab([finishedQuiet])], { progress: progress(finishedQuiet.id, "Running the tests") })))).toBe("Running the tests");

    const blocked = pane({ radar: { state: "blocked" } });
    expect(cardWords(item(session("k", [tab([blocked])], { progress: progress(blocked.id, "Running the tests") })))).toBe("waiting for your answer");

    const alerting = pane({ radar: { state: "working", alert: "stuck 25 min" } });
    expect(cardWords(item(session("l", [tab([alerting])], { progress: progress(alerting.id, "Running the tests") })))).toBe("stuck 25 min");

    // another pane's progress is not the lead's words
    const leadPane = pane({ radar: { state: "working", since: ago(1) } });
    const otherPane = pane({ radar: { state: "idle", last_active: ago(60) } });
    expect(cardWords(item(session("m", [tab([leadPane, otherPane])], { progress: progress(otherPane.id, "Other pane") })))).toBe("");
  });
});

describe("repositoryOf", () => {
  const folderOfAll = (sessions: Session[]) => {
    const [entry] = entries(machine(sessions), DEFAULT_RADAR);
    if (entry?.kind !== "folder") throw new Error("no folder");
    return entry.folder;
  };

  it("branches a folder's worktree off its main checkout, even when a worktree is livelier", () => {
    const main = session("user-profiles", [tab([pane()])], { folder: "/p/user-profiles", dir: "/p/user-profiles", worktree: repo("user-profiles", false) });
    const tree = session("small", [tab([pane({ radar: { state: "working" } })])], { folder: "/p/user-profiles", dir: "/w/small", worktree: repo("user-profiles", true) });
    expect(repositoryOf(folderOfAll([tree, main]))?.name).toBe("user-profiles");
  });

  it("takes a linked worktree when the main checkout has no workspace, and a branch alone counts as git", () => {
    const tree = session("small", [tab([pane()])], { folder: "/p/user-profiles", dir: "/w/small", worktree: repo("user-profiles", true) });
    expect(repositoryOf(folderOfAll([tree]))?.name).toBe("small");
    const branched = session("api", [tab([pane()])], { folder: "/p/api", dir: "/p/api", branch: "main" });
    expect(repositoryOf(folderOfAll([branched]))?.name).toBe("api");
  });

  it("has none outside git", () => {
    expect(repositoryOf(folderOfAll([session("notes", [tab([pane()])], { folder: "/p/notes", dir: "/p/notes" })]))).toBeNull();
  });
});

describe("folderCounts", () => {
  it("counts a folder's agents by state and its fresh files", () => {
    const a = session("a", [tab([pane({ radar: { state: "working" } }), pane({ agent: "" })])], { folder: "/p/x", review: { changed: 3, fresh: 2 } });
    const b = session("b", [tab([pane({ radar: { state: "done" } })]), tab([pane({ radar: { state: "blocked" } })])], { folder: "/p/x", review: { changed: 1, fresh: 1 } });
    const [entry] = entries(machine([a, b]), { ...DEFAULT_RADAR, shells: true });
    expect(entry?.kind === "folder" && folderCounts(entry.folder)).toEqual({ working: 1, blocked: 1, done: 1, agents: 3, fresh: 3 });
  });
  it("counts a checkout's fresh files once, however many workspaces stand on it", () => {
    const a = session("api", [tab([pane()])], { folder: "/p/backend", dir: "/p/backend", review: { changed: 4, fresh: 2 } });
    const b = session("backend", [tab([pane()])], { folder: "/p/backend", dir: "/p/backend", review: { changed: 4, fresh: 2 } });
    const tree = session("fix", [tab([pane()])], { folder: "/p/backend", dir: "/w/fix", worktree: repo("backend", true), review: { changed: 1, fresh: 1 } });
    const [entry] = entries(machine([a, b, tree]), DEFAULT_RADAR);
    expect(entry?.kind === "folder" && folderCounts(entry.folder).fresh).toBe(3);
  });
});

describe("leadOf", () => {
  it("picks a question before a note, work, a finish and the rest; a shell never leads an agent", () => {
    const shell = pane({ agent: "" });
    const idle = pane({ radar: { state: "idle", last_active: ago(1) } });
    const working = pane({ radar: { state: "working" } });
    const asking = pane({ radar: { state: "blocked" } });
    const noted = pane({ radar: { state: "working", alert: "stuck for 20 min" } });
    const rows = (...panes: Pane[]) => panes.map((p, index) => ({ session: session("s", []), tab: tab([]), pane: p, last: 0, head: true, index }));
    expect(leadOf(rows(shell, idle, working))?.pane).toBe(working);
    expect(leadOf(rows(working, noted))?.pane).toBe(noted);
    expect(leadOf(rows(noted, asking))?.pane).toBe(asking);
    expect(leadOf(rows(shell, idle))?.pane).toBe(idle);
    expect(leadOf(rows(shell))?.pane).toBe(shell);
    expect(leadOf([])).toBeNull();
  });
});

describe("the line's words", () => {
  const item = (s: Session, prefs = { ...DEFAULT_RADAR, shells: true }): WorkspaceItem => entries(machine([s]), prefs).flatMap(entryItems)[0]!;

  it("names a workspace called as its folder by its branch inside the folder", () => {
    const main = item(session("user-profiles", [tab([pane()])], { branch: "msn-2448" }));
    expect(itemTitle(main)).toBe("user-profiles");
    expect(itemTitle(main, "user-profiles")).toBe("msn-2448");
    expect(itemTitle(main, "elsewhere")).toBe("user-profiles");
    expect(itemTitle(item(session("notes", [tab([pane()])])), "notes")).toBe("notes");
  });

  it("shows the branch unless the title already says it", () => {
    const tree = item(session("small-improvements", [tab([pane()])], { branch: "small-improvements" }));
    expect(branchShown(tree, "small-improvements")).toBe("");
    const main = item(session("api", [tab([pane()])], { branch: "feature/x" }));
    expect(branchShown(main, "api")).toBe("feature/x");
  });

  it("says an agent stopped on its plan limit until it works again", () => {
    const stopped = item(session("a", [tab([pane({ said: "You've reached your limit", radar: { state: "idle" }, limit: { hit_at: "2026-11-02T03:00:00Z" } })])]));
    expect(itemWords(stopped, DEFAULT_RADAR)).toBe("stopped on its plan limit");
    expect(limited(stopped.lead)).toBe(true);
    const booked = item(session("b", [tab([pane({ radar: { state: "idle" }, limit: { hit_at: "2026-11-02T03:00:00Z", continue_at: "2026-11-02T08:00:00Z" } })])]));
    expect(itemWords(booked, DEFAULT_RADAR)).toBe("stopped on its plan limit · continues after the reset");
    const going = item(session("c", [tab([pane({ title: "Fix it", radar: { state: "working" }, limit: { hit_at: "2026-11-02T03:00:00Z" } })])]));
    expect(itemWords(going, DEFAULT_RADAR)).toBe("Fix it");
    expect(limited(null)).toBe(false);
    expect(stoppedOnLimit(pane({ radar: { state: "idle" }, limit: { hit_at: "2026-11-02T03:00:00Z" } }))).toBe(true);
    expect(stoppedOnLimit(pane({ radar: { state: "done" }, limit: { hit_at: "2026-11-02T03:00:00Z" } }))).toBe(true);
    expect(stoppedOnLimit(pane({ radar: { state: "working" }, limit: { hit_at: "2026-11-02T03:00:00Z" } }))).toBe(false);
    expect(stoppedOnLimit(pane({ radar: { state: "idle" } }))).toBe(false);
  });

  it("says what the lead agent does, how many run, or the shells' tabs", () => {
    const asking = item(session("a", [tab([pane({ radar: { state: "blocked" } })])]));
    expect(itemWords(asking, DEFAULT_RADAR)).toBe("waiting for your answer");
    const finished = item(session("b", [tab([pane({ title: "Fix the queue", said: "Done: the queue drains", radar: { state: "done" } })])]));
    expect(itemWords(finished, DEFAULT_RADAR)).toBe("Done: the queue drains");
    const working = item(session("c", [tab([pane({ title: "Fix the queue", said: "old words", radar: { state: "working" } })])]));
    expect(itemWords(working, DEFAULT_RADAR)).toBe("Fix the queue");
    const two = item(session("d", [tab([pane()]), tab([pane({ agent: "codex" })]), tab([pane({ agent: "" })])]));
    expect(itemWords(two, DEFAULT_RADAR)).toBe("2 agents · 1 shell");
    expect(itemWords(item(session("e", [tab([pane({ agent: "" })]), tab([pane({ agent: "" })])]), DEFAULT_RADAR), DEFAULT_RADAR)).toBe("2 tabs");
    const noted = item(session("f", [tab([pane({ radar: { state: "working", alert: "the same call six times" } })])]));
    expect(agentWords(noted.lead!, DEFAULT_RADAR)).toBe("the same call six times");
  });
});

describe("the line's age", () => {
  it("counts work and questions from their start, the rest from the last turn", () => {
    const row = (radar: Pane["radar"]) => ({ session: session("s", []), tab: tab([]), pane: pane({ radar }), last: 0, head: true, index: 0 });
    expect(since(row({ state: "working", since: ago(3), last_active: ago(1) }))).toBe(ago(3));
    expect(since(row({ state: "done", since: ago(3), last_active: ago(1) }))).toBe(ago(1));
    expect(since(row(undefined))).toBeUndefined();
    expect(since(null)).toBeUndefined();
  });

  it("reads at a glance", () => {
    expect(shortAge(undefined, now)).toBe("");
    expect(shortAge(ago(0.5), now)).toBe("<1m");
    expect(shortAge(ago(12), now)).toBe("12m");
    expect(shortAge(ago(60 * 5 + 10), now)).toBe("5h");
    expect(shortAge(ago(60 * 24 * 3), now)).toBe("3d");
    expect(shortAge(now + 60_000, now)).toBe("<1m");
  });
});

describe("representative", () => {
  it("is the active tab's focused pane, else its first", () => {
    const a = pane({ agent: "" });
    const b = pane({ agent: "", focused: true });
    const first = tab([pane()]);
    const active = tab([a, b]);
    expect(representative(session("s", [first, active], { active_tab_id: active.id }))).toBe(b);
    expect(representative(session("s", [tab([a])]))).toBe(a);
    expect(representative(session("s", []))).toBeNull();
  });
});

describe("cardTarget", () => {
  it("is the lead agent's pane, else the workspace's representative pane, none without tabs", () => {
    const [item] = entries(machine([session("s", [tab([pane({ id: "p1" }), pane({ id: "p2", agent: "" })])])]), DEFAULT_RADAR).flatMap(entryItems);
    expect(cardTarget(item!)).toBe("p1");
    const shells = machine([session("s", [tab([pane({ id: "p3", agent: "" }), pane({ id: "p4", agent: "", focused: true })])])]);
    const [shellItem] = entries(shells, DEFAULT_RADAR).flatMap(entryItems);
    expect(cardTarget(shellItem!)).toBe("p4");
    const empty = machine([session("s", [])]);
    const [emptyItem] = entries(empty, DEFAULT_RADAR).flatMap(entryItems);
    expect(cardTarget(emptyItem!)).toBe("");
  });
});
