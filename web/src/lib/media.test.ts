import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";
import { COMPACT_QUERY, PHONE_QUERY, REDUCED_MOTION_QUERY } from "./media";

describe("COMPACT_QUERY", () => {
  it("is the stylesheet's own compact-layout query, so the page and the styles agree", () => {
    expect(css.includes(`@media ${COMPACT_QUERY} {`)).toBe(true);
  });
});

describe("PHONE_QUERY", () => {
  it("is the stylesheet's own 600 px phone query, so the page and the styles agree", () => {
    expect(css.includes(`@media ${PHONE_QUERY} {`)).toBe(true);
  });
});

describe("REDUCED_MOTION_QUERY", () => {
  it("is the stylesheet's own reduced-motion query, so the page and the styles agree", () => {
    expect(css.includes(`@media ${REDUCED_MOTION_QUERY} {`)).toBe(true);
  });
});
