import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";
import { inks, mix, TINTED_ROWS } from "./legible";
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

// the grounds under a Needs-you row's words: the block at rest (amber 9 % over the sidebar), cleared to the sidebar's
// surface under the pointer, and the selected row's own well
const onNeedsYou = (s: ReturnType<typeof surfaces>) => [s.needs(s.raised), s.raised, s.input];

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
  { component: "context chip", selector: ".radar-ctx", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "cache chip", selector: ".radar-cache", declares: ["color: var(--fg-dim);", "background: var(--bg-input);", "box-shadow: inset 0 0 0 1px var(--line);"], ink: "dim", grounds: (s) => [s.input] },
  { component: "amber context chip", selector: ".radar-ctx.is-amber", declares: ["color: var(--amber-ink);"], ink: "yellow", grounds: (s) => [s.input] },
  { component: "red context chip", selector: ".radar-ctx.is-red", declares: ["color: var(--red-ink);"], ink: "red", grounds: (s) => [s.input] },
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
  { component: "workspace age", selector: ".ws-age", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.input, s.hover(s.raised)] },
  { component: "card metadata", selector: ".ws-sub", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.input, s.hover(s.raised)] },
  { component: "pinned place", selector: ".agent-line-where", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.raised, s.input, s.hover(s.raised)] },
  { component: "needs-you block", selector: ".sidebar-group.needs-you", declares: ["background: color-mix(in srgb, var(--amber) 9%, transparent);"] },
  { component: "needs-you row hover", selector: ".inbox-row:hover", declares: ["background: var(--bg-raised);"] },
  { component: "needs-you machine", selector: ".inbox-machine", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: onNeedsYou },
  { component: "needs-you reason", selector: ".inbox-why", declares: ["color: var(--amber-ink);"], ink: "yellow", grounds: onNeedsYou },
  { component: "needs-you note reason", selector: ".inbox-row.is-note .inbox-why", declares: ["color: var(--red-ink);"], ink: "red", grounds: onNeedsYou },
  { component: "needs-you request", selector: ".inbox-ask", declares: ["color: var(--fg);"], ink: "text", grounds: onNeedsYou },
  { component: "selected agent line", selector: ".ws-agent-line.on", declares: ["background: var(--bg-input);"] },
  {
    component: "selected git row edge",
    selector: ".git-row.on",
    declares: ["background: var(--bg-active);", "box-shadow: inset 3px 0 0 var(--accent-ink);"],
    ink: "accent",
    grounds: (s) => [s.activeBg],
    floor: 3,
    perAccent: true,
  },
  { component: "linkish", selector: ".linkish", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised, s.input] },
  { component: "key bar key", selector: ".keybar .key", declares: ["color: var(--fg);", "background: var(--bg-quiet);"], ink: "text", grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)] },
  { component: "key bar second row", selector: ".keybar-row2 .key", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.quiet(s.raised), s.hover(s.raised)] },
  { component: "held key", selector: ".keybar .key.kb-on", declares: ["color: var(--accent-ink);", "background: var(--accent-soft);"], ink: "accent", grounds: (s, accent) => [s.soft(accent, s.raised)], perAccent: true },
  { component: "turn forward", selector: ".turn-forward", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised, s.hover(s.base), s.hover(s.raised)] },
  { component: "ignored file name", selector: ".tree-row.is-ignored .tree-name", declares: ["color: var(--fg-dim);"], ink: "dim", grounds: (s) => [s.base, s.raised] },
  { component: "needs-you badge", selector: ".sidebar-group-head.is-needs .badge", declares: ["color: var(--amber-ink);", "background: color-mix(in srgb, var(--amber) 18%, var(--bg-raised));"], ink: "yellow", grounds: (s) => [s.soft("yellow", s.raised)] },
  { component: "high severity chip", selector: ".sev-high .review-opinion-sev", declares: ["color: var(--red-ink);", "background: color-mix(in srgb, var(--red) 18%, var(--bg-raised));"], ink: "red", grounds: (s) => [s.soft("red", s.raised)] },
  { component: "medium severity chip", selector: ".sev-medium .review-opinion-sev", declares: ["color: var(--amber-ink);", "background: color-mix(in srgb, var(--amber) 18%, var(--bg-raised));"], ink: "yellow", grounds: (s) => [s.soft("yellow", s.raised)] },
  { component: "markdown link", selector: ".md a", declares: ["color: var(--blue-ink);"], ink: "blue", grounds: (s) => [s.base, s.raised] },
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
    const lifted = new Set(TINTED_ROWS.map((row) => row.selector));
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
    const guarded = [".usage-pill-cost", ".tool-target", ".fv-path", ".review-dir", ".git-file-dir", ".fp-dir", ".ws-age", ".ws-sub", ".agent-line-where", ".inbox-machine", ".radar-ctx", ".radar-cache", ".risk-chip", ".pr-state.is-dim"];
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
