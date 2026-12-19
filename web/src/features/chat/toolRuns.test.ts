import { describe, expect, it } from "vitest";
import type { Part } from "./api";
import type { Shell } from "./shells";
import { callState, callStateOf, foldRun, pieces, retryTagged, type CallState, type Indexed } from "./toolRuns";

const tool = (name: string, extra: Partial<Part> = {}): Part => ({ type: "tool", tool_name: name, ...extra });
const text: Part = { type: "text", text: "x" };
const thinking: Part = { type: "thinking", text: "hmm" };
const sent: Part = { type: "queued", text: "also this" };

const shape = (parts: Part[]) => pieces(parts).map((p) => (p.kind === "card" ? `[${p.items.map((i) => i.index).join(",")}]` : String(p.item.index)));

const indexed = (parts: Part[]): Indexed[] => parts.map((part, index) => ({ part, index }));
const status = (parts: Part[], live = false): ((part: Part) => CallState) => (part) => callStateOf(part, live);
const shell = (status: Shell["status"]): Shell => ({ toolId: "t", id: "s", command: "make dev", description: "", output: "", status, summary: "" });

describe("tool cards", () => {
  it("draws a run of calls as one card, the thinking between them inside", () => {
    expect(shape([text, tool("Read"), tool("Edit"), text])).toEqual(["0", "[1,2]", "3"]);
    expect(shape([thinking, tool("Read"), thinking, tool("Bash"), thinking, text])).toEqual(["0", "[1,2,3]", "4", "5"]);
    expect(shape([tool("Read")])).toEqual(["[0]"]);
    expect(shape([tool("Read"), sent, tool("Bash")])).toEqual(["[0]", "1", "[2]"]);
    expect(shape([tool("Read"), text, tool("Bash"), tool("Edit")])).toEqual(["[0]", "1", "[2,3]"]);
    expect(shape([])).toEqual([]);
  });

  it("says how each call went", () => {
    expect(callState(tool("Bash", { output: "ok" }), false)).toBe("done");
    expect(callState(tool("Bash", { output: "", is_error: true }), true)).toBe("failed");
    expect(callState(tool("Bash"), true)).toBe("running");
    expect(callState(tool("Bash"), false)).toBe("unanswered");
  });

  it("goes by the background shell a call started when it has one", () => {
    expect(callStateOf(tool("Bash", { output: "started" }), false, shell("running"))).toBe("running");
    expect(callStateOf(tool("Bash", { output: "started" }), false, shell("failed"))).toBe("failed");
    expect(callStateOf(tool("Bash", { output: "started" }), false, shell("killed"))).toBe("failed");
    expect(callStateOf(tool("Bash", { output: "started" }), false, shell("completed"))).toBe("done");
    expect(callStateOf(tool("Bash", { output: "started" }), false, shell("stopped"))).toBe("done");
    expect(callStateOf(tool("Bash", { output: "started" }), true)).toBe("done");
  });
});

describe("foldRun", () => {
  const failedBash = tool("Bash", { input: { command: "go test ./..." }, output: "FAIL", is_error: true, took: 3.1 });
  const passedBash = tool("Bash", { input: { command: "go test ./..." }, output: "ok", took: 2.7 });

  it("folds the settled calls of a run, a failure a later identical call fixed among them", () => {
    const parts = [tool("Read", { output: "a", took: 0.2 }), tool("Edit", { output: "b" }), thinking, failedBash, passedBash];
    const fold = foldRun(indexed(parts), status(parts), new Set([3]));
    expect(fold?.pinned).toEqual([]);
    expect(fold?.calls).toBe(4);
    expect(fold?.names).toEqual(["Read", "Edit", "Bash"]);
    expect(fold?.fixed).toBe(1);
    expect(fold?.took).toBeCloseTo(6);
  });

  it("keeps unresolved failures, running calls and unanswered calls under the line", () => {
    const parts = [tool("Read", { output: "a" }), tool("Edit", { output: "b" }), tool("Bash", { output: "FAIL", is_error: true }), tool("Read"), thinking];
    const fold = foldRun(indexed(parts), status(parts), new Set());
    expect(fold?.calls).toBe(2);
    expect(fold?.fixed).toBe(0);
    expect(fold?.pinned.map((i) => i.index)).toEqual([2, 3]); // the failure and the call with no result
    expect(fold?.names).toEqual(["Read", "Edit"]);
  });

  it("keeps a running call visible in a live turn and counts only the settled ones", () => {
    const parts = [tool("Read", { output: "a" }), tool("Edit", { output: "b" }), tool("Bash", { input: { command: "npm test" } })];
    const fold = foldRun(indexed(parts), status(parts, true), new Set());
    expect(fold?.calls).toBe(2);
    expect(fold?.pinned.map((i) => i.index)).toEqual([2]);
  });

  it("folds nothing under two calls, never counting thinking", () => {
    const one = [tool("Read", { output: "a" }), tool("Bash", { input: { command: "npm test" } })];
    expect(foldRun(indexed(one), status(one, true), new Set())).toBeNull();
    expect(foldRun(indexed([tool("Read", { output: "a" }), thinking]), status([tool("Read", { output: "a" })]), new Set())).toBeNull();
    expect(foldRun(indexed([tool("Read", { output: "a" }), tool("Edit", { output: "b" }), thinking]), status([tool("Read", { output: "a" }), tool("Edit", { output: "b" }), thinking]), new Set())).toEqual({
      pinned: [],
      calls: 2,
      names: ["Read", "Edit"],
      fixed: 0,
      took: 0,
    });
  });

  it("names each tool once, as it first appears", () => {
    const parts = [tool("Read", { output: "a" }), tool("Bash", { output: "b" }), tool("Read", { output: "c" })];
    expect(foldRun(indexed(parts), status(parts), new Set())?.names).toEqual(["Read", "Bash"]);
  });
});

describe("retryTagged", () => {
  const failedBash = tool("Bash", { input: { command: "go test ./..." }, output: "FAIL", is_error: true, took: 3.1 });
  const passedBash = tool("Bash", { input: { command: "go test ./..." }, output: "ok", took: 2.7 });

  it("tags the recovered failures of a run with no fold, and nothing else in it", () => {
    const parts = [failedBash, tool("Bash", { input: { command: "npm test" } })];
    const items = indexed(parts);
    const fold = foldRun(items, status(parts, true), new Set([0]));
    expect(fold).toBeNull();
    expect([...retryTagged(items, fold, new Set([0]))]).toEqual([0]);
  });

  it("tags nothing inside a fold, whose summary already names the failures a retry fixed", () => {
    const parts = [tool("Read", { output: "a" }), failedBash, passedBash];
    const items = indexed(parts);
    const fold = foldRun(items, status(parts), new Set([1]));
    expect(fold?.fixed).toBe(1);
    expect([...retryTagged(items, fold, new Set([1]))]).toEqual([]);
  });

  it("tags nothing when no failure was recovered", () => {
    const parts = [failedBash];
    expect([...retryTagged(indexed(parts), null, new Set())]).toEqual([]);
  });
});
