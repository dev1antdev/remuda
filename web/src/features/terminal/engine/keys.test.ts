import { describe, expect, it } from "vitest";
import { altArrowAsWord, applyModifier, bracketed, isFindKey } from "./keys";

describe("applyModifier", () => {
  it("leaves everything alone without a modifier", () => {
    expect(applyModifier(null, "a")).toBe("a");
    expect(applyModifier(null, "\x1b[A")).toBe("\x1b[A");
  });
  it("encodes a printable character under Ctrl or Alt", () => {
    expect(applyModifier("ctrl", "a")).toBe("\x01");
    expect(applyModifier("ctrl", "C")).toBe("\x03");
    expect(applyModifier("alt", "a")).toBe("\x1ba");
  });
  it("encodes an arrow as the modified CSI form, whatever the cursor mode", () => {
    expect(applyModifier("ctrl", "\x1b[A")).toBe("\x1b[1;5A");
    expect(applyModifier("alt", "\x1bOB")).toBe("\x1b[1;3B");
  });
  it("passes anything else through", () => {
    expect(applyModifier("ctrl", "\r")).toBe("\r");
    expect(applyModifier("alt", "ab")).toBe("ab");
  });
});

describe("altArrowAsWord", () => {
  it("sends Alt+Left/Right as ESC b / ESC f on a Mac, Ctrl+Left/Right elsewhere", () => {
    expect(altArrowAsWord("\x1b[1;3D", true)).toBe("\x1bb");
    expect(altArrowAsWord("\x1b[1;3C", true)).toBe("\x1bf");
    expect(altArrowAsWord("\x1b[1;3D", false)).toBe("\x1b[1;5D");
    expect(altArrowAsWord("\x1b[1;3C", false)).toBe("\x1b[1;5C");
  });

  it("covers the key bar's Alt with an arrow, in normal and application-cursor mode", () => {
    expect(altArrowAsWord(applyModifier("alt", "\x1b[D"), true)).toBe("\x1bb");
    expect(altArrowAsWord(applyModifier("alt", "\x1bOC"), true)).toBe("\x1bf");
    expect(altArrowAsWord(applyModifier("alt", "\x1b[D"), false)).toBe("\x1b[1;5D");
    expect(altArrowAsWord(applyModifier("ctrl", "\x1b[D"), true)).toBe("\x1b[1;5D");
  });

  it("passes every other sequence through unchanged, on a Mac and elsewhere", () => {
    const others = ["\x1b[1;3A", "\x1b[1;3B", "\x1b[1;4D", "\x1b[1;5D", "\x1b[1;7C", "\x1b[D", "\x1bOC", "\x1bb", "", "x\x1b[1;3D", "\x1b[1;3Dx"];
    for (const mac of [true, false]) for (const seq of others) expect(altArrowAsWord(seq, mac)).toBe(seq);
  });
});

describe("isFindKey", () => {
  const key = (over: Partial<{ code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }>) => ({ code: "KeyF", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...over });
  it("is ⌘F on a Mac, never with Shift or Alt", () => {
    expect(isFindKey(key({ metaKey: true }), true)).toBe(true);
    expect(isFindKey(key({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isFindKey(key({ ctrlKey: true, shiftKey: true }), true)).toBe(false);
  });
  it("is Ctrl+Shift+F elsewhere, leaving Ctrl+F to the shell", () => {
    expect(isFindKey(key({ ctrlKey: true, shiftKey: true }), false)).toBe(true);
    expect(isFindKey(key({ ctrlKey: true }), false)).toBe(false);
    expect(isFindKey(key({ ctrlKey: true, shiftKey: true, altKey: true }), false)).toBe(false);
    expect(isFindKey(key({ code: "KeyG", ctrlKey: true, shiftKey: true }), false)).toBe(false);
  });
});

describe("bracketed", () => {
  it("wraps a paste the way xterm would, line breaks as CR", () => {
    expect(bracketed("a\r\nb\nc")).toBe("\x1b[200~a\rb\rc\x1b[201~");
  });
});

describe("a one-shot Ctrl is xterm's table", () => {
  it("folds a letter and keeps the seven characters of the table", () => {
    expect(applyModifier("ctrl", "c")).toBe("\x03");
    expect(applyModifier("ctrl", "@")).toBe("\x00");
    expect(applyModifier("ctrl", "?")).toBe("\x7f");
  });
  it("passes anything else through: Ctrl+- is not Enter, Ctrl+3 not XOFF", () => {
    for (const key of ["-", "$", "3", "1", " ", ".", "/"]) expect(applyModifier("ctrl", key)).toBe(key);
  });
});
