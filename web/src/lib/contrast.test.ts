import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";
import { CODE_ROWS, codeSurfaces, inks, MARK_SHARE, mix, TOKEN_SLOTS } from "./legible";
import { ACCENTS, contrast, FLAVORS, swatches, themeOf, type Accent, type Flavor } from "./theme";

// the stylesheet's rules, comments stripped: a rule's selector list (split on commas outside parentheses) and its body
type Rule = { selectors: string[]; body: string };
const rules: Rule[] = [];
for (const match of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  const text = match[1]!.trim();
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      selectors.push(text.slice(start, i).trim().replace(/\s+/g, " "));
      start = i + 1;
    }
  }
  selectors.push(text.slice(start).trim().replace(/\s+/g, " "));
  rules.push({ selectors: selectors.filter(Boolean), body: match[2]!.replace(/\s+/g, " ").trim() });
}

const withSelector = (selector: string) => rules.filter((rule) => rule.selectors.includes(selector));

const flavours = Object.keys(FLAVORS) as Flavor[];

// grounds: the surfaces of a theme the page's words sit on (styles.css: --bg, --bg-raised, the field's well, the
// overlay, the quiet and hover tints, the accent badge's fill, the soft fills of a slot, a selected segment)
const surfaces = (flavor: Flavor) => {
  const c = swatches(flavor);
  const light = themeOf(flavor) === "light";
  const input = light ? "#ffffff" : c.surface0;
  return {
    c,
    base: c.base,
    raised: c.mantle,
    input,
    overlay: light ? "#ffffff" : c.mantle,
    activeBg: light ? c.surface0 : c.surface1,
    quiet: (s: string) => mix(c.text, s, 0.07),
    hover: (s: string) => mix(c.text, s, 0.12),
    soft: (slot: Accent, s: string) => mix(c[slot], s, 0.18),
    needs: (s: string) => mix(c.yellow, s, 0.09),
  };
};

type Ink = "dim" | "text" | "accent" | Accent;

type Row = {
  component: string;
  selector: string;
  declares: string[];
  ink?: Ink;
  grounds?: (s: ReturnType<typeof surfaces>, accent: Accent) => string[];
  floor?: number;
  perAccent?: boolean;
};

const inkOf = (flavor: Flavor, ink: Ink, accent: Accent): string => {
  if (ink === "dim") return inks(flavor).subtext0;
  if (ink === "text") return swatches(flavor).text;
  return inks(flavor)[ink === "accent" ? accent : ink];
};

