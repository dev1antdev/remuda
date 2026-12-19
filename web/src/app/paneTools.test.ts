import { describe, expect, it } from "vitest";
import { toolKeys } from "./paneTools";

describe("toolKeys", () => {
  it("offers nothing but the sharing row outside the Agents mode or a viewer's page", () => {
    expect(toolKeys({ pane: false, viewOnly: false, lens: "chat", run: false })).toEqual(["search", "sharing"]);
    expect(toolKeys({ pane: false, viewOnly: true, lens: "chat", run: false })).toEqual(["sharing"]);
  });

  it("offers the chat's find and view rows, and run when there is an action", () => {
    expect(toolKeys({ pane: true, viewOnly: false, lens: "chat", run: true })).toEqual(["search", "find", "run", "lens", "page"]);
    expect(toolKeys({ pane: true, viewOnly: false, lens: "chat", run: false })).toEqual(["search", "find", "lens", "page"]);
  });

  it("offers the terminal's find and view rows only to the person, with run as any lens", () => {
    expect(toolKeys({ pane: true, viewOnly: false, lens: "terminal", run: true })).toEqual(["search", "find", "run", "lens", "page"]);
    expect(toolKeys({ pane: true, viewOnly: false, lens: "terminal", run: false })).toEqual(["search", "find", "lens", "page"]);
  });

  it("leaves the changes and Git lenses the page rows and run", () => {
    expect(toolKeys({ pane: true, viewOnly: false, lens: "changes", run: true })).toEqual(["search", "run", "page"]);
    expect(toolKeys({ pane: true, viewOnly: false, lens: "git", run: false })).toEqual(["search", "page"]);
  });

  it("gives a viewer the page rows alone, with the chat's find and view rows", () => {
    expect(toolKeys({ pane: true, viewOnly: true, lens: "chat", run: true })).toEqual(["find", "lens", "page"]);
    expect(toolKeys({ pane: true, viewOnly: true, lens: "terminal", run: true })).toEqual(["page"]);
    expect(toolKeys({ pane: true, viewOnly: true, lens: "changes", run: true })).toEqual(["page"]);
    expect(toolKeys({ pane: true, viewOnly: true, lens: "git", run: true })).toEqual(["page"]);
  });
});
