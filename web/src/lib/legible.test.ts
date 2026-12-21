import { describe, expect, it } from "vitest";
import type { TokenKind } from "./highlight";
import {
  CODE_ROWS,
  CODE_TARGET,
  codeInks,
  codeRules,
  codeSurfaces,
  INK_FLOOR,
  faintGrounds,
  inkGrounds,
  inkRules,
  inks,
  layer,
  legibleFor,
  legibleRules,
  markGrounds,
  MARK_SHARE,
  mix,
  readable,
  rowGrounds,
  TOKEN_SLOTS,
  type CodeRow,
} from "./legible";
import { ACCENTS, contrast, FLAVORS, swatches, themeOf, type Accent, type Channels, type Flavor } from "./theme";

const flavors = Object.keys(FLAVORS) as Flavor[];
const towardOf = (flavor: Flavor): string => (themeOf(flavor) === "light" ? "#000000" : "#ffffff");

// KINDS are the syntax kinds TOKEN_SLOTS must cover, listed here so a kind added to highlight.ts fails until it has a slot
const KINDS = {
  comment: true,
  string: true,
  number: true,
  constant: true,
  keyword: true,
  builtin: true,
  type: true,
  function: true,
  operator: true,
  punct: true,
  tag: true,
  attr: true,
  key: true,
} satisfies Record<Exclude<TokenKind, "plain">, true>;
type Kind = keyof typeof KINDS;
const kinds = Object.keys(KINDS) as Kind[];

