import { describe, expect, it } from "vitest";
import { clampWidth, dragWidth, keyWidth, PANELS, STEP } from "./panels";

const spec = PANELS.sidebar; // 304, 200..520
const DEFAULT = spec.width;

describe("clampWidth", () => {
  it("keeps a width in the range, in whole pixels, and falls back to the usual one", () => {
    expect(DEFAULT).toBe(304);
    expect(clampWidth(spec, 300.4)).toBe(300);
    expect(clampWidth(spec, 10)).toBe(200);
    expect(clampWidth(spec, 9000)).toBe(520);
    expect(clampWidth(spec, NaN)).toBe(DEFAULT);
    expect(clampWidth(spec, Infinity)).toBe(DEFAULT);
  });
});

describe("dragWidth", () => {
  it("grows a panel whose right edge moves right and one whose left edge moves left", () => {
    expect(dragWidth(spec, DEFAULT, 40, "right")).toBe(DEFAULT + 40);
    expect(dragWidth(spec, DEFAULT, -40, "right")).toBe(DEFAULT - 40);
    expect(dragWidth(PANELS.rail, 300, 40, "left")).toBe(260);
    expect(dragWidth(PANELS.rail, 300, -40, "left")).toBe(340);
    expect(dragWidth(spec, DEFAULT, -500, "right")).toBe(200);
  });
});

describe("keyWidth", () => {
  it("steps with the arrows, more with shift, and jumps with Home, End and Enter", () => {
    expect(keyWidth(spec, DEFAULT, "ArrowRight", false, "right")).toBe(DEFAULT + STEP);
    expect(keyWidth(spec, DEFAULT, "ArrowRight", true, "right")).toBe(DEFAULT + STEP * 4);
    expect(keyWidth(spec, DEFAULT, "ArrowLeft", false, "right")).toBe(DEFAULT - STEP);
    expect(keyWidth(PANELS.rail, 300, "ArrowRight", false, "left")).toBe(300 - STEP);
    expect(keyWidth(spec, DEFAULT, "Home", false, "right")).toBe(200);
    expect(keyWidth(spec, DEFAULT, "End", false, "right")).toBe(520);
    expect(keyWidth(spec, 400, "Enter", false, "right")).toBe(DEFAULT);
    expect(keyWidth(spec, DEFAULT, "a", false, "right")).toBeNull();
    expect(keyWidth(spec, DEFAULT, "Tab", false, "right")).toBeNull();
  });
});

describe("a drawer's top edge", () => {
  const drawer = PANELS.float; // 320, 160..900

  it("grows when dragged up and shrinks when dragged down", () => {
    expect(dragWidth(drawer, 320, -40, "top")).toBe(360);
    expect(dragWidth(drawer, 320, 40, "top")).toBe(280);
    expect(dragWidth(drawer, 320, 2000, "top")).toBe(160);
  });

  it("steps with ↑ and ↓, and leaves ← → alone", () => {
    expect(keyWidth(drawer, 320, "ArrowUp", false, "top")).toBe(320 + STEP);
    expect(keyWidth(drawer, 320, "ArrowDown", true, "top")).toBe(320 - STEP * 4);
    expect(keyWidth(drawer, 320, "ArrowLeft", false, "top")).toBeNull();
    expect(keyWidth(spec, DEFAULT, "ArrowUp", false, "right")).toBeNull();
    expect(keyWidth(drawer, 500, "Enter", false, "top")).toBe(320);
  });
});

describe("PANELS", () => {
  it("has a pref key, a CSS variable and a sane range each", () => {
    for (const p of Object.values(PANELS)) {
      expect(p.key.startsWith("panel.")).toBe(true);
      expect(p.cssVar.startsWith("--")).toBe(true);
      expect(p.min).toBeLessThan(p.width);
      expect(p.width).toBeLessThan(p.max);
    }
  });
});
