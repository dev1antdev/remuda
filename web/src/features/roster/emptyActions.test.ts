import { describe, expect, it } from "vitest";
import sidebar from "./HerdView.tsx?raw";
import noPane from "../../app/NoPane.tsx?raw";

// unguarded counts the Empty actions that are not behind !viewOnly: a viewer must never be offered a write
function unguarded(source: string): number {
  const actions = [...source.matchAll(/\baction=\{/g)].length;
  const guarded = [...source.matchAll(/\baction=\{\s*!viewOnly\s*&&/g)].length;
  return actions - guarded;
}

describe("the empty places a viewer can reach", () => {
  it("offer no action from their Empty states", () => {
    for (const [name, source] of Object.entries({ sidebar, noPane })) {
      expect([...source.matchAll(/\baction=\{/g)].length, name).toBeGreaterThan(0);
      expect(unguarded(source), name).toBe(0);
    }
  });

  it("fails on a bare Empty action", () => {
    expect(unguarded('<Empty icon="folder" title="x" action={<button type="button">New</button>} />')).toBe(1);
    expect(unguarded('<Empty action={!viewOnly && <button type="button">New</button>} />')).toBe(0);
  });
});
