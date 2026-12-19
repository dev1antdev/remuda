import { describe, expect, it } from "vitest";
import { EDGE, firstPair, scrollShowing, type ChangedRow } from "./firstChange";

const del = (top: number, height = 20): ChangedRow => ({ kind: "del", top, bottom: top + height });
const add = (top: number, height = 20): ChangedRow => ({ kind: "add", top, bottom: top + height });

describe("the first changed pair of a hunk", () => {
  it("spans the first removed row and the first added row after it", () => {
    expect(firstPair([del(100), add(120), del(200), add(220)])).toEqual({ top: 100, bottom: 140 });
  });

  it("is the added row alone when the hunk only adds", () => {
    expect(firstPair([add(40), add(60)])).toEqual({ top: 40, bottom: 60 });
  });

  it("is the removed row alone when the hunk only removes", () => {
    expect(firstPair([del(40), del(60)])).toEqual({ top: 40, bottom: 60 });
  });

  it("reaches from the first of a removed run to the add that follows it", () => {
    expect(firstPair([del(100), del(120), add(140)])).toEqual({ top: 100, bottom: 160 });
  });

  it("is nothing for no changed rows", () => {
    expect(firstPair([])).toBeNull();
  });
});

describe("the scroll that shows the pair", () => {
  it("leaves a pair that already shows whole with edge to spare where it is", () => {
    expect(scrollShowing({ top: 100, bottom: 140 }, { scrollTop: 0, height: 400 })).toBeNull();
    expect(scrollShowing({ top: 200, bottom: 240 }, { scrollTop: 150, height: 400 })).toBeNull();
  });

  it("leaves a pair standing at the content's top there, never below zero", () => {
    expect(scrollShowing({ top: 0, bottom: 40 }, { scrollTop: 0, height: 300 })).toBeNull();
    expect(scrollShowing({ top: 4, bottom: 44 }, { scrollTop: 0, height: 300 })).toBeNull();
  });

  it("moves down the least that leaves the edge below the pair when it sits under the view", () => {
    expect(scrollShowing({ top: 200, bottom: 240 }, { scrollTop: 0, height: 100 })).toBe(240 + EDGE - 100);
  });

  it("moves up the least that leaves the edge above the pair when it sits over the view", () => {
    expect(scrollShowing({ top: 20, bottom: 60 }, { scrollTop: 300, height: 100 })).toBe(20 - EDGE);
  });

  it("aligns a pair taller than the view at its top", () => {
    expect(scrollShowing({ top: 200, bottom: 500 }, { scrollTop: 0, height: 100 })).toBe(200 - EDGE);
  });

  it("rounds a fractional target", () => {
    expect(scrollShowing({ top: 200.4, bottom: 240.4 }, { scrollTop: 0, height: 100 })).toBe(148);
    expect(scrollShowing({ top: 20.6, bottom: 60 }, { scrollTop: 300, height: 100 })).toBe(13);
  });
});
