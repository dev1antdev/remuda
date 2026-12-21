// Legible colours, worked out once per theme and kept as a small stylesheet (app/theme.ts puts it on the page before
// the first render): the readable inks of the fourteen accent slots, the dim text and the faint text, the code inks of the syntax
// colours, and the colours of the tinted code rows. A theme ink: when a status colour or the accent falls under
// INK_FLOOR on its grounds (the page's base and raised surfaces, a field's well, a hover tint, its own soft fill) it
// is moved toward black on a light theme and white on a dark one in twentieths, just enough; the dim and the faint
// text are moved toward the theme's text the same way. A code ink is a syntax slot moved toward black or white until it reads at
// CODE_TARGET on every surface code sits on; a tinted code row's own ink, its tokens and the changed words' mark are
// moved the same way on what is really behind them.

import type { TokenKind } from "./highlight";
import { ACCENTS, type Accent, type Swatches } from "./themes/palette";
import { contrast, swatches, themeOf, type Channels, type Flavor, type Theme } from "./theme";

// INK_FLOOR is the ratio a word of a status, the accent or the dim text keeps against every ground it sits on
export const INK_FLOOR = 4.5;
// CODE_TARGET is what the code's colours are worked out to: the floor and a hundredth, room for the browser's own
// rounding of a composed layer; the probe holds the page to INK_FLOOR itself
export const CODE_TARGET = INK_FLOOR + 0.01;

type Slot = keyof Swatches;

// TOKEN_SLOTS is the swatch each token kind wears, as styles.css's .hl-* rules give them
export const TOKEN_SLOTS = {
  comment: "overlay1",
  string: "green",
  number: "peach",
  constant: "peach",
  keyword: "mauve",
  builtin: "red",
  type: "yellow",
  function: "blue",
  operator: "sky",
  punct: "overlay2",
  tag: "blue",
  attr: "yellow",
  key: "lavender",
} as const satisfies Record<Exclude<TokenKind, "plain">, Slot>;
// CodeSlot is a palette slot a token kind wears
export type CodeSlot = (typeof TOKEN_SLOTS)[keyof typeof TOKEN_SLOTS];

// MARK_SHARE is the share of the row's colour styles.css fills the changed words' mark with (--ctp-diff-mark)
export const MARK_SHARE = { dark: 0.28, light: 0.5 } as const satisfies Record<Theme, number>;

// CodeRow is one kind of tinted row that carries code: its selector, the tint styles.css fills it with and at what
// share, the row's own ink (null: the page's text) and the colour of its changed words' mark (null: no mark)
export type CodeRow = { selector: string; tint: Slot; share: number; ink: Slot | null; mark: Slot | null };

// CODE_ROWS are the tinted rows with code in them: a diff's added and removed lines, a secret-flagged line and its
// added form, a jump-to-line row, the file viewer's changed lines
export const CODE_ROWS: CodeRow[] = [
  { selector: ".fv-diff .add", tint: "green", share: 0.18, ink: "green", mark: "green" },
  { selector: ".fv-diff .del", tint: "red", share: 0.18, ink: "red", mark: "red" },
  { selector: ".review-diff .fv-line.secret", tint: "yellow", share: 0.18, ink: null, mark: null },
  { selector: ".review-diff .fv-line.secret.add", tint: "yellow", share: 0.18, ink: "green", mark: "green" },
  { selector: ".fv-line.hit", tint: "yellow", share: 0.18, ink: null, mark: null },
  { selector: ".fv-gutter .fv-line.is-added", tint: "green", share: 0.14, ink: null, mark: null },
  { selector: ".fv-gutter .fv-line.is-changed", tint: "yellow", share: 0.14, ink: null, mark: null },
];

// HOVER is the share styles.css mixes the ink in at for --bg-quiet-hover: the strongest of the translucent fills
const HOVER = 0.12;

const rgbOf = (hex: string): Channels => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const hexOf = (rgb: readonly number[]): string => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

