import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";

// sheet is the stylesheet without its comments, so a rule's text is its declarations alone
const sheet = css.replace(/\/\*[\s\S]*?\*\//g, "");

type Rule = { selector: string; body: string };

// leafRules are every rule's selector and body, one level of braces deep (a media block's rules included)
function leafRules(source: string): Rule[] {
  const rules: Rule[] = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) rules.push({ selector: match[1]!.trim(), body: match[2]! });
  return rules;
}

// rulesOf are the leaf rules whose selector list names the given selector whole
function rulesOf(selector: string): Rule[] {
  return leafRules(sheet).filter((rule) => rule.selector.split(",").map((name) => name.trim()).includes(selector));
}

// declarations are the name and value of every property in a body
function declarations(body: string): [string, string][] {
  return [...body.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]);
}

// values are the values of one property across the rules of one selector
function valuesOf(selector: string, property: string): string[] {
  return rulesOf(selector).flatMap((rule) => declarations(rule.body).filter(([name]) => name === property).map(([, value]) => value));
}

// blockOf is the text inside the braces of the block that starts at the open brace index
function blockOf(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error("unclosed block");
}

// mediaBlocks are the inner text of every block with the given at-rule prefix
function mediaBlocks(prefix: string): string[] {
  const blocks: string[] = [];
  for (let at = sheet.indexOf(`${prefix} {`); at !== -1; at = sheet.indexOf(`${prefix} {`, at + 1)) blocks.push(blockOf(sheet, at + prefix.length + 1));
  return blocks;
}

// keyframesOf is the inner text of a named keyframes block
function keyframesOf(name: string): string {
  const at = sheet.indexOf(`@keyframes ${name} {`);
  expect(at, `no @keyframes ${name}`).not.toBe(-1);
  return blockOf(sheet, at + `@keyframes ${name} `.length);
}

