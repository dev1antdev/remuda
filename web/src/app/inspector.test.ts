import { describe, expect, it } from "vitest";
import { filesTab, inspectorTabs, railOpen, sheetHolds, shownTab, stepTab, tabOf, type InspectorTab } from "./inspector";

const agent = inspectorTabs("pane", true);
const noChat = inspectorTabs("pane", false);
const transcript = inspectorTabs("transcript", true);

describe("inspector tabs", () => {
  it("reads the stored pref, with anything unknown the usual Overview", () => {
    expect(tabOf("overview")).toBe("overview");
    expect(tabOf("agent")).toBe("agent");
    expect(tabOf("project")).toBe("project");
    expect(tabOf("prompts")).toBe("prompts");
    expect(tabOf(undefined)).toBe("overview");
    expect(tabOf("x")).toBe("overview");
    expect(tabOf(42)).toBe("overview");
  });
  it("opens the files on Project", () => {
    expect(filesTab()).toBe("project");
  });
  it("opens at a wide desk on an agent pane unless the person chose, and their choice wins either way", () => {
    expect(railOpen(null, true)).toBe(true);
    expect(railOpen(null, false)).toBe(false);
    expect(railOpen(false, true)).toBe(false);
    expect(railOpen(true, false)).toBe(true);
  });
  it("gives an agent pane four tabs, Prompts enabled only while the chat is shown", () => {
    expect(agent).toEqual([
      { tab: "overview", enabled: true },
      { tab: "agent", enabled: true },
      { tab: "project", enabled: true },
      { tab: "prompts", enabled: true },
    ]);
    expect(noChat).toEqual([
      { tab: "overview", enabled: true },
      { tab: "agent", enabled: true },
      { tab: "project", enabled: true },
      { tab: "prompts", enabled: false },
    ]);
  });
  it("gives a transcript on its own the Prompts tab alone", () => {
    expect(transcript).toEqual([{ tab: "prompts", enabled: true }]);
  });
  it("shows the asked tab while enabled, else Overview, else nothing", () => {
    // the desk decision table: a chat lens with Prompts asked, and a terminal lens where Prompts falls back to Overview
    expect(shownTab("overview", agent)).toBe("overview");
    expect(shownTab("agent", agent)).toBe("agent");
    expect(shownTab("project", agent)).toBe("project");
    expect(shownTab("prompts", agent)).toBe("prompts");
    expect(shownTab("agent", noChat)).toBe("agent");
    expect(shownTab("project", noChat)).toBe("project");
    expect(shownTab("prompts", noChat)).toBe("overview");
    // a transcript has no Overview to fall back to: a tab asked for that it lacks shows nothing
    const asked: InspectorTab[] = ["overview", "agent", "project", "prompts"];
    expect(asked.map((tab) => shownTab(tab, transcript))).toEqual([null, null, null, "prompts"]);
  });
});

describe("stepTab", () => {
  it("walks the enabled tabs with the arrows round and round and Home and End to the ends, skipping a disabled one", () => {
    expect(stepTab(agent, "overview", "ArrowRight")).toBe("agent");
    expect(stepTab(agent, "prompts", "ArrowRight")).toBe("overview");
    expect(stepTab(agent, "overview", "ArrowLeft")).toBe("prompts");
    expect(stepTab(agent, "project", "Home")).toBe("overview");
    expect(stepTab(agent, "overview", "End")).toBe("prompts");
    expect(stepTab(noChat, "project", "ArrowRight")).toBe("overview");
    expect(stepTab(noChat, "overview", "End")).toBe("project");
    expect(stepTab(transcript, "prompts", "ArrowRight")).toBe("prompts");
    expect(stepTab(agent, "agent", "ArrowDown")).toBeNull();
    expect(stepTab([{ tab: "prompts", enabled: false }], "prompts", "Home")).toBeNull();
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
