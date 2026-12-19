import { describe, expect, it } from "vitest";
import type { Collision, Overlap } from "@/features/roster/api";
import { fileCollisionWords, fileCollisions } from "./risks";

const overlap = (path: string, more: Partial<Overlap> = {}): Overlap => ({ path, lines: false, ...more });
const collision = (files: Overlap[], more: Partial<Collision> = {}): Collision => ({
  with: { machine: "local", workspace: "w2", name: "feature-x", dir: "/w/app-feature-x" },
  files,
  lines: files.some((file) => file.lines),
  first: true,
  why: "pr",
  main: "main",
  ...more,
});

describe("a file's collisions", () => {
  it("lists each collision that changes the file, the ones whose lines touch first", () => {
    const other = collision([overlap("src/app.go")]);
    const touching = collision([overlap("src/app.go", { lines: true, from: 6, to: 12 }), overlap("README.md")]);
    expect(fileCollisions([other, touching], "src/app.go").map((item) => item.collision)).toEqual([touching, other]);
    // a collision's lines true for another file says nothing of this one
    expect(fileCollisions([touching], "README.md")[0]!.overlap.lines).toBe(false);
    expect(fileCollisions([other], "nope.go")).toEqual([]);
    expect(fileCollisions(undefined, "src/app.go")).toEqual([]);
  });
  it("says the base branch's line or range, then which lands first", () => {
    const words = (files: Overlap[], more: Partial<Collision> = {}, path = "src/app.go") => fileCollisionWords(fileCollisions([collision(files, more)], path)[0]!, "feature-x");
    expect(words([overlap("src/app.go", { lines: true, from: 6, to: 12 })])).toBe("Lines 6–12 of main also change in feature-x. This one lands first: it has a pull request open; feature-x rebases on it.");
    expect(words([overlap("src/app.go", { lines: true, from: 6, to: 6 })])).toBe("Line 6 of main also changes in feature-x. This one lands first: it has a pull request open; feature-x rebases on it.");
    expect(words([overlap("src/app.go", { lines: true, from: 6 })])).toBe("Line 6 of main also changes in feature-x. This one lands first: it has a pull request open; feature-x rebases on it.");
    expect(words([overlap("src/app.go", { lines: true })])).toBe("feature-x changes the same lines of this file. This one lands first: it has a pull request open; feature-x rebases on it.");
    expect(words([overlap("src/app.go", { bases: true })], { first: false, why: "smaller", lines: false })).toBe("feature-x changes this file too; their bases differ. Land feature-x first: its change is the smaller one; this one rebases on it.");
    expect(words([overlap("src/app.go")], { why: "name", lines: false })).toBe("feature-x changes this file too, on other lines. This one lands first; feature-x rebases on it.");
    // the collision's lines touch in another file while this one is shared on other lines
    expect(words([overlap("src/app.go", { lines: true, from: 1, to: 3 }), overlap("README.md")], {}, "README.md")).toBe("feature-x changes this file too, on other lines. This one lands first: it has a pull request open; feature-x rebases on it.");
  });
});