// parsed is the rules legibleRules writes, selector → colour; every line must be one plain colour rule
const parsed = (flavor: Flavor): Map<string, string> => {
  const map = new Map<string, string>();
  for (const line of legibleRules(flavor).split("\n")) {
    const match = /^(.+) \{ color: (#[0-9a-f]{6}); \}$/.exec(line);
    expect(match, `${flavor}: ${line}`).not.toBeNull();
    map.set(match![1]!, match![2]!);
  }
  return map;
};

// selectorsOf are the rules one row wears at a level: its own ink and every syntax kind
const selectorsOf = (row: CodeRow, level: "row" | "mark"): string[] => {
  const base = level === "row" ? row.selector : `${row.selector} .fv-mark`;
  return [base, ...kinds.map((kind) => `${base} .hl-${kind}`)];
};

describe("the code inks of a theme", () => {
  it("gives every syntax slot a colour at CODE_TARGET on every code surface, never pure black or white, and moves it only as far as it must", () => {
    const failures: string[] = [];
    for (const flavor of flavors) {
      const c = swatches(flavor);
      const toward = towardOf(flavor);
      const all = codeInks(flavor);
      const grounds = codeSurfaces(flavor);
      for (const slot of new Set(Object.values(TOKEN_SLOTS))) {
        const ink = all[slot];
        for (const ground of grounds) {
          const ratio = contrast(ink, ground);
          if (ratio < CODE_TARGET) failures.push(`${flavor} ${slot} ${ink} on ${ground}: ${ratio.toFixed(4)}`);
        }
        if (/^#(000000|ffffff)$/.test(ink)) failures.push(`${flavor} ${slot}: ${ink} is pure black or white`);
        if (ink === c[slot]) continue;
        const steps = Array.from({ length: 21 }, (_, step) => mix(toward, c[slot], step / 20));
        const at = steps.indexOf(ink);
        if (at <= 0) {
          failures.push(`${flavor} ${slot}: ${ink} is not a twentieth step from ${c[slot]}`);
          continue;
        }
        if (!grounds.some((ground) => contrast(steps[at - 1]!, ground) < CODE_TARGET)) failures.push(`${flavor} ${slot}: a twentieth less of ${c[slot]} would still read`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("writes the theme's code inks as one data-flavor rule, second in what the theme's style element carries", () => {
    const rule = codeRules("latte");
    expect(rule).toMatch(/^:root\[data-flavor="latte"\] \{( --ctp-[a-z0-9]+-code: #[0-9a-f]{6};){10} \}$/);
    for (const slot of new Set(Object.values(TOKEN_SLOTS))) expect(rule).toContain(`--ctp-${slot}-code: ${codeInks("latte")[slot]};`);
    expect(legibleFor("latte").split("\n")[1]).toBe(rule);
  });
});

describe("the tinted code rows of a theme", () => {
  it("writes the row ink and every token kind on each row and inside its changed words' mark, all at CODE_TARGET on what is really behind them", () => {
    const failures: string[] = [];
    for (const flavor of flavors) {
      const rules = parsed(flavor);
      let expected = 0;
      for (const row of CODE_ROWS) {
        for (const level of ["row", "mark"] as const) {
          if (level === "mark" && !row.mark) continue;
          const grounds = level === "row" ? rowGrounds(flavor, row) : markGrounds(flavor, row);
          for (const selector of selectorsOf(row, level)) {
            expected++;
            const colour = rules.get(selector);
            if (!colour) {
              failures.push(`${flavor} ${selector}: no rule`);
              continue;
            }
            for (const ground of grounds) {
              const ratio = contrast(colour, ground);
              if (ratio < CODE_TARGET) failures.push(`${flavor} ${selector} ${colour} on [${ground.map((v) => v.toFixed(2)).join(", ")}]: ${ratio.toFixed(4)}`);
            }
          }
        }
      }
      if (rules.size !== expected) failures.push(`${flavor}: ${rules.size} rules, not ${expected}`);
    }
    expect(failures).toEqual([]);
    expect(legibleRules("latte").split("\n")).toHaveLength(140);
  });

  it("moves each colour only as far as it must from where it starts", () => {
    const failures: string[] = [];
    const moved = (flavor: Flavor, selector: string, start: string, colour: string | undefined, grounds: Channels[], toward: string) => {
      if (colour === undefined) {
        failures.push(`${flavor} ${selector}: no rule`);
        return;
      }
      const reads = (candidate: string) => grounds.every((ground) => contrast(candidate, ground) >= CODE_TARGET);
      if (colour === start) {
        if (!reads(start)) failures.push(`${flavor} ${selector}: ${start} reads as it is but does not reach CODE_TARGET`);
        return;
      }
      const steps = Array.from({ length: 21 }, (_, step) => mix(toward, start, step / 20));
      const at = steps.indexOf(colour);
      if (at <= 0) {
        failures.push(`${flavor} ${selector}: ${colour} is not a twentieth step from ${start}`);
        return;
      }
      if (reads(steps[at - 1]!)) failures.push(`${flavor} ${selector}: a twentieth less of ${start} would still read`);
    };
    for (const flavor of flavors) {
      const c = swatches(flavor);
      const toward = towardOf(flavor);
      const code = codeInks(flavor);
      const rules = parsed(flavor);
      for (const row of CODE_ROWS) {
        const grounds = rowGrounds(flavor, row);
        const ink = rules.get(row.selector);
        moved(flavor, row.selector, row.ink ? c[row.ink] : c.text, ink, grounds, toward);
        for (const kind of kinds) {
          const selector = `${row.selector} .hl-${kind}`;
          const start = kind === "punct" && row.ink ? (ink ?? "") : code[TOKEN_SLOTS[kind]];
          moved(flavor, selector, start, rules.get(selector), grounds, toward);
        }
        if (!row.mark) continue;
        const marks = markGrounds(flavor, row);
        const markSelector = `${row.selector} .fv-mark`;
        moved(flavor, markSelector, ink ?? "", rules.get(markSelector), marks, toward);
        for (const kind of kinds) {
          const selector = `${row.selector} .fv-mark .hl-${kind}`;
          moved(flavor, selector, rules.get(`${row.selector} .hl-${kind}`) ?? "", rules.get(selector), marks, toward);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("outweighs an outer row's rules with the rules of a row nested inside it", () => {
    const failures: string[] = [];
    const weight = (selector: string) => (selector.match(/\./g) ?? []).length;
    const bySelector = new Map(CODE_ROWS.map((row) => [row.selector, row]));
    const nested: [string, string][] = [
      [".review-diff .fv-line.secret.add", ".fv-diff .add"],
      [".review-diff .fv-line.secret.add", ".review-diff .fv-line.secret"],
      [".fv-gutter .fv-line.is-added", ".fv-line.hit"],
      [".fv-gutter .fv-line.is-changed", ".fv-line.hit"],
    ];
    for (const flavor of flavors) {
      const rules = parsed(flavor);
      for (const [innerSelector, outerSelector] of nested) {
        const inner = bySelector.get(innerSelector)!;
        const outer = bySelector.get(outerSelector)!;
        for (const level of ["row", "mark"] as const) {
          if (level === "mark" && !outer.mark) continue;
          if (level === "mark" && !inner.mark) {
            failures.push(`${flavor} ${innerSelector}: no mark rules over ${outerSelector}`);
            continue;
          }
          const mine = selectorsOf(inner, level);
          const theirs = selectorsOf(outer, level);
          for (let i = 0; i < mine.length; i++) {
            if (!rules.has(mine[i]!)) failures.push(`${flavor} ${mine[i]}: no rule`);
            if (weight(mine[i]!) <= weight(theirs[i]!)) failures.push(`${flavor} ${mine[i]} does not outweigh ${theirs[i]}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the changed words' mark visible against its row on every code surface, in every theme", () => {
    const failures: string[] = [];
    for (const flavor of flavors)
      for (const row of CODE_ROWS) {
        if (!row.mark) continue;
        const [grounds, marks] = [rowGrounds(flavor, row), markGrounds(flavor, row)];
        for (let i = 0; i < grounds.length; i++) {
          const ratio = contrast(marks[i]!, grounds[i]!);
          if (ratio < 1.29) failures.push(`${flavor} ${row.selector} surface ${i}: ${ratio.toFixed(4)}`);
        }
      }
    expect(failures).toEqual([]);
  });

  it("composes a translucent layer unrounded, as the browser does, where mix writes the rounded hex", () => {
    const ground = layer("#40a02b", "#eff1f5", 0.18);
    [207.5, 226.42, 208.64].forEach((want, i) => expect(ground[i]).toBeCloseTo(want, 9));
    expect(mix("#40a02b", "#eff1f5", 0.18)).toBe("#d0e2d1");
    expect(layer("#ff0000", [0, 0, 0], 0.5)).toEqual([127.5, 0, 0]);
  });

  it("covers every syntax kind but plain, and keeps each theme's stylesheet once worked out", () => {
    expect(Object.keys(TOKEN_SLOTS).sort()).toEqual(Object.keys(KINDS).sort());
    expect(MARK_SHARE).toEqual({ dark: 0.28, light: 0.5 });
    expect(legibleFor("latte")).toBe(legibleFor("latte"));
  });

  it("mixes a tint over its ground as color-mix does", () => {
    expect(mix("#ff0000", "#000000", 0.5)).toBe("#800000");
    expect(mix("#00ff00", "#ffffff", 0.18)).toBe("#d1ffd1");
  });
});

describe("the readable inks of a theme", () => {
  it("gives every accent slot, the dim text and the faint text an ink at 4.5:1 on every ground it sits on, in every theme", () => {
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
      for (const ground of faintGrounds(flavor)) {
        const ratio = contrast(all.overlay1, ground);
        if (ratio < INK_FLOOR) short.push(`${flavor} overlay1 on ${ground}: ${ratio.toFixed(2)}`);
      }
    }
    expect(short).toEqual([]);
  });

  it("never inks in pure black or white, and moves each one only as far as it must", () => {
    for (const flavor of flavors) {
      const c = swatches(flavor);
      const all = inks(flavor);
      const toward = themeOf(flavor) === "light" ? "#000000" : "#ffffff";
      for (const slot of [...ACCENTS, "subtext0", "overlay1"] as const) {
        expect(all[slot], `${flavor} ${slot}`).not.toMatch(/^#(000000|ffffff)$/);
        const original = c[slot];
        if (all[slot] === original) continue;
        const target = slot === "subtext0" || slot === "overlay1" ? c.text : toward;
        const steps = Array.from({ length: 21 }, (_, step) => mix(target, original, step / 20));
        const at = steps.indexOf(all[slot]);
        expect(at, `${flavor} ${slot}: ${all[slot]} is a twentieth step from ${original}`).toBeGreaterThan(0);
        const grounds = slot === "overlay1" ? faintGrounds(flavor) : inkGrounds(flavor, slot === "subtext0" ? undefined : slot);
        expect(grounds.some((ground) => contrast(steps[at - 1]!, ground) < INK_FLOOR), `${flavor} ${slot}: a twentieth less of ${original} would have read`).toBe(true);
      }
    }
  });

  it("readable keeps a colour that reads, lifts only far enough on several grounds, and takes a floor of its own", () => {
    expect(readable("#ffffff", ["#000000"], "#000000")).toBe("#ffffff");
    const lifted = readable("#555555", ["#000000", "#202020"], "#ffffff");
    expect(contrast(lifted, "#000000")).toBeGreaterThanOrEqual(INK_FLOOR);
    expect(contrast(lifted, "#202020")).toBeGreaterThanOrEqual(INK_FLOOR);
    expect(lifted).not.toBe("#555555");
    const higher = readable("#555555", [[0, 0, 0]], "#ffffff", CODE_TARGET);
    expect(contrast(higher, [0, 0, 0])).toBeGreaterThanOrEqual(CODE_TARGET);
    expect(readable("#555555", ["#202020"], "#ffffff", INK_FLOOR)).toBe(readable("#555555", ["#202020"], "#ffffff"));
  });

  it("writes the theme's inks as one data-flavor rule, first in what the theme's style element carries", () => {
    const rule = inkRules("latte");
    expect(rule).toMatch(/^:root\[data-flavor="latte"\] \{( --ctp-[a-z0-9]+-ink: #[0-9a-f]{6};){16} \}$/);
    for (const slot of [...ACCENTS, "subtext0", "overlay1"]) expect(rule).toContain(`--ctp-${slot}-ink: ${inks("latte")[slot as Accent | "subtext0" | "overlay1"]};`);
    expect(legibleFor("latte").split("\n")[0]).toBe(rule);
  });
});
