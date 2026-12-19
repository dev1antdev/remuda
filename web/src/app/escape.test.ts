import { describe, expect, it } from "vitest";
import { escapeIsFree, fullKeyTakes, fullKeyWords, isFullKey, overlayOpen, type EscapePress, type FullKeyPress } from "./escape";

const press = (over: Partial<EscapePress> = {}): EscapePress => ({ key: "Escape", defaultPrevented: false, target: { closest: () => null }, ...over });
const inside = (...parts: string[]) => ({ closest: (selector: string) => (parts.some((part) => selector.includes(part)) ? {} : null) });
const closed = { dialog: null, panel: null, confirm: null, file: null };

describe("escapeIsFree", () => {
  it("is an Escape on the page itself with nothing open over it", () => {
    expect(escapeIsFree(press(), false)).toBe(true);
    expect(escapeIsFree(press({ target: null }), false)).toBe(true);
    expect(escapeIsFree(press({ key: "Enter" }), false)).toBe(false);
  });
  it("leaves the Esc a menu used to close itself: Radix marks it with preventDefault, and its focus is in the menu", () => {
    expect(escapeIsFree(press({ defaultPrevented: true }), false)).toBe(false);
    expect(escapeIsFree(press({ target: inside("[role=menu]") }), false)).toBe(false);
  });
  it("leaves a field, the terminal, a dialog, the file viewer and a select their own Esc", () => {
    for (const where of ["textarea", "input", ".xterm", ".modal-scrim", ".fv-scrim", ".sel-pop"]) expect(escapeIsFree(press({ target: inside(where) }), false), where).toBe(false);
    expect(escapeIsFree(press(), true)).toBe(false);
  });
});

describe("overlayOpen", () => {
  it("counts the confirm and the file viewer, not only a dialog or a panel; a menu takes its own Esc", () => {
    expect(overlayOpen(closed)).toBe(false);
    for (const key of ["dialog", "panel", "confirm", "file"] as const) expect(overlayOpen({ ...closed, [key]: {} }), key).toBe(true);
  });
});

const chord = (over: Partial<FullKeyPress> = {}): FullKeyPress => ({ code: "Enter", key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, target: { closest: () => null }, ...over });

describe("the full-screen chord", () => {
  it("is ⌘⇧↵ on a Mac and Ctrl+Shift+↵ elsewhere, on the main Enter or the keypad's", () => {
    expect(isFullKey(chord({ metaKey: true }), true)).toBe(true);
    expect(isFullKey(chord({ metaKey: true, code: "NumpadEnter" }), true)).toBe(true);
    expect(isFullKey(chord({ ctrlKey: true }), false)).toBe(true);
    expect(isFullKey(chord({ ctrlKey: true, code: "NumpadEnter" }), false)).toBe(true);
  });
  it("refuses another chord or a composition, and is still the page's over the terminal or a field", () => {
    expect(isFullKey(chord({ shiftKey: false, metaKey: true }), true)).toBe(false);
    expect(isFullKey(chord({ shiftKey: false }), false)).toBe(false);
    expect(isFullKey(chord({ ctrlKey: true }), true)).toBe(false);
    expect(isFullKey(chord({ metaKey: true }), false)).toBe(false);
    expect(isFullKey(chord({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isFullKey(chord({ metaKey: true, ctrlKey: true }), true)).toBe(false);
    expect(isFullKey(chord({ metaKey: true, isComposing: true }), true)).toBe(false);
    expect(isFullKey(chord({ metaKey: true, target: inside(".xterm") }), true)).toBe(true);
    expect(isFullKey(chord({ ctrlKey: true, target: inside("textarea") }), false)).toBe(true);
  });
  it("acts only with nothing open over the page and no menu holding the focus", () => {
    const press = chord({ metaKey: true });
    expect(fullKeyTakes(press, true, true)).toBe(false);
    expect(fullKeyTakes({ ...press, target: inside("[role=menu]") }, false, true)).toBe(false);
    expect(fullKeyTakes({ ...press, target: inside(".sel-pop") }, false, true)).toBe(false);
    expect(fullKeyTakes(press, false, true)).toBe(true);
    expect(fullKeyTakes(chord({ ctrlKey: true }), false, true)).toBe(false);
  });
  it("writes the chord as ⌘⇧↵ on a Mac and Ctrl+Shift+↵ elsewhere", () => {
    expect(fullKeyWords(true)).toBe("⌘⇧↵");
    expect(fullKeyWords(false)).toBe("Ctrl+Shift+↵");
  });
});
