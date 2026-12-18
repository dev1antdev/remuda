import { describe, expect, it } from "vitest";
import type { BaseView, Outgoing, ReviewFile } from "./api";
import { rowsOf } from "./groups";
import { commitKey, selectedKey, shownOf, type At } from "./selection";

const file = (path: string, more: Partial<ReviewFile> = {}): ReviewFile => ({ path, added: 1, removed: 0, fresh: true, ...more });
const files = [
  file("src/app.go", { index: "M", work: "M", staged: { added: 1, removed: 0 }, unstaged: { added: 1, removed: 0 } }),
  file("docs/notes.md", { index: "M", staged: { added: 2, removed: 0 } }),
  file("new.ts", { untracked: true }),
];
const base: BaseView = { base: "origin/main", detected: "origin/main", merge_base: "abc1234def", ahead: 2, refs: [], files: [file("src/app.go", { fresh: false })] };
const outgoing: Outgoing = {
  against: "origin/main",
  upstream: true,
  total: 1,
  commits: [{ sha: "0123456789abcdef", short: "0123456", author: "e2e", when: 1, subject: "the work" }],
};
const at: At = { groups: rowsOf(files), base, outgoing };

describe("what a key names", () => {
  it("resolves a row of an uncommitted group, either side of a partly staged file", () => {
    expect(shownOf("unstaged:src/app.go", at)).toMatchObject({ kind: "work", key: "unstaged:src/app.go", row: { from: { side: "unstaged" } } });
    expect(shownOf("staged:src/app.go", at)).toMatchObject({ kind: "work", key: "staged:src/app.go", row: { from: { side: "staged" } } });
    expect(shownOf("untracked:new.ts", at)).toMatchObject({ kind: "work", key: "untracked:new.ts" });
  });
  it("resolves a base file against the merge base", () => {
    expect(shownOf("base:src/app.go", at)).toMatchObject({ kind: "base", file: { path: "src/app.go", fresh: false }, from: { base: "abc1234def" } });
    expect(shownOf("base:gone.go", at)).toBeNull();
    expect(shownOf("base:src/app.go", { ...at, base: null })).toBeNull();
  });
  it("resolves a file of an outgoing commit, a path with a colon in it too", () => {
    expect(shownOf(commitKey("0123456789abcdef", "a:b/c.go"), at)).toMatchObject({ kind: "commit", path: "a:b/c.go", sha: "0123456789abcdef", from: { commit: "0123456789abcdef" } });
    expect(shownOf(commitKey("ffff", "x.go"), at)).toBeNull();
    expect(shownOf("commit-nosha", at)).toBeNull();
  });
  it("names nothing for an unknown or missing key", () => {
    expect(shownOf(null, at)).toBeNull();
    expect(shownOf("staged:gone.go", at)).toBeNull();
  });
});

describe("which key is selected", () => {
  const candidates = ["staged:docs/notes.md", "staged:src/app.go", "unstaged:src/app.go", "untracked:new.ts"];
  it("keeps the chosen one while the list holds it in the scope", () => {
    expect(selectedKey("untracked:new.ts", "uncommitted", at, candidates)).toBe("untracked:new.ts");
    expect(selectedKey("staged:gone.go", "uncommitted", at, candidates)).toBe("staged:docs/notes.md");
  });
  it("stands on the first row when nothing is chosen, or the list is empty", () => {
    expect(selectedKey(null, "uncommitted", at, candidates)).toBe("staged:docs/notes.md");
    expect(selectedKey(null, "uncommitted", at, [])).toBeNull();
  });
  it("keeps a chosen file that a folded folder keeps out of the walk", () => {
    expect(selectedKey("untracked:new.ts", "uncommitted", at, ["staged:docs/notes.md"])).toBe("untracked:new.ts");
  });
  it("does not carry a key of one scope into the other", () => {
    expect(selectedKey("untracked:new.ts", "base", at, ["base:src/app.go"])).toBe("base:src/app.go");
    expect(selectedKey("base:src/app.go", "uncommitted", at, candidates)).toBe("staged:docs/notes.md");
  });
  it("falls back when a commit is no longer outgoing", () => {
    expect(selectedKey(commitKey("0123456789abcdef", "a.go"), "uncommitted", { ...at, outgoing: undefined }, candidates)).toBe("staged:docs/notes.md");
  });
});
