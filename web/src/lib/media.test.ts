import { describe, expect, it } from "vitest";
import css from "../styles.css?raw";
import { COMPACT_QUERY } from "./media";

describe("COMPACT_QUERY", () => {
  it("is the stylesheet's own compact-layout query, so the page and the styles agree", () => {
    expect(css.includes(`@media ${COMPACT_QUERY} {`)).toBe(true);
  });
});
