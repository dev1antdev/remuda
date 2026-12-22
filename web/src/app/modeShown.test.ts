import { describe, expect, it } from "vitest";
import { modeShown } from "./modeShown";

describe("the mode the page shows", () => {
  it("is the Jira mode when a site is set", () => {
    expect(modeShown("jira", "https://acme.atlassian.net")).toBe("jira");
  });
  it("is the agents when the Jira mode has no site to read", () => {
    expect(modeShown("jira", "")).toBe("herdr");
    expect(modeShown("jira", undefined)).toBe("herdr");
  });
  it("keeps every other mode as it is", () => {
    for (const mode of ["herdr", "jira", "code", "review", "fleet"] as const) expect(modeShown(mode, "https://acme.atlassian.net")).toBe(mode);
  });
});
