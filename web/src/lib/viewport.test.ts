import { describe, expect, it } from "vitest";
import { KEYBOARD_MIN, isEditable, keyboardHeight } from "./viewport";

describe("keyboardHeight", () => {
  it("is the visual viewport's height while a keyboard covers part of the layout viewport", () => {
    expect(keyboardHeight({ height: 420, scale: 1 }, 844, true)).toBe(420);
    expect(keyboardHeight({ height: 844 - KEYBOARD_MIN, scale: 1 }, 844, true)).toBe(844 - KEYBOARD_MIN);
  });

  it("is nothing without a field being typed in, when the gap is the browser's toolbars, when zoomed or when the heights are equal", () => {
    expect(keyboardHeight({ height: 420, scale: 1 }, 844, false)).toBeNull();
    expect(keyboardHeight({ height: 790, scale: 1 }, 844, true)).toBeNull();
    expect(keyboardHeight({ height: 422, scale: 2 }, 844, true)).toBeNull();
    expect(keyboardHeight({ height: 844, scale: 1 }, 844, true)).toBeNull();
  });
});

describe("isEditable", () => {
  it("counts text fields, textareas and contenteditable, not checkboxes, buttons or plain elements", () => {
    expect(isEditable("textarea", "", false)).toBe(true);
    expect(isEditable("input", "text", false)).toBe(true);
    expect(isEditable("input", "search", false)).toBe(true);
    expect(isEditable("div", "", true)).toBe(true);
    for (const type of ["checkbox", "radio", "range", "file", "button", "submit"]) expect(isEditable("input", type, false), type).toBe(false);
    expect(isEditable("button", "", false)).toBe(false);
    expect(isEditable("div", "", false)).toBe(false);
  });
});
