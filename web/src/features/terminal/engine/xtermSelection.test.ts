// The selection highlight's tripwire: xterm's DOM renderer paints a selection as full-width rectangles in a
// container of this class, and remuda hides that container so only the per-cell highlight (which stops at the
// text) shows. An xterm upgrade that renames the class would silently bring the blank rows back: this fails then.

import { describe, expect, it } from "vitest";
import css from "../../../styles.css?raw";
import renderer from "../../../../node_modules/@xterm/xterm/src/browser/renderer/dom/DomRenderer.ts?raw";

describe("the hidden selection rectangles", () => {
  it("still names the class xterm's DOM renderer draws them in", () => {
    expect(renderer).toMatch(/SELECTION_CLASS\s*=\s*['"]xterm-selection['"]/);
  });
  it("hides that container inside the terminal mount, and only there", () => {
    expect(css).toMatch(/\.term-mount\s+\.xterm-selection\s*\{[^}]*display:\s*none/);
  });
});
