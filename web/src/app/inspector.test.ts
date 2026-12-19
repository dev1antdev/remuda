import { describe, expect, it } from "vitest";
import { filesTab, inspectorTabs, sheetHolds, shownTab, tabOf, type InspectorTab } from "./inspector";

const agent = inspectorTabs("pane", true);
const noChat = inspectorTabs("pane", false);
const transcript = inspectorTabs("transcript", true);

describe("inspector tabs", () => {
  it("reads the stored pref, with anything unknown the usual Agent", () => {
    expect(tabOf("agent")).toBe("agent");
    expect(tabOf("project")).toBe("project");
    expect(tabOf("prompts")).toBe("prompts");
    expect(tabOf(undefined)).toBe("agent");
    expect(tabOf("x")).toBe("agent");
    expect(tabOf(42)).toBe("agent");
  });
  it("opens the files on Project when it was asked for, else Agent", () => {
    expect(filesTab("project")).toBe("project");
    expect(filesTab("agent")).toBe("agent");
    expect(filesTab("prompts")).toBe("agent");
  });
  it("gives an agent pane three tabs, Prompts enabled only while the chat is shown", () => {
    expect(agent).toEqual([
      { tab: "agent", enabled: true },
      { tab: "project", enabled: true },
      { tab: "prompts", enabled: true },
    ]);
    expect(noChat).toEqual([
      { tab: "agent", enabled: true },
      { tab: "project", enabled: true },
      { tab: "prompts", enabled: false },
    ]);
  });
  it("gives a transcript on its own the Prompts tab alone", () => {
    expect(transcript).toEqual([{ tab: "prompts", enabled: true }]);
  });
  it("shows the asked tab while enabled, else Agent, else nothing", () => {
    // the desk decision table: a chat lens with Prompts asked, and a terminal lens where Prompts falls back to Agent
    expect(shownTab("agent", agent)).toBe("agent");
    expect(shownTab("project", agent)).toBe("project");
    expect(shownTab("prompts", agent)).toBe("prompts");
    expect(shownTab("agent", noChat)).toBe("agent");
    expect(shownTab("project", noChat)).toBe("project");
    expect(shownTab("prompts", noChat)).toBe("agent");
    // a transcript has no Agent to fall back to: a Files tab asked for shows nothing
    const asked: InspectorTab[] = ["agent", "project", "prompts"];
    expect(asked.map((tab) => shownTab(tab, transcript))).toEqual([null, null, "prompts"]);
  });
});

describe("sheetHolds", () => {
  it("keeps an open sheet only when narrow, on a place, uncovered and with something to show", () => {
    expect(sheetHolds(true, "pane", false, "agent")).toBe(true);
    expect(sheetHolds(true, "transcript", false, "prompts")).toBe(true);
    expect(sheetHolds(false, "pane", false, "agent")).toBe(false);
    expect(sheetHolds(true, null, false, "agent")).toBe(false);
    expect(sheetHolds(true, "pane", true, "agent")).toBe(false);
    expect(sheetHolds(true, "pane", false, null)).toBe(false);
    expect(sheetHolds(false, null, true, null)).toBe(false);
  });
});