const ROWS: Row[] = [
  {
    component: "header pill",
    selector: ".usage-pill",
    declares: ["color: var(--fg-dim);", "background: var(--bg-quiet);"],
    ink: "dim",
    grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)],
  },
  { component: "amber pill", selector: ".usage-pill.is-amber", declares: ["color: var(--amber-ink);"], ink: "yellow", grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)] },
  { component: "red pill", selector: ".usage-pill.is-red", declares: ["color: var(--red-ink);"], ink: "red", grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)] },
  { component: "pill cost", selector: ".usage-pill-cost", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.quiet(s.raised)] },
  { component: "lens button", selector: ".lens-switch button", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.quiet(s.raised)] },
  { component: "lens button on", selector: ".lens-switch button.on", declares: ["color: var(--fg);", "background: var(--bg-active);"], ink: "text", grounds: (s) => [s.activeBg] },
  {
    component: "accent badge",
    selector: ".badge",
    declares: ["color: var(--accent-ink);", "background: color-mix(in srgb, var(--accent) 18%, var(--bg-raised));"],
    ink: "accent",
    grounds: (s, accent) => [s.soft(accent, s.raised)],
    perAccent: true,
  },
  { component: "quiet badge", selector: ".badge.quiet", declares: ["color: var(--fg-dim);", "background: var(--bg-input);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "tab count", selector: ".tab-count", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "pr state", selector: ".pr-state", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "plain issue label", selector: ".issue-label.is-plain", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "risk chip", selector: ".risk-chip", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "review severity chip", selector: ".review-opinion-sev", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "search hit who", selector: ".search-hit-who", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "arena model chip", selector: ".arena-model", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "cache chip", selector: ".radar-cache", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "warning notice", selector: ".notice.warn", declares: ["color: var(--amber-ink);", "background: color-mix(in srgb, var(--amber) 18%, var(--bg-raised));"], ink: "yellow", grounds: (s) => [s.soft("yellow", s.base), s.soft("yellow", s.raised)], perAccent: false },
  { component: "error notice", selector: ".notice.error", declares: ["color: var(--red-ink);", "background: color-mix(in srgb, var(--red) 18%, var(--bg-raised));"], ink: "red", grounds: (s) => [s.soft("red", s.base), s.soft("red", s.raised)] },
  { component: "red warning notice", selector: ".notice.warn.is-red", declares: ["color: var(--red-ink);", "background: color-mix(in srgb, var(--red) 18%, var(--bg-raised));"], ink: "red", grounds: (s) => [s.soft("red", s.base), s.soft("red", s.raised)] },
  { component: "success notice", selector: ".notice.success", declares: ["color: var(--green-ink);", "background: color-mix(in srgb, var(--green) 18%, var(--bg-raised));"], ink: "green", grounds: (s) => [s.soft("green", s.base), s.soft("green", s.raised)] },
  { component: "info notice", selector: ".notice.info", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "error toast", selector: ".toast.error", declares: ["color: var(--red-ink);"], ink: "red", grounds: (s) => [s.overlay] },
  { component: "code path in chat", selector: ".tool-target", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "file view path", selector: ".fv-path", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "review directory", selector: ".review-dir", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "git file directory", selector: ".git-file-dir", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "fingerprint directory", selector: ".fp-dir", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  {
    component: "selected git row edge",
    selector: ".git-row.on",
    declares: ["background: var(--bg-active);", "box-shadow: inset 3px 0 0 var(--accent-ink);"],
    ink: "accent",
    grounds: (s) => [s.activeBg],
    floor: 3,
    perAccent: true,
  },
  { component: "herd asking fill", selector: ".herd-row.shape-asking:not(.on)", declares: ["background: color-mix(in srgb, var(--amber) 9%, var(--bg-raised));"] },
  { component: "herd selected row", selector: ".herd-row.on", declares: ["background: var(--bg-input);"] },
  { component: "herd state line", selector: ".herd-state", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.input, s.hover(s.raised), s.needs(s.raised)] },
  { component: "herd datum", selector: ".herd-datum", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.input, s.needs(s.raised)] },
  { component: "herd machine", selector: ".herd-machine", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.input, s.hover(s.raised), s.needs(s.raised)] },
  { component: "herd group head", selector: ".herd-group-head", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised] },
  { component: "herd needs group", selector: ".herd-group.is-needs .herd-group-name", declares: ["color: var(--amber-ink);"], ink: "yellow", grounds: (s) => [s.raised] },
  { component: "herd asking word", selector: ".herd-row.shape-asking .herd-state-word", declares: ["color: var(--amber-ink);"], ink: "yellow", grounds: (s) => [s.needs(s.raised), s.hover(s.raised), s.input] },
  { component: "herd note word", selector: ".herd-row.shape-note .herd-state-word", declares: ["color: var(--red-ink);"], ink: "red", grounds: (s) => [s.raised, s.hover(s.raised), s.input] },
  { component: "herd working word", selector: ".herd-row.is-working .herd-state-word", declares: ["color: var(--blue-ink);"], ink: "blue", grounds: (s) => [s.raised, s.hover(s.raised), s.input] },
  { component: "herd ready word", selector: ".herd-row.is-ready .herd-state-word", declares: ["color: var(--green-ink);"], ink: "green", grounds: (s) => [s.raised, s.hover(s.raised), s.input] },
  { component: "herd ask", selector: ".herd-ask", declares: ["color: var(--fg);"], ink: "text", grounds: (s) => [s.needs(s.raised), s.hover(s.raised), s.input] },
  { component: "herd resting title", selector: ".herd-row.is-resting .herd-title", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.hover(s.raised), s.input] },
  { component: "band amber fill", selector: ".band.is-amber", declares: ["background: color-mix(in srgb, var(--amber) 18%, var(--bg-raised));"] },
  { component: "band amber title", selector: ".band.is-amber .band-title", declares: ["color: var(--amber-ink);"], ink: "yellow", grounds: (s) => [s.soft("yellow", s.raised)] },
  { component: "band red title", selector: ".band.is-red .band-title", declares: ["color: var(--red-ink);"], ink: "red", grounds: (s) => [s.soft("red", s.raised)] },
  { component: "band green title", selector: ".band.is-green .band-title", declares: ["color: var(--green-ink);"], ink: "green", grounds: (s) => [s.soft("green", s.raised)] },
  { component: "band detail", selector: ".band-detail", declares: ["color: var(--fg);"], ink: "text", grounds: (s) => [s.soft("yellow", s.raised), s.soft("red", s.raised), s.soft("green", s.raised)] },
  { component: "band error", selector: ".band-error", declares: ["color: var(--fg);"], ink: "text", grounds: (s) => [s.soft("yellow", s.raised)] },
  { component: "header subtitle", selector: ".title-sub", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised] },
  { component: "herd footer", selector: ".herd-foot", declares: ["color: var(--fg-dim);", "background: var(--bg-raised);"], ink: "dim", grounds: (s) => [s.raised] },
  { component: "linkish", selector: ".linkish", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised, s.input] },
  { component: "key bar key", selector: ".keybar .key", declares: ["color: var(--fg);", "background: var(--bg-quiet);"], ink: "text", grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)] },
  { component: "key bar second row", selector: ".keybar-row2 .key", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)] },
  { component: "held key", selector: ".keybar .key.kb-on", declares: ["color: var(--accent-ink);", "background: var(--accent-soft);"], ink: "accent", grounds: (s, accent) => [s.soft(accent, s.raised)], perAccent: true },
  { component: "turn figures", selector: ".turn-meta", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "ignored file name", selector: ".tree-row.is-ignored .tree-name", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "high severity chip", selector: ".sev-high .review-opinion-sev", declares: ["color: var(--red-ink);", "background: color-mix(in srgb, var(--red) 18%, var(--bg-raised));"], ink: "red", grounds: (s) => [s.soft("red", s.raised)] },
  { component: "medium severity chip", selector: ".sev-medium .review-opinion-sev", declares: ["color: var(--amber-ink);", "background: color-mix(in srgb, var(--amber) 18%, var(--bg-raised));"], ink: "yellow", grounds: (s) => [s.soft("yellow", s.raised)] },
  { component: "markdown link", selector: ".md a", declares: ["color: var(--blue-ink);"], ink: "blue", grounds: (s) => [s.base, s.raised] },
  { component: "diff meta note", selector: ".fv-diff .meta", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised, s.overlay] },
  { component: "hunk foot note", selector: ".review-hunk .fv-line.hunk.hunk-foot", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.input] },
  {
    component: "old line in the file view",
    selector: ".fv-gutter .fv-line.is-old",
    declares: ["background: color-mix(in srgb, var(--red) 16%, transparent);", "color: var(--red-ink);"],
    ink: "red",
    grounds: (s) => [mix(s.c.red, s.base, 0.16), mix(s.c.red, s.raised, 0.16)],
  },
  { component: "conflict, yours", selector: ".fv-diff .yours", declares: ["background: var(--blue-soft);"], ink: "text", grounds: (s) => [s.soft("blue", s.base), s.soft("blue", s.raised)] },
  { component: "conflict, incoming", selector: ".fv-diff .incoming", declares: ["background: var(--green-soft);"], ink: "text", grounds: (s) => [s.soft("green", s.base), s.soft("green", s.raised)] },
  {
    component: "focus ring",
    selector: ":focus-visible",
    declares: ["outline: 2px solid var(--accent-ink);"],
    ink: "accent",
    grounds: (s) => [s.base, s.raised, s.input, s.hover(s.base), s.hover(s.raised)],
    floor: 3,
    perAccent: true,
  },
  {
    component: "field focus",
    selector: ".sel.open",
    declares: ["border-color: var(--accent-ink);"],
    ink: "accent",
    grounds: (s) => [s.input],
    floor: 3,
    perAccent: true,
  },
];

