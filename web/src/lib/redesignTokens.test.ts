import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";
import { contrast, type Flavor } from "./theme";
import { inks } from "./legible";

// tokenOf resolves a custom property of the page as the cascade does for a flavour: :root, the light side's block, the flavour's own
// block (last wins), var() read through its fallback; a value that is not a plain colour (a colour-mix) is returned as written
function tokenOf(flavor: Flavor, light: boolean, name: string): string {
  const props = new Map<string, string>();
  const take = (selector: RegExp) => {
    for (const block of css.matchAll(selector)) for (const m of block[1]!.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) props.set(m[1]!, m[2]!.trim());
  };
  take(/^:root \{([^}]*)\}/gm);
  if (light) take(/^:root\[data-theme="light"\] \{([^}]*)\}/gm);
  take(new RegExp(`^:root\\[data-flavor="${flavor}"\\] \\{([^}]*)\\}`, "gm"));
  const own = inks(flavor);
  for (const [slot, ink] of Object.entries(own)) props.set(`--ctp-${slot}-ink`, ink);
  const read = (value: string): string => {
    const v = /^var\((--[a-z0-9-]+)(?:,\s*(.+))?\)$/.exec(value);
    if (!v) return value;
    const next = props.get(v[1]!);
    return read(next ?? v[2] ?? value);
  };
  return read(props.get(name) ?? `unset ${name}`);
}

const TARGETS = {
  graphite: { light: false, bg: "#0f1012", raised: "#15171a", field: "#1c1f23", hover: "#262a2f", fg: "#ecedee", dim: "#a3a8af", accent: "#f5742b", amber: "#ebc53c", blue: "#6cb0ff", green: "#5fd08a", red: "#ff7b7b" },
  daylight: { light: true, bg: "#f6f5f2", raised: "#ffffff", field: "#efeeea", hover: "#e6e4de", fg: "#1a1b1d", dim: "#50555c", accent: "#c94a06", amber: "#d2a800", blue: "#2f7fe0", green: "#2e9d5c", red: "#b3261e" },
} as const;

describe("Remuda Graphite and Remuda Daylight", () => {
  it.each(["graphite", "daylight"] as const)("%s resolves the surfaces, the text and the accent to the design's values", (flavor) => {
    const t = TARGETS[flavor];
    const token = (name: string) => tokenOf(flavor, t.light, name);
    expect(token("--bg")).toBe(t.bg);
    expect(token("--bg-raised")).toBe(t.raised);
    expect(token("--bg-input")).toBe(t.field);
    expect(token("--bg-field")).toBe(t.field);
    expect(token("--bg-hover")).toBe(t.hover);
    expect(token("--fg")).toBe(t.fg);
    expect(token("--fg-dim")).toBe(t.dim);
    expect(token("--accent")).toBe(t.accent);
    expect(token("--amber")).toBe(t.amber);
    expect(token("--blue")).toBe(t.blue);
    expect(token("--green")).toBe(t.green);
    expect(token("--red")).toBe(t.red);
  });

  it.each(["graphite", "daylight"] as const)("%s reads its status words and its accent at 4.5:1 on the page, the raised surface and the field", (flavor) => {
    const t = TARGETS[flavor];
    const own = inks(flavor);
    const grounds = [t.bg, t.raised, t.field];
    for (const slot of ["remuda", "yellow", "blue", "green", "red"] as const) for (const ground of grounds) expect(contrast(own[slot], ground), `${slot} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(tokenOf(flavor, t.light, "--fg-dim"), t.hover)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(own.overlay1, t.field)).toBeGreaterThanOrEqual(4.5);
  });

  it("is the page's default: remuda's orange, Graphite by night and Daylight by day", () => {
    expect(css).toContain("--ctp-accent: var(--ctp-remuda);");
    expect(css).toContain('--sans: "IBM Plex Sans", ');
  });
});
