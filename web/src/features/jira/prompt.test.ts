import { describe, expect, it } from "vitest";
import { JIRA_GUARD } from "@/lib/guard";
import { branchNamesIssue } from "./jira";
import type { JiraFull } from "./api";
import { jiraBranch, jiraPrompt, projectOf } from "./prompt";

const issue = (over: Partial<JiraFull> = {}): JiraFull => ({
  key: "CRMOPS-6279",
  summary: "Conflicts with the base branch",
  status: "In Review",
  category: "indeterminate",
  url: "https://acme.atlassian.net/browse/CRMOPS-6279",
  type: "Bug",
  reporter: "Ann",
  labels: ["backend"],
  description: "## Steps\n\n1. open the job",
  ...over,
});

describe("the prompt an agent gets from an issue", () => {
  it("names the issue, quotes the description, links it and ends with the guard", () => {
    const text = jiraPrompt(issue(), false);
    expect(text).toBe(
      [
        "CRMOPS-6279: Conflicts with the base branch",
        "## Steps\n\n1. open the job",
        "Jira issue CRMOPS-6279: https://acme.atlassian.net/browse/CRMOPS-6279",
        JIRA_GUARD,
      ].join("\n\n"),
    );
    expect(text.endsWith(JIRA_GUARD)).toBe(true);
  });
  it("leaves an empty description out and still ends with the guard", () => {
    const text = jiraPrompt(issue({ description: "   " }), false);
    expect(text).toBe(["CRMOPS-6279: Conflicts with the base branch", "Jira issue CRMOPS-6279: https://acme.atlassian.net/browse/CRMOPS-6279", JIRA_GUARD].join("\n\n"));
  });
  it("asks for a grooming pass in front", () => {
    expect(jiraPrompt(issue(), true).startsWith("/grill-me CRMOPS-6279: Conflicts with the base branch")).toBe(true);
  });
});

describe("the branch named after an issue", () => {
  it("is the key and a slug of the summary", () => {
    expect(jiraBranch("CRMOPS-6279", "Conflicts with the base branch!")).toBe("crmops-6279-conflicts-with-the-base-branch");
  });
  it("keeps letters of any alphabet and drops the rest", () => {
    expect(jiraBranch("REM-17", "Заменить список задач")).toBe("rem-17-заменить-список-задач");
  });
  it("is the key alone when the summary leaves no slug", () => {
    expect(jiraBranch("REM-17", "!!!")).toBe("rem-17");
  });
  it("cuts a long summary at forty characters without a trailing dash", () => {
    const branch = jiraBranch("REM-17", "a".repeat(30) + " " + "b".repeat(30));
    expect(branch).toBe(`rem-17-${"a".repeat(30)}-${"b".repeat(9)}`);
    expect(branch.endsWith("-")).toBe(false);
  });
  it("is a branch the sidebar's chip reads as this issue", () => {
    const chip = issue();
    expect(branchNamesIssue(jiraBranch(chip.key, chip.summary), chip)).toBe(true);
    expect(branchNamesIssue("worktree/other", chip)).toBe(false);
  });
});

describe("the issue's project", () => {
  it("is the part before the last dash", () => {
    expect(projectOf("CRMOPS-6279")).toBe("CRMOPS");
    expect(projectOf("A_B-12")).toBe("A_B");
    expect(projectOf("nonsense")).toBe("nonsense");
  });
});