// layer is `share` of top drawn over under, unrounded, as a browser composes a translucent colour over what is behind it
export const layer = (top: string, under: string | Channels, share: number): Channels => {
  const a = rgbOf(top);
  const b = typeof under === "string" ? rgbOf(under) : under;
  return [a[0] * share + b[0] * (1 - share), a[1] * share + b[1] * (1 - share), a[2] * share + b[2] * (1 - share)];
};

// mix is `share` of top over under in a six-digit hex, as color-mix in srgb draws a translucent colour over what is behind it
export const mix = (top: string, under: string, share: number): string => hexOf(layer(top, under, share));

// towardOf is where the colours of a theme move to read: black on a light theme, white on a dark one
const towardOf = (flavor: Flavor): string => (themeOf(flavor) === "light" ? "#000000" : "#ffffff");

// readable is fg moved toward `toward` in twentieths until it reads at floor on every ground, fg itself when it
// already does
export function readable(fg: string, grounds: readonly (string | Channels)[], toward: string, floor = INK_FLOOR): string {
  const reads = (colour: string) => grounds.every((ground) => contrast(colour, ground) >= floor);
  if (reads(fg)) return fg;
  let lifted = fg;
  for (let step = 1; step <= 20 && !reads(lifted); step++) lifted = mix(toward, fg, step / 20);
  return lifted;
}

// fieldOf is a field's well: surface0 on a dark theme and on Remuda Daylight, white on the other light themes
const fieldOf = (flavor: Flavor): string => (themeOf(flavor) === "light" && flavor !== "daylight" ? "#ffffff" : swatches(flavor).surface0);

// faintGrounds is what the faint text sits on: the base, the raised surface and a field's well (white on a light
// theme, surface0 on a dark one and on Remuda Daylight). A hover tint is left out on purpose: the faint ink is the quietest text there is, and
// held to a tint too it would read as loud as the dim one
export function faintGrounds(flavor: Flavor): string[] {
  const c = swatches(flavor);
  return [c.base, c.mantle, fieldOf(flavor)];
}

// inkGrounds is what a colour of the theme sits on in styles.css: the base, the raised surface, a field's well (white
// on a light theme, surface0 on a dark one), a hover tint of the ink over the first two, and with a slot its own soft
// fill over the base and the raised surface
export function inkGrounds(flavor: Flavor, slot?: Accent): string[] {
  const c = swatches(flavor);
  const grounds = [...faintGrounds(flavor), mix(c.text, c.base, HOVER), mix(c.text, c.mantle, HOVER)];
  if (slot) grounds.push(mix(c[slot], c.base, 0.18), mix(c[slot], c.mantle, 0.18));
  return grounds;
}

// inks are the readable ink of every accent slot, of the dim text (subtext0) and of the faint text (overlay1) for one
// theme: toward black on a light theme, white on a dark one; the dim and faint text move toward the theme's own text
export function inks(flavor: Flavor): Record<Accent | "subtext0" | "overlay1", string> {
  const c = swatches(flavor);
  const out = {} as Record<Accent | "subtext0" | "overlay1", string>;
  for (const slot of ACCENTS) out[slot] = readable(c[slot], inkGrounds(flavor, slot), towardOf(flavor));
  out.subtext0 = readable(c.subtext0, inkGrounds(flavor), c.text);
  out.overlay1 = readable(c.overlay1, faintGrounds(flavor), c.text);
  return out;
}

// inkRules is the theme's one rule of inks: --ctp-<slot>-ink for every accent slot, --ctp-subtext0-ink and
// --ctp-overlay1-ink
export function inkRules(flavor: Flavor): string {
  const all = inks(flavor);
  const properties = [...ACCENTS, "subtext0" as const, "overlay1" as const].map((slot) => `--ctp-${slot}-ink: ${all[slot]};`);
  return `:root[data-flavor="${flavor}"] { ${properties.join(" ")} }`;
}

// codeSurfaces is what a code surface is drawn on: the base, the mantle, the overlay (white on a light theme, the
// mantle on a dark one)
export function codeSurfaces(flavor: Flavor): string[] {
  const c = swatches(flavor);
  return [c.base, c.mantle, themeOf(flavor) === "light" ? "#ffffff" : c.mantle];
}

