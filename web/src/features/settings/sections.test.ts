import { afterEach, describe, expect, it } from "vitest";
import { hasTranslation, setLang } from "@/lib/i18n";
import { findSettings, listedIds, SECTION_IDS, sectionGroups, SETTING_NAMES, shownSection, stepSection } from "./sections";

afterEach(() => setLang("en"));

describe("sectionGroups", () => {
  it("lists every section once, in five groups, this device's first", () => {
    const groups = sectionGroups(false, true);
    expect(groups.map((group) => group.id)).toEqual(["interface", "work", "integrations", "monitoring", "system"]);
    expect([...listedIds(groups)].sort()).toEqual([...SECTION_IDS].sort());
    expect(listedIds(groups)).toEqual(["look", "sidebar", "general", "automations", "repos", "sleep", "jira", "usage", "timelapse", "server", "backups", "devices"]);
  });
  it("marks the interface as this device's and the rest as the cockpit's", () => {
    for (const group of sectionGroups(false, true)) expect(group.scope, group.id).toBe(group.id === "interface" ? "device" : "cockpit");
  });
  it("leaves the Server section out where there is no server", () => {
    expect(listedIds(sectionGroups(false))).not.toContain("server");
  });
  it("leaves a viewer this device's sections alone", () => {
    expect(sectionGroups(true).map((group) => group.id)).toEqual(["interface"]);
    expect(listedIds(sectionGroups(true))).toEqual(["look", "sidebar", "general"]);
  });
  it("names and marks every section", () => {
    for (const group of sectionGroups(false)) {
      expect(group.label).not.toBe("");
      for (const section of group.sections) {
        expect(section.label, section.id).not.toBe("");
        expect(section.icon, section.id).not.toBe("");
      }
    }
  });
});

describe("shownSection", () => {
  const groups = sectionGroups(false);
  it("draws the section asked for while the list has it", () => {
    expect(shownSection(groups, "backups")).toBe("backups");
  });
  it("falls back to the first for a section nobody lists, or a kept value of another shape", () => {
    expect(shownSection(sectionGroups(true), "backups")).toBe("look");
    expect(shownSection(groups, "nowhere")).toBe("look");
    expect(shownSection(groups, 7)).toBe("look");
    expect(shownSection(groups, undefined)).toBe("look");
  });
});

describe("stepSection", () => {
  const ids = listedIds(sectionGroups(false));
  it("steps either way with the arrows, round and round", () => {
    expect(stepSection(ids, "look", "ArrowDown")).toBe("sidebar");
    expect(stepSection(ids, "sidebar", "ArrowUp")).toBe("look");
    expect(stepSection(ids, "look", "ArrowRight")).toBe("sidebar");
    expect(stepSection(ids, "sidebar", "ArrowLeft")).toBe("look");
    expect(stepSection(ids, "general", "ArrowDown")).toBe("automations");
    expect(stepSection(ids, "look", "ArrowUp")).toBe("devices");
    expect(stepSection(ids, "devices", "ArrowDown")).toBe("look");
  });
  it("goes to the ends with Home and End", () => {
    expect(stepSection(ids, "jira", "Home")).toBe("look");
    expect(stepSection(ids, "jira", "End")).toBe("devices");
  });
  it("leaves any other key, and a section the list lacks, alone", () => {
    expect(stepSection(ids, "jira", "Enter")).toBeNull();
    expect(stepSection(listedIds(sectionGroups(true)), "jira", "ArrowDown")).toBeNull();
  });
});

describe("findSettings", () => {
  const groups = sectionGroups(false, true);
  it("puts a setting the typed name hits first, with its section and scope", () => {
    const hits = findSettings(groups, "text size");
    expect(hits[0]).toMatchObject({ section: "look", label: "Text size", title: "Text size", where: "Look · This device", icon: "palette" });
    expect(findSettings(groups, "density")[0]).toMatchObject({ section: "look", label: "Density" });
  });
  it("puts a section's own name first, with no row to reveal", () => {
    expect(findSettings(groups, "backups")[0]).toMatchObject({ section: "backups", label: null, title: "Backups", where: "System · All devices" });
  });
  it("finds nothing for an empty query or words no name hits", () => {
    expect(findSettings(groups, "")).toEqual([]);
    expect(findSettings(groups, "   ")).toEqual([]);
    expect(findSettings(groups, "zzzz")).toEqual([]);
  });
  it("finds none of the cockpit's sections or settings for a viewer's groups", () => {
    const own = sectionGroups(true);
    expect(findSettings(own, "backups")).toEqual([]);
    expect(findSettings(own, "copies")).toEqual([]);
    expect(findSettings(own, "text size")[0]).toMatchObject({ section: "look", label: "Text size" });
  });
  it("matches the page's language and the English original in a Russian page, naming the section in Russian", () => {
    setLang("ru");
    const russian = sectionGroups(false, true);
    expect(findSettings(russian, "размер текста")[0]).toMatchObject({ section: "look", label: "Размер текста", where: "Вид · Это устройство" });
    expect(findSettings(russian, "text size")[0]).toMatchObject({ section: "look", label: "Размер текста" });
    expect(findSettings(russian, "backups")[0]).toMatchObject({ section: "backups", label: null, title: "Резервные копии", where: "Система · Все устройства" });
  });
});

describe("SETTING_NAMES", () => {
  const sources = Object.values(import.meta.glob("/src/**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
  it("names only settings the page translates and renders through t()", () => {
    for (const [section, names] of Object.entries(SETTING_NAMES)) {
      for (const name of names) {
        expect(hasTranslation(name, "ru"), `${section}: ${name} has no Russian words`).toBe(true);
        expect(sources.some((source) => source.includes(`t(${JSON.stringify(name)})`)), `${section}: t(${JSON.stringify(name)}) is in no component`).toBe(true);
      }
    }
  });
});
