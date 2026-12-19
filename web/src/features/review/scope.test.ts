import { describe, expect, it } from "vitest";
import type { Machine, Pane } from "@/features/roster/api";
import { baseChoices, baseWords, busyAgent, emptyWords, isSubfolder, lastLookWords, outgoingTitle, pullWords, summaryMark, whyNotWrite, writeRefusal } from "./scope";

const pane = (agent: string, state: "working" | "blocked" | "idle"): Pane => ({ id: "w1:p1", title: "", agent, cwd: "", focused: false, status: "idle", cols: 80, rows: 24, radar: { state } });
const machine = (dir: string, panes: Pane[]): Machine => ({ id: "local", label: "Mac", state: "connected", sessions: [{ id: "w1", name: "app", status: "idle", active_tab_id: "t1", dir, tabs: [{ id: "t1", label: "", number: 1, named: false, status: "idle", panes }] }] });
const label = (kind: string) => (kind === "codex" ? "Codex" : kind);

describe("the scope", () => {
  it("names the remote a commit is not on yet, and what a pull would bring", () => {
    expect(outgoingTitle({ against: "origin/feature", commits: [], total: 2 })).toBe("Committed — not on origin/feature");
    expect(pullWords({ against: "origin/feature", upstream: true, commits: [], total: 2, behind: 3 })).toBe("3 to pull");
    expect(pullWords({ against: "origin/main", commits: [], total: 2, behind: 3 })).toBe(""); // no upstream: nothing to pull from
    expect(pullWords(undefined)).toBe("");
  });

  it("says against what the branch's work is read", () => {
    expect(baseWords(null)).toBe("Finding the branch it was cut from…");
    expect(baseWords({ base: "", detected: "", ahead: 0, refs: [], files: [] })).toBe("No branch to compare with");
    expect(baseWords({ base: "origin/main", detected: "origin/main", merge_base: "0123456789abcdef", ahead: 1, refs: [], files: [] })).toBe("vs origin/main · 1 commit ahead · since 0123456");
    expect(baseChoices({ base: "main", detected: "feature", ahead: 2, refs: ["main", "feature"], files: [] }).map((choice) => choice.value)).toEqual(["", "main", "feature"]);
  });

  it("says how the last look stands and what the detail says with nothing selected", () => {
    const at = new Date("2026-11-29T10:00:00Z");
    const review = (baseline?: import("./api").Review["baseline"]) => ({ baseline }) as import("./api").Review;
    expect(lastLookWords(null, null)).toBe("not reviewed yet");
    expect(lastLookWords(review(), null)).toBe("not reviewed yet");
    expect(lastLookWords(review({ head: "h", at: at.toISOString(), verdict: "approved" }), at)).toMatch(/^approved /);
    expect(lastLookWords(review({ head: "h", at: at.toISOString(), verdict: "changes", ready: "now" }), at)).toMatch(/^rejected .* · ready again$/);
    expect(lastLookWords(review({ head: "h", at: at.toISOString() }), at)).toMatch(/^since you looked /);
    expect(emptyWords("uncommitted", 0, 2, false, 0)).toBe("Everything here is committed.");
    expect(emptyWords("uncommitted", 4, 0, true, 0)).toBe("Nothing has changed here since you looked.");
    expect(emptyWords("uncommitted", 4, 0, false, 0)).toBe("Nothing is uncommitted here.");
    expect(emptyWords("base", 0, 0, false, 5)).toBe("Pick a file to see its changes.");
    expect(emptyWords("base", 0, 0, false, 0)).toBe("");
  });

  it("tells a folder inside the repository from its top, a real path and all", () => {
    expect([isSubfolder("/repo/app", "/repo/app"), isSubfolder("/private/var/t/app", "/var/t/app"), isSubfolder("/repo/app", "/repo/app/web"), isSubfolder(undefined, "/x")]).toEqual([false, false, true, false]);
  });

  it("finds the agent at work or asking in the checkout", () => {
    expect(busyAgent(machine("/repo/app", [pane("codex", "working")]), "/repo/app", "/repo/app", label)).toBe("Codex");
    expect(busyAgent(machine("/repo/app/sub", [pane("claude", "blocked")]), "/repo/app", "/repo/app", label)).toBe("claude");
    expect(busyAgent(machine("/repo/app", [pane("codex", "idle")]), "/repo/app", "/repo/app", label)).toBe("");
    expect(busyAgent(machine("/elsewhere", [pane("codex", "working")]), "/repo/app", "/repo/app", label)).toBe("");
    expect(busyAgent(machine("/var/t/app", [pane("codex", "working")]), "/private/var/t/app", "/var/t/app", label)).toBe("Codex"); // the folder as the lens names it, beside git's own spelling
  });
});

describe("the write hold", () => {
  const file = (more: Partial<import("./api").ReviewFile> = {}) => ({ path: "a.txt", added: 1, removed: 0, fresh: true, ...more });
  const review = (more: Partial<import("./api").Review> = {}): import("./api").Review => ({ head: "a".repeat(40), commits: [], files: [file()], fresh: 0, ...more });

  it("puts the agent at work first, then the list being read again", () => {
    expect(whyNotWrite("", false)).toBe("");
    expect(whyNotWrite("Codex", false)).toBe("Codex is working here: wait until it rests.");
    expect(whyNotWrite("", true)).toBe("Reading the folder again: a moment.");
    expect(whyNotWrite("Codex", true)).toBe("Codex is working here: wait until it rests.");
  });

  it("marks what a write acts on, not when the look happened", () => {
    const a = review({ baseline: { head: "a".repeat(40), at: "2026-11-29T10:00:00Z" } });
    const b = review({ baseline: { head: "a".repeat(40), at: "2026-11-29T11:00:00Z" } });
    expect(summaryMark(a)).toBe(summaryMark(b));
    expect(summaryMark(a)).not.toBe(summaryMark(review({ head: "b".repeat(40) })));
    expect(summaryMark(a)).not.toBe(summaryMark(review({ files: [file({ staged: { added: 2, removed: 0 } })] })));
    expect(summaryMark(a)).not.toBe(summaryMark(review({ blobs: { "a.txt": "1".repeat(40) } })));
    expect(summaryMark(a)).not.toBe(summaryMark(review({ files: [file(), file({ path: "b.txt" })] })));
    expect(summaryMark(null)).toBe("");
  });

  it("refuses a write whose list moved on or is read again, and lets one go otherwise", () => {
    const guard = (hold: string, mark: string) => ({ hold: () => hold, mark: () => mark });
    expect(writeRefusal(guard("", "A"), "A")).toBe("");
    expect(writeRefusal(guard("Reading the folder again: a moment.", "A"), "A")).toBe("Reading the folder again: a moment.");
    expect(writeRefusal(guard("", "B"), "A")).toBe("The list changed since you pressed it: look at it and press again.");
  });
});