// splitTopLevel cuts a comma list outside parentheses
function splitTopLevel(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") depth--;
    else if (value[i] === "," && depth === 0) {
      parts.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

const TOKENS = ["var(--press)", "var(--fast)", "var(--base)", "var(--slow)"];
const PROPERTIES = ["opacity", "transform", "translate", "scale", "background", "background-color", "color", "border-color", "outline-color", "box-shadow", "filter"];
const LOOPS = ["spin", "pulse", "shimmer"];
const ENTRIES = ["pop", "pop-in", "rise", "fade-in", "toast-in"];

describe("the motion tokens", () => {
  it("declares the four durations and the ease on the root, and no other motion token", () => {
    const root = /:root\s*\{([^}]*)\}/.exec(sheet)?.[1] ?? "";
    for (const token of ["--ease: cubic-bezier(0.23, 1, 0.32, 1);", "--press: 100ms;", "--fast: 120ms;", "--base: 180ms;", "--slow: 220ms;"]) expect(root).toContain(token);
    const declared = [...new Set([...sheet.matchAll(/--(ease|press|fast|base|slow)\s*:/g)].map((match) => match[1]))].sort();
    expect(declared).toEqual(["base", "ease", "fast", "press", "slow"]);
  });
});

describe("the transitions", () => {
  it("animate only paint and composite properties and take every duration from a token", () => {
    const bad: string[] = [];
    for (const match of sheet.matchAll(/(?:^|[;{\s])transition:\s*([^;}]+);/g)) {
      const value = match[1]!.trim();
      for (const part of splitTopLevel(value)) {
        const property = part.split(/\s+/)[0]!;
        if (!PROPERTIES.includes(property)) bad.push(`${value} (property ${property})`);
        if (!TOKENS.some((token) => part.includes(token))) bad.push(`${value} (no motion token)`);
        if (/\d(\.\d+)?(ms|s)\b/.test(part)) bad.push(`${value} (literal duration)`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("give a press its own quick transform and keep the rest of the hover at --fast", () => {
    for (const selector of [".icon-btn", ".btn", ".split-arrow", ".keybar .key"]) {
      const transitions = valuesOf(selector, "transition");
      expect(transitions.some((value) => value.includes("transform var(--press)")), `${selector}`).toBe(true);
      expect(transitions.some((value) => /(background|background-color|color|border-color|filter|opacity) var\(--fast\)/.test(value)), `${selector}`).toBe(true);
    }
  });

  it("turn a disclosure's chevron at --base", () => {
    for (const selector of [".chevron", ".chat-denied-toggle .icon", ".tool-chevron"]) {
      expect(valuesOf(selector, "transition").some((value) => value.includes("transform var(--base)")), `${selector}`).toBe(true);
    }
  });

  it("slide the phone's drawer at --slow", () => {
    expect(valuesOf(".sidebar", "transition").some((value) => value.includes("transform var(--slow)"))).toBe(true);
  });
});

describe("the animations", () => {
  it("loop only for something under way and otherwise take a motion token, turn-hit's hold alone", () => {
    const bad: string[] = [];
    for (const match of sheet.matchAll(/(?:^|[;{\s])animation:\s*([^;}]+);/g)) {
      const value = match[1]!.trim();
      if (value === "none" || value === "none !important") continue;
      const name = value.split(/\s+/)[0]!;
      if (value.includes("infinite")) {
        if (!LOOPS.includes(name)) bad.push(`${value} (loop for ${name})`);
        continue;
      }
      if (value === "turn-hit 2.6s var(--ease)") continue;
      if (!ENTRIES.includes(name)) bad.push(`${value} (finite animation for ${name})`);
      if (!TOKENS.some((token) => value.includes(token))) bad.push(`${value} (no motion token)`);
    }
    expect(bad).toEqual([]);
  });

  it("enter a toast at --slow, a menu or popover or tip at --fast and a dialog at --base", () => {
    expect(valuesOf(".toast", "animation")).toContain("toast-in var(--slow) var(--ease)");
    for (const selector of [".menu", ".popover", ".tip"]) expect(valuesOf(selector, "animation"), selector).toContain("pop var(--fast) var(--ease)");
    expect(valuesOf(".modal", "animation")).toContain("rise var(--base) var(--ease)");
  });

  it("move only opacity and transform in their entry keyframes", () => {
    for (const name of ENTRIES) {
      const frames = keyframesOf(name);
      for (const [, body] of frames.matchAll(/\{([^{}]*)\}/g)) {
        for (const [property] of declarations(body!)) expect(["opacity", "transform", "translate"], `${name}: ${property}`).toContain(property);
      }
    }
  });
});

describe("the folder's working icon", () => {
  it("wears a still accent ring and no glow loop", () => {
    expect(sheet).not.toContain("icon-glow");
    const bodies = rulesOf(".ws-folder-head.is-working .folder-icon").map((rule) => rule.body);
    expect(bodies.some((body) => body.includes("box-shadow: 0 0 0 1px var(--accent-ring);"))).toBe(true);
    for (const body of bodies) expect(body).not.toContain("animation");
  });
});

describe("prefers-reduced-motion", () => {
  const blocks = mediaBlocks("@media (prefers-reduced-motion: reduce)");

  it("stills every transition and finishes every animation after one turn", () => {
    const global = blocks.find((block) => /\*\s*,\s*\*::before\s*,\s*\*::after\s*\{/.test(block));
    expect(global).toBeDefined();
    const body = /\*\s*,\s*\*::before\s*,\s*\*::after\s*\{([^}]*)\}/.exec(global!)?.[1] ?? "";
    for (const declaration of ["animation-duration: 0.01ms !important;", "animation-iteration-count: 1 !important;", "transition-duration: 0.01ms !important;"]) expect(body).toContain(declaration);
  });

  it("holds a found turn as a still ring and a shimmer as a quiet fill", () => {
    expect(blocks.some((block) => block.includes(".turn.turn-hit") && block.includes("animation: none") && block.includes("var(--accent-ring)"))).toBe(true);
    expect(blocks.some((block) => block.includes(".git-loading-bar") && block.includes("animation: none"))).toBe(true);
  });
});
