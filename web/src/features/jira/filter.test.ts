import { describe, expect, it } from "vitest";
import { DEFAULT_JQL, emptyWords, isCustom, JQL_PREF, listedJql, listState, projectJql, projectsOfJql, scopeName, startReason } from "./filter";

describe("a Jira filter", () => {
  it("is custom unless it is empty or the default", () => {
    expect(isCustom("")).toBe(false);
    expect(isCustom("   ")).toBe(false);
    expect(isCustom(DEFAULT_JQL)).toBe(false);
    expect(isCustom(`  ${DEFAULT_JQL}  `)).toBe(false);
    expect(isCustom("project = REM")).toBe(true);
  });

  it("names the scope in words", () => {
    expect(scopeName("")).toBe("My open issues");
    expect(scopeName(DEFAULT_JQL)).toBe("My open issues");
    expect(scopeName("project = REM")).toBe("Custom JQL");
  });

  it("says what to do when the list is empty", () => {
    expect(emptyWords("", "")).toEqual({ title: "No issues in My open issues.", hint: "Your open issues show here. Write your own JQL under Filter.", reset: false });
    expect(emptyWords("project = REM", "")).toEqual({ title: "No issues in Custom JQL.", hint: "Reset the filter to go back to your open issues.", reset: true });
    expect(emptyWords(DEFAULT_JQL, "  ")).toEqual(emptyWords("", ""));
  });

  it("names the key asked for, also from an issue's address", () => {
    expect(emptyWords("", "abc-12")).toEqual({ title: "No issue ABC-12 on this site, or the account cannot see it.", hint: "", reset: false });
    expect(emptyWords("project = REM", "https://x.atlassian.net/browse/abc-12")).toEqual({ title: "No issue ABC-12 on this site, or the account cannot see it.", hint: "", reset: false });
  });

  it("says where words were searched and offers Reset only for a custom JQL", () => {
    expect(emptyWords("", "widgets")).toEqual({ title: "Nothing matches “widgets” in My open issues.", hint: "A key or an issue's link finds it whatever the filter.", reset: false });
    expect(emptyWords("project = REM", " widgets ")).toEqual({ title: "Nothing matches “widgets” in Custom JQL.", hint: "A key or an issue's link finds it whatever the filter.", reset: true });
  });
});

describe("a folder's projects in the Jira filter", () => {
  it("writes the open issues of one or several projects, and nothing for none", () => {
    expect(JQL_PREF).toBe("jira.jql");
    expect(projectJql([])).toBe("");
    expect(projectJql(["REM"])).toBe('project = "REM" AND statusCategory != Done ORDER BY updated DESC');
    expect(projectJql(["OPS", "REM"])).toBe('project in ("OPS", "REM") AND statusCategory != Done ORDER BY updated DESC');
  });

  it("reads back only the JQL it wrote", () => {
    expect(projectsOfJql(projectJql(["REM"]))).toEqual(["REM"]);
    expect(projectsOfJql(`  ${projectJql(["OPS", "REM"])}  `)).toEqual(["OPS", "REM"]);
    for (const other of [
      "",
      DEFAULT_JQL,
      "project = REM",
      'project = "REM"',
      'project in ("REM")',
      'project = "REM" AND statusCategory != Done ORDER BY created DESC',
      'project = "rem" AND statusCategory != Done ORDER BY updated DESC',
      'PROJECT = "REM" AND statusCategory != Done ORDER BY updated DESC',
      'project in ("REM", "ops") AND statusCategory != Done ORDER BY updated DESC',
    ]) {
      expect(projectsOfJql(other), other).toEqual([]);
    }
  });

  it("names the folder's projects in the scope and treats the filter as custom", () => {
    expect(scopeName(projectJql(["REM"]))).toBe("Project REM");
    expect(scopeName(projectJql(["OPS", "REM"]))).toBe("Projects OPS, REM");
    expect(isCustom(projectJql(["REM"]))).toBe(true);
    expect(emptyWords(projectJql(["REM"]), "")).toEqual({ title: "No issues in Project REM.", hint: "Reset the filter to go back to your open issues.", reset: true });
  });
});

describe("the JQL the list reads", () => {
  it("is the person's own while no folder's scope is set", () => {
    expect(listedJql("", null)).toBe("");
    expect(listedJql("project = OPS", null)).toBe("project = OPS");
  });

  it("is the scope's projects while a scope is set, and falls back to the person's own for an unusable scope", () => {
    expect(listedJql("project = OPS", { projects: ["REM"] })).toBe(projectJql(["REM"]));
    expect(listedJql("", { projects: ["OPS", "REM"] })).toBe(projectJql(["OPS", "REM"]));
    expect(listedJql("project = OPS", { projects: [] })).toBe("project = OPS");
    expect(listedJql("project = OPS", { projects: ["rem"] })).toBe("project = OPS");
  });

  it("names the scope in the filter button", () => {
    expect(scopeName(listedJql("project = OPS", { projects: ["REM"] }))).toBe("Project REM");
  });

  it("says Reset goes back to the person's own filter when the list is scoped", () => {
    expect(emptyWords(projectJql(["REM"]), "", true)).toEqual({ title: "No issues in Project REM.", hint: "Reset to go back to your own filter.", reset: true });
    expect(emptyWords(projectJql(["REM"]), "widgets", true)).toEqual({ title: "Nothing matches “widgets” in Project REM.", hint: "A key or an issue's link finds it whatever the filter.", reset: true });
    expect(emptyWords(projectJql(["REM"]), "abc-12", true).reset).toBe(false);
  });
});

describe("why Start agent cannot run", () => {
  it("names the missing repository or the missing pick, and says nothing when both are there", () => {
    expect(startReason(0, false)).toBe("Open a workspace of a git repository on a connected machine first.");
    expect(startReason(2, false)).toBe("Pick where the agent starts.");
    expect(startReason(2, true)).toBe("");
  });
});

describe("the list's state", () => {
  it("lets an error win over whatever was loaded", () => {
    expect(listState("Jira refused", true, false, 3)).toBe("error");
    expect(listState("Jira refused", false, true, 0)).toBe("error");
  });

  it("shows the skeleton before the first answer, the rows, the empty state once settled", () => {
    expect(listState("", false, true, 0)).toBe("skeleton");
    expect(listState("", true, false, 3)).toBe("rows");
    expect(listState("", true, true, 3)).toBe("rows");
    expect(listState("", true, false, 0)).toBe("empty");
    expect(listState("", true, true, 0)).toBe("settling");
  });
});
