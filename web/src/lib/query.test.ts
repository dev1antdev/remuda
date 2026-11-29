import { describe, expect, it } from "vitest";
import { answerView, errorView, inputsView, memory, rememberedView, resumes } from "./query";

describe("resumes", () => {
  it("reads at once when a paused query comes back on, unless a read is already out", () => {
    expect(resumes(false, true, false)).toBe(true);
    expect(resumes(false, true, true)).toBe(false); // its changed inputs sent one in the same render
    expect(resumes(true, true, false)).toBe(false); // it never paused: the polls and the inputs carry it
    expect(resumes(true, false, false)).toBe(false);
    expect(resumes(false, false, false)).toBe(false);
  });
});

describe("memory", () => {
  it("keeps at most max answers, the oldest going first", () => {
    const answers = memory<number>(2);
    answers.set("a", 1);
    answers.set("b", 2);
    answers.set("c", 3);
    expect(answers.get("a")).toBeUndefined();
    expect(answers.get("b")).toBe(2);
    expect(answers.get("c")).toBe(3);
  });

  it("makes a key the newest when it is read, so a key in use is not the next to go", () => {
    const answers = memory<number>(2);
    answers.set("a", 1);
    answers.set("b", 2);
    expect(answers.get("a")).toBe(1);
    answers.set("c", 3);
    expect(answers.get("a")).toBe(1);
    expect(answers.get("b")).toBeUndefined();
    expect(answers.get("c")).toBe(3);
  });

  it("knows nothing of a key it never kept", () => {
    expect(memory<string>(4).get("x")).toBeUndefined();
  });
});

describe("a query's view", () => {
  const first = { data: null, loading: true, stale: false };

  it("draws the remembered answer at the mount, and says it is not read again yet", () => {
    expect(rememberedView(7)).toEqual({ data: 7, loading: false, stale: true });
    expect(rememberedView(undefined)).toEqual({ data: null, loading: true, stale: false });
  });

  it("starts from the remembered answer when the inputs change", () => {
    expect(inputsView({ data: 1, loading: false, stale: false }, 7, false)).toEqual({ data: 7, loading: false, stale: true });
  });

  it("keeps the old inputs' data while keep holds it, marked stale", () => {
    expect(inputsView({ data: 1, loading: false, stale: false }, undefined, true)).toEqual({ data: 1, loading: false, stale: true });
  });

  it("blanks a screen with nothing to keep", () => {
    expect(inputsView({ data: 1, loading: false, stale: false }, undefined, false)).toEqual(first);
  });

  it("shows and confirms an answer with a value", () => {
    expect(answerView({ data: 1, loading: true, stale: true }, 2)).toEqual({ data: 2, loading: false, stale: false });
  });

  it("keeps the data and confirms it on an answer that says unchanged (a 304)", () => {
    expect(answerView({ data: 1, loading: false, stale: true }, undefined)).toEqual({ data: 1, loading: false, stale: false });
  });

  it("keeps what it shows on an error, and whether it is confirmed does not change", () => {
    expect(errorView({ data: 1, loading: true, stale: true })).toEqual({ data: 1, loading: false, stale: true });
    expect(errorView({ data: 1, loading: false, stale: false })).toEqual({ data: 1, loading: false, stale: false });
  });
});
