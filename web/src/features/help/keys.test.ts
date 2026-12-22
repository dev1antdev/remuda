import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import { keyGroups } from "./keys";

afterEach(() => setLang("en"));

describe("keyGroups", () => {
  it("names every key and what it does, in groups with distinct titles", () => {
    const groups = keyGroups(true);
    expect(new Set(groups.map((g) => g.title)).size).toBe(groups.length);
    for (const g of groups) {
      expect(g.rows.length).toBeGreaterThan(0);
      for (const row of g.rows) {
        expect(row.keys.length).toBeGreaterThan(0);
        expect(row.what.length).toBeGreaterThan(2);
      }
    }
  });

  it("lists the keys of the composer's completion, the find bar's steps and the review's comment box", () => {
    const rows = keyGroups(true).flatMap((g) => g.rows.map((r) => `${g.title}: ${r.keys.join(" ")}`));
    expect(rows).toContain("Chat: ↑ ↓ ↵ Tab Esc");
    expect(rows).toContain("Chat: ↵ ⇧ ↵ Esc");
    expect(rows).toContain("Changes: ⌘ ↵");
    expect(rows).toContain("Timelapse: Space");
    expect(rows).toContain("Timelapse: ↵ ⇧ ↵");
    expect(rows).toContain("Git: ↑ ↓");
    expect(rows).toContain("Git: Home End");
    expect(rows).toContain("Git: ↵ Space");
    expect(rows).toContain("Git: Esc");
  });

  it("names the Git lens's keys in Russian too", () => {
    setLang("ru");
    const git = keyGroups(true).find((g) => g.title === "Git");
    expect(git?.rows.map((r) => r.what)).toContain("коммит выше или ниже; его детали следуют за ним");
    expect(git?.rows.map((r) => r.keys).flat()).toContain("Пробел");
  });

  it("lists the header's lens keys in both languages", () => {
    const everywhere = () => keyGroups(true)[0]!;
    const row = everywhere().rows.find((r) => r.keys.join(" ") === "← → Home End");
    expect(row?.what).toBe("the lenses once Tab lands on one; ↵ or Space opens it");
    setLang("ru");
    const translated = keyGroups(true)[0]!.rows.find((r) => r.keys.join(" ") === "← → Home End");
    expect(translated?.what).toBe("линзы, когда Tab попал на одну из них; ↵ или пробел открывает её");
  });

  it("says the caps that are words in the page's language", () => {
    setLang("ru");
    const caps = keyGroups(true).flatMap((g) => g.rows.flatMap((r) => r.keys));
    expect(caps).toContain("⌘ клик");
    expect(caps).toContain("любая клавиша");
    expect(caps.filter((cap) => /click|any key/.test(cap))).toEqual([]);
  });

  it("says ⌘ on a Mac and Ctrl elsewhere", () => {
    const flat = (mac: boolean) => keyGroups(mac).flatMap((g) => g.rows.flatMap((r) => r.keys));
    expect(flat(true)).toContain("⌘ K");
    expect(flat(false)).toContain("Ctrl K");
    expect(flat(false).some((k) => k.includes("⌘"))).toBe(false);
  });

  it("lists the full-screen chord on every page, a viewer's too", () => {
    const everywhere = (mac: boolean, viewOnly: boolean) => keyGroups(mac, viewOnly)[0]!.rows.map((r) => r.keys.join(" "));
    expect(everywhere(true, false)).toContain("⌘ ⇧ ↵");
    expect(everywhere(false, false)).toContain("Ctrl ⇧ ↵");
    expect(everywhere(true, true)).toContain("⌘ ⇧ ↵");
    expect(everywhere(true, false)).toContain("Esc");
  });

  it("leaves out for a viewer the keys of what a viewer has not got, and keeps finding and moving about", () => {
    const rows = (viewOnly: boolean) => keyGroups(true, viewOnly).flatMap((g) => g.rows.map((r) => `${g.title}: ${r.keys.join(" ")}`));
    const viewer = rows(true);
    expect(viewer).toContain("Everywhere: ⌘ K");
    expect(viewer).toContain("Everywhere: Alt N");
    expect(viewer).toContain("Chat: ⌘ F");
    expect(viewer).toContain("Timelapse: Space");
    expect(viewer).toContain("Git: ↑ ↓");
    expect(viewer).toContain("Git: ↵ Space");
    expect(viewer).toContain("Git: Esc");
    expect(viewer).not.toContain("Everywhere: Alt Z");
    expect(viewer).not.toContain("Everywhere: Alt A");
    expect(viewer).not.toContain("Everywhere: ⌃ `");
    expect(viewer).not.toContain("Chat: ↵");
    expect(viewer).not.toContain("Chat: Q");
    expect(viewer.some((r) => r.startsWith("Changes:") || r.startsWith("Tasks:") || r.startsWith("Terminal:"))).toBe(false);
    expect(rows(false).length).toBeGreaterThan(viewer.length);
    expect(rows(false)).toContain("Everywhere: Alt Z");
    expect(rows(false)).toContain("Everywhere: Alt A");
  });
});
