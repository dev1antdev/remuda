import { describe, expect, it } from "vitest";
import type { ReviewFile } from "./api";
import { toggleViewed, viewedCount, viewedState } from "./viewed";

const file = (path: string, more: Partial<ReviewFile> = {}): ReviewFile => ({ path, added: 1, removed: 0, fresh: true, ...more });
const blobs = { "a.go": "h1", "b.ts": "h2", "gone.txt": "gone" };

describe("what counts as viewed", () => {
  it("is unchanged since the last look, marked at its blob, open, or not markable without a blob", () => {
    expect(viewedState(file("a.go"), { "a.go": "h1" }, blobs)).toBe("marked");
    expect(viewedState(file("a.go"), { "a.go": "old" }, blobs)).toBe("open");
    expect(viewedState(file("a.go"), {}, blobs)).toBe("open");
    expect(viewedState(file("a.go", { fresh: false }), {}, blobs)).toBe("baseline");
    expect(viewedState(file("unread.bin"), {}, blobs)).toBe("none");
    expect(viewedState(file("unread.bin"), { "unread.bin": "x" }, undefined)).toBe("none");
  });
  it("counts baseline and marked files, out of every listed one", () => {
    expect(viewedCount([file("a.go"), file("b.ts", { fresh: false }), file("c.md")], { "a.go": "h1" }, blobs)).toEqual({ viewed: 2, total: 3 });
    expect(viewedCount([], {}, blobs)).toEqual({ viewed: 0, total: 0 });
  });
  it("toggles one mark at its blob and prunes paths no longer listed", () => {
    const listed = ["a.go", "b.ts"];
    expect(toggleViewed({}, "a.go", "h1", listed)).toEqual({ "a.go": "h1" });
    expect(toggleViewed({ "a.go": "h1", "gone.txt": "gone" }, "a.go", "h1", listed)).toEqual({});
    expect(toggleViewed({ "a.go": "old", "gone.txt": "gone" }, "a.go", "h1", listed)).toEqual({ "a.go": "h1" });
  });
});
