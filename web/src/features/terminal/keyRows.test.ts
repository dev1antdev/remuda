import { describe, expect, it } from "vitest";
import { edgeCue, KEY_ROWS, type Key } from "./keyRows";

const keys = KEY_ROWS.flatMap((row) => row.flatMap((group) => group.keys));

const seq = (s: string) => `seq:${JSON.stringify(s)}`;
const wire = (k: Key): string => ("seq" in k ? seq(k.seq) : "arrow" in k ? `arrow:${k.arrow}` : "cur" in k ? `cur:${k.cur}` : "mod" in k ? `mod:${k.mod}` : "find");

describe("the key bar's keys", () => {
  it("are the same 26 keys with the same sequences as before, each once", () => {
    expect(keys.map((k) => [k.id, wire(k)])).toEqual([
      ["Esc", seq("\x1b")],
      ["Tab", seq("\t")],
      ["Ctrl", "mod:ctrl"],
      ["^C", seq("\x03")],
      ["Left", "arrow:D"],
      ["Up", "arrow:A"],
      ["Down", "arrow:B"],
      ["Right", "arrow:C"],
      ["Enter", seq("\r")],
      ["Alt", "mod:alt"],
      ["Shift+Tab", seq("\x1b[Z")],
      ["Newline", seq("\x1b\r")],
      ["Home", "cur:H"],
      ["End", "cur:F"],
      ["PgUp", seq("\x1b[5~")],
      ["PgDn", seq("\x1b[6~")],
      ["Backspace", seq("\x7f")],
      ["Del", seq("\x1b[3~")],
      ["^D", seq("\x04")],
      ["^Z", seq("\x1a")],
      ["^L", seq("\x0c")],
      ["^U", seq("\x15")],
      ["^R", seq("\x12")],
      ["^A", seq("\x01")],
      ["^E", seq("\x05")],
      ["Find", "find"],
    ]);
  });

  it("put the essentials first in row 1, and name nine groups", () => {
    expect(KEY_ROWS[0]!.flatMap((g) => g.keys).map((k) => k.id)).toEqual(["Esc", "Tab", "Ctrl", "^C", "Left", "Up", "Down", "Right", "Enter"]);
    expect(KEY_ROWS.flat()).toHaveLength(9);
    for (const group of KEY_ROWS.flat()) {
      expect(group.name.length).toBeGreaterThan(0);
      expect(group.keys.length).toBeGreaterThan(0);
    }
  });
});

describe("edgeCue", () => {
  it("names each end that holds more keys, with a pixel of tolerance", () => {
    expect(edgeCue(0, 300, 400)).toBe("");
    expect(edgeCue(0, 500, 300)).toBe("end");
    expect(edgeCue(100, 500, 300)).toBe("start end");
    expect(edgeCue(200, 500, 300)).toBe("start");
    expect(edgeCue(1, 500, 300)).toBe("end");
    expect(edgeCue(199, 500, 300)).toBe("start");
    expect(edgeCue(0, 301, 300)).toBe("");
  });
});
