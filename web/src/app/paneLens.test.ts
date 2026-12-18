import { describe, expect, it } from "vitest";
import { keepsTerminal, LENSES, lensOn, lensPanelId, lensesOf, lensTabId, stepLens } from "./paneLens";
import type { Lens } from "./store";

describe("a pane's lenses", () => {
  it("gives an agent the three and a shell its terminal alone", () => {
    expect(lensesOf("claude")).toEqual(["chat", "terminal", "changes", "git"]);
    expect(lensesOf("")).toEqual(["terminal"]);
  });
  it("shows a shell its terminal whatever was asked, an agent the lens asked", () => {
    expect(lensOn("chat", "")).toBe("terminal");
    expect(lensOn("changes", "")).toBe("terminal");
    expect(lensOn("git", "")).toBe("terminal");
    expect(lensOn("terminal", "")).toBe("terminal");
    expect(lensOn("chat", "codex")).toBe("chat");
    expect(lensOn("changes", "claude")).toBe("changes");
  });
  it("keeps the terminal of a shell an agent starts in, not of an agent's pane a restart passed through a shell", () => {
    expect(keepsTerminal(true, "claude")).toBe(true);
    expect(keepsTerminal(true, "")).toBe(false);
    expect(keepsTerminal(false, "claude")).toBe(false);
  });
});

describe("the lens switch's keys", () => {
  const all = LENSES;
  it("walks the enabled lenses either way round, Home and End to the ends", () => {
    expect(stepLens(all, "chat", "ArrowRight")).toBe("terminal");
    expect(stepLens(all, "git", "ArrowRight")).toBe("chat");
    expect(stepLens(all, "chat", "ArrowLeft")).toBe("git");
    expect(stepLens(all, "terminal", "ArrowLeft")).toBe("chat");
    expect(stepLens(all, "git", "Home")).toBe("chat");
    expect(stepLens(all, "chat", "End")).toBe("git");
  });
  it("skips a disabled lens", () => {
    const enabled: Lens[] = ["chat", "terminal", "git"];
    expect(stepLens(enabled, "terminal", "ArrowRight")).toBe("git");
    expect(stepLens(enabled, "git", "ArrowLeft")).toBe("terminal");
    expect(stepLens(enabled, "terminal", "End")).toBe("git");
  });
  it("answers null for any other key — ↑ ↓ included — and for an empty list", () => {
    for (const key of ["ArrowUp", "ArrowDown", "Enter", " ", "Escape", "Tab", "a"]) expect(stepLens(all, "chat", key)).toBeNull();
    expect(stepLens([], "chat", "ArrowRight")).toBeNull();
  });
  it("goes to an end when the lens in focus is not one of the enabled ones", () => {
    const enabled: Lens[] = ["chat", "terminal"];
    expect(stepLens(enabled, "git", "ArrowRight")).toBe("chat");
    expect(stepLens(enabled, "git", "Home")).toBe("chat");
    expect(stepLens(enabled, "git", "ArrowLeft")).toBe("terminal");
    expect(stepLens(enabled, "git", "End")).toBe("terminal");
  });
  it("stays on the one enabled lens", () => {
    expect(stepLens(["terminal"], "terminal", "ArrowRight")).toBe("terminal");
    expect(stepLens(["terminal"], "terminal", "ArrowLeft")).toBe("terminal");
    expect(stepLens(["terminal"], "terminal", "Home")).toBe("terminal");
    expect(stepLens(["terminal"], "terminal", "End")).toBe("terminal");
  });
  it("names each lens's tab and panel", () => {
    expect(lensTabId("chat")).toBe("lens-tab-chat");
    expect(lensPanelId("git")).toBe("lens-panel-git");
  });
});
