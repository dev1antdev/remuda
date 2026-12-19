import { describe, expect, it } from "vitest";
import { planOf, type Pick, type Where } from "./plan";
import { type Source } from "./sources";
import { worktreeSummary, type WorktreeSummaryInput } from "./summary";

const src: Source = {
  root: "/Users/me/code/app",
  name: "app",
  origin: "https://github.com/acme/app.git",
  github: "acme/app",
  base: "origin/main",
  local: [{ name: "main", at: 3 }, { name: "local-one", at: 1 }],
  remote: [{ name: "main", at: 3 }, { name: "only-on-origin", at: 1 }],
  checkouts: [{ path: "/Users/me/code/app", branch: "main", main: true }, { path: "/Users/me/.herdr/worktrees/app/fix", branch: "fix" }],
};
const where: Where = { home: "/Users/me", root: "/Users/me/.herdr/worktrees", location: "" };

function summary(branch: string, pick: Pick, over: Partial<WorktreeSummaryInput> = {}) {
  const plan = planOf(src, branch, "", pick, where);
  return worktreeSummary({
    project: "app",
    machine: "Mac",
    src,
    where,
    plan,
    branch,
    pick,
    agent: "Claude Code · opus",
    opened: false,
    name: "",
    args: "",
    setup: "",
    run: true,
    ...over,
  });
}

describe("worktreeSummary", () => {
  it("has no summary while the branch is empty or invalid", () => {
    expect(summary("", { kind: "new" })).toBeNull();
    expect(summary("a..b", { kind: "new" })).toBeNull();
  });

  it("says the project, branch, folder and agent of a new branch", () => {
    const rows = summary("dev/x", { kind: "new" })!.rows;
    expect(rows).toEqual([
      { key: "project", label: "Project", value: "app · Mac" },
      { key: "branch", label: "Branch", value: "dev/x · new from origin/main", mono: true },
      { key: "folder", label: "Folder", value: "~/.herdr/worktrees/app/dev-x", mono: true },
      { key: "agent", label: "Agent", value: "Claude Code · opus" },
    ]);
  });

  it("names the action of each plan", () => {
    expect(summary("fix", { kind: "branch", branch: "fix" })!.rows[1]!.value).toBe("fix · opens its checkout as it stands");
    expect(summary("fix", { kind: "branch", branch: "fix" })!.rows[2]!.value).toBe("~/.herdr/worktrees/app/fix");
    expect(summary("local-one", { kind: "branch", branch: "local-one" })!.rows[1]!.value).toBe("local-one · checks out the local branch");
    expect(summary("pr-207-main", { kind: "pr", number: 207, head: "main", cross_repo: true })!.rows[1]!.value).toBe("pr-207-main · fetches the fork's pull request into it");
    expect(summary("only-on-origin", { kind: "branch", branch: "only-on-origin" })!.rows[1]!.value).toBe("only-on-origin · tracks origin/only-on-origin");
    expect(summary("cart", { kind: "pr", number: 212, head: "cart" })!.rows[1]!.value).toBe("cart · fetches it from origin, then tracks it");
  });

  it("says the workspace is open already for an open plan that has one", () => {
    expect(summary("fix", { kind: "branch", branch: "fix" }, { opened: true })!.rows[3]).toEqual({ key: "agent", label: "Agent", value: "none: its workspace is open already" });
    expect(summary("fix", { kind: "branch", branch: "fix" })!.rows[3]!.value).toBe("Claude Code · opus");
  });

  it("lists the setup, a name and arguments as effects, never setup for an open plan", () => {
    expect(summary("dev/x", { kind: "new" }, { setup: "npm ci", run: true, name: "Checkout", args: "--permission-mode plan" })!.effects).toEqual([
      "Runs the setup script: npm ci",
      "Named “Checkout”",
      "Extra arguments: --permission-mode plan",
    ]);
    expect(summary("dev/x", { kind: "new" }, { setup: "npm ci", run: false })!.effects).toEqual(["Skips the setup script"]);
    expect(summary("dev/x", { kind: "new" }, { setup: "npm ci", run: null })!.effects).toEqual([]);
    expect(summary("fix", { kind: "branch", branch: "fix" }, { setup: "npm ci", run: true })!.effects).toEqual([]);
  });

  it("puts a folder under a Windows home", () => {
    const windows: Where = { home: "C:\\Users\\me", root: "C:\\Users\\me\\.herdr\\worktrees", location: "" };
    const planned = worktreeSummary({
      project: "app",
      machine: "PC",
      src,
      where: windows,
      plan: planOf(src, "dev/x", "", { kind: "new" }, windows),
      branch: "dev/x",
      pick: { kind: "new" },
      agent: "Plain shell",
      opened: false,
      name: "",
      args: "",
      setup: "",
      run: null,
    })!;
    expect(planned.rows[2]!.value).toBe("~/.herdr/worktrees/app/dev-x");
  });
});
