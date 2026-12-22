import { describe, expect, it } from "vitest";
import { bandKeyAsked, digitOption } from "./bandKey";

const press = (over: Partial<Parameters<typeof bandKeyAsked>[0]> = {}) => ({ code: "KeyA", altKey: true, metaKey: false, ctrlKey: false, shiftKey: false, target: null, ...over });
const over = (selector: string) => ({ closest: (s: string) => (s.split(",").map((x) => x.trim()).includes(selector) || s === selector ? {} : null) });

describe("bandKeyAsked", () => {
  it("is Alt+A by key code, alone", () => {
    expect(bandKeyAsked(press(), false, false, false)).toBe(true);
    expect(bandKeyAsked(press({ altKey: false }), false, false, false)).toBe(false);
    expect(bandKeyAsked(press({ shiftKey: true }), false, false, false)).toBe(false);
    expect(bandKeyAsked(press({ ctrlKey: true }), false, false, false)).toBe(false);
    expect(bandKeyAsked(press({ code: "KeyN" }), false, false, false)).toBe(false);
  });
  it("never answers over a dialog", () => {
    expect(bandKeyAsked(press(), true, false, true)).toBe(false);
  });
  it("passes over the terminal only while the band has option buttons", () => {
    expect(bandKeyAsked(press({ target: over(".xterm") }), false, false, false)).toBe(false);
    expect(bandKeyAsked(press({ target: over(".xterm") }), false, false, true)).toBe(true);
    expect(bandKeyAsked(press({ target: over(".xterm") }), false, true, true)).toBe(true);
  });
  it("leaves a Mac's field its Option+A", () => {
    const field = over("textarea");
    expect(bandKeyAsked(press({ target: field }), false, true, true)).toBe(false);
    expect(bandKeyAsked(press({ target: field }), false, false, true)).toBe(true);
  });
});

describe("digitOption", () => {
  it("reads 1–9 on the row or the number pad, nothing else", () => {
    expect(digitOption("Digit1")).toBe(1);
    expect(digitOption("Numpad9")).toBe(9);
    expect(digitOption("Digit0")).toBe(0);
    expect(digitOption("KeyA")).toBe(0);
  });
});