// codeInks is every code slot's colour moved toward black (light) / white (dark) in twentieths until it reads at
// CODE_TARGET on every code surface
export function codeInks(flavor: Flavor): Record<CodeSlot, string> {
  const c = swatches(flavor);
  const grounds = codeSurfaces(flavor);
  const toward = towardOf(flavor);
  const out = {} as Record<CodeSlot, string>;
  for (const slot of Object.values(TOKEN_SLOTS)) if (!(slot in out)) out[slot] = readable(c[slot], grounds, toward, CODE_TARGET);
  return out;
}

// codeRules is the theme's one rule of code inks: --ctp-<slot>-code for every slot the syntax colours wear
export function codeRules(flavor: Flavor): string {
  const all = codeInks(flavor);
  const slots: CodeSlot[] = [...new Set(Object.values(TOKEN_SLOTS))];
  return `:root[data-flavor="${flavor}"] { ${slots.map((slot) => `--ctp-${slot}-code: ${all[slot]};`).join(" ")} }`;
}

// rowGrounds is a code row's tint over every code surface, unrounded as the browser draws it
export function rowGrounds(flavor: Flavor, row: CodeRow): Channels[] {
  const c = swatches(flavor);
  return codeSurfaces(flavor).map((surface) => layer(c[row.tint], surface, row.share));
}

// markGrounds is the changed words' mark over the row's ground, unrounded; empty for a row with no mark
export function markGrounds(flavor: Flavor, row: CodeRow): Channels[] {
  if (!row.mark) return [];
  const c = swatches(flavor);
  const share = MARK_SHARE[themeOf(flavor)];
  return rowGrounds(flavor, row).map((ground) => layer(c[row.mark!], ground, share));
}

// legibleRules is the stylesheet a theme needs for its tinted code rows: the row's own ink and every syntax colour on
// the row's fill and inside its changed words' mark, each moved toward black (light) / white (dark) in twentieths
// until it reads at CODE_TARGET on what is really behind it. A rule for every row, level and kind, moved or not, so a
// row nested in another (a secret added line inside an added one) always outweighs the outer row's.
export function legibleRules(flavor: Flavor): string {
  const c = swatches(flavor);
  const toward = towardOf(flavor);
  const code = codeInks(flavor);
  const kinds = Object.keys(TOKEN_SLOTS) as Exclude<TokenKind, "plain">[];
  const rules: string[] = [];
  for (const row of CODE_ROWS) {
    const grounds = rowGrounds(flavor, row);
    const ink = readable(row.ink ? c[row.ink] : c.text, grounds, toward, CODE_TARGET);
    const drawn = {} as Record<Exclude<TokenKind, "plain">, string>;
    for (const kind of kinds) drawn[kind] = readable(kind === "punct" && row.ink ? ink : code[TOKEN_SLOTS[kind]], grounds, toward, CODE_TARGET);
    rules.push(`${row.selector} { color: ${ink}; }`);
    for (const kind of kinds) rules.push(`${row.selector} .hl-${kind} { color: ${drawn[kind]}; }`);
    if (!row.mark) continue;
    const marks = markGrounds(flavor, row);
    rules.push(`${row.selector} .fv-mark { color: ${readable(ink, marks, toward, CODE_TARGET)}; }`);
    for (const kind of kinds) rules.push(`${row.selector} .fv-mark .hl-${kind} { color: ${readable(drawn[kind], marks, toward, CODE_TARGET)}; }`);
  }
  return rules.join("\n");
}

// legibleCache keeps each theme's stylesheet once worked out
const legibleCache = new Map<Flavor, string>();
// legibleFor is what the theme's style element carries: its inks first, then its code inks, then the rules of its
// tinted code rows
export function legibleFor(flavor: Flavor): string {
  let rules = legibleCache.get(flavor);
  if (rules === undefined) legibleCache.set(flavor, (rules = [inkRules(flavor), codeRules(flavor), legibleRules(flavor)].join("\n")));
  return rules;
}