describe("the components' readable words, on what is really behind them", () => {
  it("declares the inks and surfaces the table expects, and every row reads at its floor in every palette and accent", () => {
    const failures: string[] = [];
    for (const row of ROWS) {
      const declared = withSelector(row.selector);
      for (const declaration of row.declares) if (!declared.some((rule) => rule.body.includes(declaration))) failures.push(`${row.component}: styles.css does not declare ${declaration}`);
      if (!row.ink || !row.grounds) continue;
      for (const flavor of flavours) {
        const s = surfaces(flavor);
        const accents: Accent[] = row.perAccent ? [...ACCENTS] : [ACCENTS[0]!];
        for (const accent of accents) {
          const ink = inkOf(flavor, row.ink, accent);
          const floor = row.floor ?? 4.5;
          for (const ground of row.grounds(s, accent)) {
            const ratio = contrast(ink, ground);
            if (ratio < floor) failures.push(`${flavor}${row.perAccent ? ` ${accent}` : ""} ${row.component}: ${ratio.toFixed(2)} < ${floor} (${ink} on ${ground})`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("the stylesheet's status, accent and dim words", () => {
  it("never sets a status or accent word's colour in the bare colour, outside the diff rows legible.ts lifts", () => {
    const lifted = new Set(CODE_ROWS.map((row) => row.selector));
    const strays: string[] = [];
    for (const rule of rules) {
      if (rule.selectors.every((selector) => lifted.has(selector))) continue;
      if (/(?<![\w-])color:\s*var\(--(red|amber|green|blue|violet|accent)\)\s*;/.test(rule.body)) strays.push(rule.selectors.slice(0, 2).join(", "));
    }
    expect(strays).toEqual([]);
  });

  it("lets --bg-active and --bg-elev carry the page's own ink only", () => {
    const strays: string[] = [];
    for (const rule of rules) {
      if (!/background(?:-color)?:\s*var\(--bg-(?:active|elev)\);/.test(rule.body)) continue;
      const color = /(?<![\w-])color:\s*([^;]+);/.exec(rule.body)?.[1]?.trim();
      if (color && color !== "var(--fg)") strays.push(`${rule.selectors.slice(0, 2).join(", ")}: ${color}`);
    }
    expect(strays).toEqual([]);
  });

  it("draws every focus indicator in the accent's ink, not its ring or bare colour", () => {
    const strays: string[] = [];
    for (const rule of rules) {
      if (!rule.selectors.some((selector) => selector.includes(":focus"))) continue;
      if (/var\(--accent-ring\)/.test(rule.body) || /(?:outline|border-color|box-shadow|background)[^;]*var\(--accent\)/.test(rule.body)) strays.push(rule.selectors.slice(0, 2).join(", "));
    }
    expect(strays).toEqual([]);
  });

  it("keeps the faint ink off the metadata, paths and chips of the acceptance criteria", () => {
    const guarded = [".usage-pill-cost", ".tool-target", ".fv-path", ".review-dir", ".git-file-dir", ".fp-dir", ".herd-state", ".herd-datum", ".herd-machine", ".radar-cache", ".risk-chip", ".pr-state.is-dim"];
    const strays: string[] = [];
    for (const selector of guarded) for (const rule of withSelector(selector)) if (rule.body.includes("color: var(--fg-faint);")) strays.push(selector);
    expect(strays).toEqual([]);
  });
});

describe("the ink model against the stylesheet it mirrors", () => {
  it("shares the quiet, hover, soft, input and color-mix values the inks are worked out from, and declares no --ctp-*-ink itself", () => {
    expect(css).toContain("--bg-quiet: color-mix(in srgb, var(--ctp-text) 7%, transparent);");
    expect(css).toContain("--bg-quiet-hover: color-mix(in srgb, var(--ctp-text) 12%, transparent);");
    for (const slot of ["accent", "green", "amber", "blue", "red"]) expect(css).toContain(`--${slot}-soft: color-mix(in srgb, var(--${slot}) 18%, transparent);`);
    expect(css).toContain("--ctp-input: var(--ctp-surface0);");
    expect(css).toContain("--ctp-input: #ffffff;");
    const injected = [...css.matchAll(/--ctp-(?!shadow-)[a-z0-9]+-ink\s*:/g)].map((match) => match[0]);
    expect([...new Set(injected)]).toEqual(["--ctp-accent-ink:"]);
  });
});

describe("the code model against the stylesheet it mirrors", () => {
  const kinds = Object.keys(TOKEN_SLOTS) as (keyof typeof TOKEN_SLOTS)[];

  it("draws each syntax kind in its slot's code ink, falling back to the bare slot", () => {
    const failures: string[] = [];
    for (const kind of kinds) {
      const slot = TOKEN_SLOTS[kind];
      if (!withSelector(`.hl-${kind}`).some((rule) => rule.body.includes(`color: var(--ctp-${slot}-code, var(--ctp-${slot}));`))) failures.push(`.hl-${kind} does not wear var(--ctp-${slot}-code, var(--ctp-${slot}))`);
    }
    const named = new Set<string>();
    for (const rule of rules)
      for (const selector of rule.selectors) {
        const match = /^\.hl-([a-z]+)$/.exec(selector);
        if (match) named.add(match[1]!);
      }
    for (const kind of named) if (!(kind in TOKEN_SLOTS)) failures.push(`.hl-${kind} is not a kind of TOKEN_SLOTS`);
    expect(failures).toEqual([]);
    expect(named.size).toBe(kinds.length);
  });

  it("paints every modelled code row with the tint and share legible.ts models, nested rows outweighing the rows they sit in", () => {
    const PAINT: Record<string, { paints: string; declares: string }> = {
      ".fv-diff .add": { paints: ".fv-diff .add", declares: "background: var(--green-soft);" },
      ".fv-diff .del": { paints: ".fv-diff .del", declares: "background: var(--red-soft);" },
      ".review-diff .fv-line.secret": { paints: ".review-diff .fv-line.secret", declares: "background: var(--amber-soft);" },
      ".review-diff .fv-line.secret.add": { paints: ".review-diff .fv-line.secret", declares: "background: var(--amber-soft);" },
      ".fv-line.hit": { paints: ".fv-line.hit", declares: "background: var(--amber-soft);" },
      ".fv-gutter .fv-line.is-added": { paints: ".fv-gutter .fv-line.is-added", declares: "background: color-mix(in srgb, var(--green) 14%, transparent);" },
      ".fv-gutter .fv-line.is-changed": { paints: ".fv-gutter .fv-line.is-changed", declares: "background: color-mix(in srgb, var(--amber) 14%, transparent);" },
    };
    expect(Object.keys(PAINT).sort()).toEqual(CODE_ROWS.map((row) => row.selector).sort());
    const TINTS: Record<string, string> = { green: "green", red: "red", blue: "blue", amber: "yellow" };
    const failures: string[] = [];
    for (const row of CODE_ROWS) {
      const paint = PAINT[row.selector]!;
      if (!withSelector(paint.paints).some((rule) => rule.body.includes(paint.declares))) failures.push(`${row.selector}: styles.css does not paint ${paint.paints} with ${paint.declares}`);
      const soft = /^background: var\(--([a-z]+)-soft\);$/.exec(paint.declares);
      const mixed = /^background: color-mix\(in srgb, var\(--([a-z]+)\) (\d+)%, transparent\);$/.exec(paint.declares);
      const token = soft?.[1] ?? mixed?.[1] ?? "";
      const share = soft ? 0.18 : mixed ? Number(mixed[2]) / 100 : NaN;
      if (TINTS[token] !== row.tint || share !== row.share) failures.push(`${row.selector}: ${paint.declares} is not ${row.tint} at ${row.share}`);
    }
    expect(failures).toEqual([]);
    const weight = (selector: string) => (selector.match(/\./g) ?? []).length;
    expect(weight(".review-diff .fv-line.secret")).toBeGreaterThan(weight(".fv-diff .add"));
    expect(weight(".fv-gutter .fv-line.is-added")).toBeGreaterThan(weight(".fv-line.hit"));
    expect(weight(".fv-gutter .fv-line.is-changed")).toBeGreaterThan(weight(".fv-line.hit"));
  });

  it("draws code on the surfaces legible.ts works its code inks out against", () => {
    const declared: [string, string][] = [
      ["body", "background: var(--bg);"],
      [".fv", "background: var(--bg);"],
      [".md-pre", "background: var(--bg-raised);"],
      [".git-details", "background: var(--bg-raised);"],
      [".edit-diff", "background: var(--bg-raised);"],
      [".modal", "background: var(--bg-overlay);"],
    ];
    for (const [selector, declaration] of declared) expect(withSelector(selector).some((rule) => rule.body.includes(declaration)), `${selector} declares ${declaration}`).toBe(true);
    for (const flavor of flavours) {
      const c = swatches(flavor);
      expect(codeSurfaces(flavor)).toEqual([c.base, c.mantle, themeOf(flavor) === "light" ? "#ffffff" : c.mantle]);
    }
  });

  it("fills the changed words' mark with --ctp-diff-mark of the row's colour, a share a light theme sets apart", () => {
    expect(withSelector(".fv-diff .add .fv-mark").some((rule) => rule.body.includes("background: color-mix(in srgb, var(--green) var(--ctp-diff-mark), transparent);"))).toBe(true);
    expect(withSelector(".fv-diff .del .fv-mark").some((rule) => rule.body.includes("background: color-mix(in srgb, var(--red) var(--ctp-diff-mark), transparent);"))).toBe(true);
    const dark = withSelector(":root").find((rule) => rule.body.includes("--ctp-input: var(--ctp-surface0);"));
    expect(dark?.body).toContain(`--ctp-diff-mark: ${Math.round(MARK_SHARE.dark * 100)}%;`);
    const light = withSelector(':root[data-theme="light"]').find((rule) => rule.body.includes("--ctp-input: #ffffff;"));
    expect(light?.body).toContain(`--ctp-diff-mark: ${Math.round(MARK_SHARE.light * 100)}%;`);
  });

  it("lets a diff row's punctuation wear the row's own ink whole, with no share of opacity over it", () => {
    const punct = rules.find((rule) => rule.selectors.includes(".fv-diff .add .hl-punct") && rule.selectors.includes(".fv-diff .del .hl-punct"));
    expect(punct?.body).toBe("color: inherit;");
  });

  it("declares no code ink itself: the injected sheet carries them", () => {
    expect([...css.matchAll(/--ctp-[a-z0-9]+-code\s*:/g)]).toEqual([]);
  });
});
