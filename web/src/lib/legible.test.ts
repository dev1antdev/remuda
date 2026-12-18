import { describe, expect, it } from "vitest";
import { drawnOn, INK_FLOOR, inkGrounds, inkRules, inks, legibleFor, legibleRules, lift, MIN_CONTRAST, mix, readable, TINTED_ROWS, TOKEN_SLOTS } from "./legible";
import { ACCENTS, contrast, FLAVORS, swatches, themeOf, type Accent, type Flavor } from "./theme";

const flavors = Object.keys(FLAVORS) as Flavor[];

describe("legible colours on tinted rows", () => {
  it("lifts every token colour to read on every tinted row of every theme", () => {
    for (const flavor of flavors)
      for (const row of TINTED_ROWS)
        for (const slot of [...Object.values(TOKEN_SLOTS), row.ink]) {
          const { colour, ground } = drawnOn(flavor, row, slot);
          const ratio = contrast(colour, ground);
          if (ratio < MIN_CONTRAST - 0.01 && colour !== swatches(flavor).text) throw new Error(`${flavor} ${row.selector} ${slot}: ${colour} on ${ground} reads at ${ratio.toFixed(2)}`);
        }
  });

  it("keeps a colour that reads as it is, and moves one that does not only as far as it must", () => {
    expect(lift("#ffffff", "#000000", "#ffffff")).toBe("#ffffff");
    const dim = lift("#444444", "#303030", "#ffffff");
    expect(contrast(dim, "#303030")).toBeGreaterThanOrEqual(MIN_CONTRAST);
    const steps = Array.from({ length: 21 }, (_, step) => mix("#ffffff", "#444444", step / 20));
    const at = steps.indexOf(dim);
    expect(at).toBeGreaterThan(0);
    expect(contrast(steps[at - 1]!, "#303030")).toBeLessThan(MIN_CONTRAST); // a twentieth less would not have read
  });

  it("mixes a tint over its ground as color-mix does", () => {
    expect(mix("#ff0000", "#000000", 0.5)).toBe("#800000");
    expect(mix("#00ff00", "#ffffff", 0.18)).toBe("#d1ffd1");
  });

  it("writes rules only for the colours it lifted, and keeps each theme's once worked out", () => {
    const rules = legibleRules("latte");
    expect(rules).toMatch(/\.fv-diff \.add \.hl-\w+ \{ color: #[0-9a-f]{6}; \}/);
    expect(rules.split("\n").every((line) => /^[.\w -]+ \{ color: #[0-9a-f]{6};( opacity: 1;)? \}$/.test(line))).toBe(true);
    expect(legibleFor("latte")).toBe(legibleFor("latte"));
  });
});

describe("the readable inks of a theme", () => {
  it("gives every accent slot and the dim text an ink at 4.5:1 on every ground it sits on, in every theme", () => {
    const short: string[] = [];
    for (const flavor of flavors) {
      const all = inks(flavor);
      for (const slot of ACCENTS)
        for (const ground of inkGrounds(flavor, slot)) {
          const ratio = contrast(all[slot], ground);
          if (ratio < INK_FLOOR) short.push(`${flavor} ${slot} on ${ground}: ${ratio.toFixed(2)}`);
        }
      for (const ground of inkGrounds(flavor)) {
        const ratio = contrast(all.subtext0, ground);
        if (ratio < INK_FLOOR) short.push(`${flavor} subtext0 on ${ground}: ${ratio.toFixed(2)}`);
      }
    }
    expect(short).toEqual([]);
  });

  it("never inks in pure black or white, and moves each one only as far as it must", () => {
    for (const flavor of flavors) {
      const c = swatches(flavor);
      const all = inks(flavor);
      const toward = themeOf(flavor) === "light" ? "#000000" : "#ffffff";
      for (const slot of [...ACCENTS, "subtext0"] as const) {
        expect(all[slot], `${flavor} ${slot}`).not.toMatch(/^#(000000|ffffff)$/);
        const original = c[slot];
        if (all[slot] === original) continue;
        const target = slot === "subtext0" ? c.text : toward;
        const steps = Array.from({ length: 21 }, (_, step) => mix(target, original, step / 20));
        const at = steps.indexOf(all[slot]);
        expect(at, `${flavor} ${slot}: ${all[slot]} is a twentieth step from ${original}`).toBeGreaterThan(0);
        const grounds = inkGrounds(flavor, slot === "subtext0" ? undefined : slot);
        expect(grounds.some((ground) => contrast(steps[at - 1]!, ground) < INK_FLOOR), `${flavor} ${slot}: a twentieth less of ${original} would have read`).toBe(true);
      }
    }
  });

  it("readable keeps a colour that reads, and lifts only far enough on several grounds", () => {
    expect(readable("#ffffff", ["#000000"], "#000000")).toBe("#ffffff");
    const lifted = readable("#555555", ["#000000", "#202020"], "#ffffff");
    expect(contrast(lifted, "#000000")).toBeGreaterThanOrEqual(INK_FLOOR);
    expect(contrast(lifted, "#202020")).toBeGreaterThanOrEqual(INK_FLOOR);
    expect(lifted).not.toBe("#555555");
  });

  it("writes the theme's inks as one data-flavor rule, first in what the theme's style element carries", () => {
    const rule = inkRules("latte");
    expect(rule).toMatch(/^:root\[data-flavor="latte"\] \{( --ctp-[a-z0-9]+-ink: #[0-9a-f]{6};){15} \}$/);
    for (const slot of [...ACCENTS, "subtext0"]) expect(rule).toContain(`--ctp-${slot}-ink: ${inks("latte")[slot as Accent | "subtext0"]};`);
    expect(legibleFor("latte").split("\n")[0]).toBe(rule);
  });
});
