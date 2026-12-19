import { describe, expect, it } from "vitest";
import type { Entry } from "./api";
import { ELSEWHERE, groupByAgent, groupByDay } from "./group";

const entry = (id: number, at: string, over: Partial<Entry> = {}): Entry => ({ id, at, kind: "done", machine: "local", title: `e${id}`, ...over });

describe("groupByDay", () => {
  it("names today and yesterday, dates the rest, keeping the order given", () => {
    const now = new Date("2026-10-23T15:00:00").getTime();
    const days = groupByDay([entry(5, "2026-10-23T14:00:00"), entry(4, "2026-10-23T09:00:00"), entry(3, "2026-10-22T23:30:00"), entry(2, "2026-10-20T10:00:00"), entry(1, "2026-10-20T08:00:00")], now);
    expect(days.map((d) => [d.label, d.entries.map((e) => e.id)])).toEqual([
      ["Today", [5, 4]],
      ["Yesterday", [3]],
      [expect.stringMatching(/20/) as unknown as string, [2, 1]],
    ]);
    expect(groupByDay([], now)).toEqual([]);
  });
});

describe("groupByAgent", () => {
  it("orders the groups by their newest entry, later first, then the larger id, keeping the entries in the order given", () => {
    const groups = groupByAgent([
      entry(1, "2026-10-23T09:00:00", { pane: "p1" }),
      entry(2, "2026-10-23T12:00:00", { pane: "p2" }),
      entry(3, "2026-10-23T08:00:00", { pane: "p1" }),
    ]);
    expect(groups.map((g) => [g.key, g.entries.map((e) => e.id)])).toEqual([
      ["local|p2", [2]],
      ["local|p1", [1, 3]],
    ]);
  });
  it("puts what names no pane into one group always last, however new", () => {
    const groups = groupByAgent([
      entry(1, "2026-10-23T08:00:00", { pane: "p1" }),
      entry(2, "2026-10-23T23:00:00", { kind: "budget" }),
      entry(3, "2026-10-23T23:30:00", { kind: "machine" }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["local|p1", ELSEWHERE]);
    expect(groups[1]!.entries.map((e) => e.id)).toEqual([2, 3]);
    expect(groupByAgent([entry(1, "2026-10-23T23:00:07Z", { kind: "budget" })])[0]).toMatchObject({ key: ELSEWHERE, entries: [{ id: 1 }] });
  });
  it("keeps the same pane id on two machines apart and puts every entry in exactly one group", () => {
    const all = [
      entry(1, "2026-10-23T09:00:00", { machine: "local", pane: "p1" }),
      entry(2, "2026-10-23T10:00:00", { machine: "gog", pane: "p1" }),
      entry(3, "2026-10-23T11:00:00", { machine: "gog", pane: "p1" }),
      entry(4, "2026-10-23T12:00:00", { kind: "budget" }),
    ];
    const groups = groupByAgent(all);
    expect(groups.map((g) => g.key)).toEqual(["gog|p1", "local|p1", ELSEWHERE]);
    expect(groups[0]).toMatchObject({ machine: "gog", pane: "p1" });
    const seen = groups.flatMap((g) => g.entries.map((e) => e.id)).sort((a, b) => a - b);
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(new Set(groups.flatMap((g) => g.entries)).size).toBe(all.length);
  });
  it("is empty for no entries", () => {
    expect(groupByAgent([])).toEqual([]);
  });
});
