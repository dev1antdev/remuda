import { describe, expect, it } from "vitest";
import type { Entry } from "./api";
import { toClear, toMarkRead, waitingBadges } from "./inbox";

const entry = (id: number, extra: Partial<Entry> = {}): Entry => ({ id, at: "2026-10-29T10:00:00", kind: "done", machine: "local", title: `e${id}`, ...extra });

describe("toMarkRead", () => {
  it("is the shown entries not read yet", () => {
    const shown = [entry(1, { unread: true }), entry(2), entry(3, { unread: true })];
    expect(toMarkRead(shown).map((e) => e.id)).toEqual([1, 3]);
    expect(toMarkRead([entry(4)])).toEqual([]);
  });
});

describe("toClear", () => {
  it("keeps the unread entries out and takes every read one, a pinned request too", () => {
    const shown = [entry(1, { unread: true }), entry(2), entry(3, { kind: "input", pane: "w1:p1", pending: "asking" }), entry(4, { kind: "input", pane: "w1:p1", pending: "unseen" })];
    expect(toClear(shown).map((e) => e.id)).toEqual([2, 3, 4]);
  });
});

describe("waitingBadges", () => {
  it("puts the badge on the newest asking request of each pane alone", () => {
    const entries = [
      entry(5, { kind: "input", pane: "w1:p1", pending: "asking" }),
      entry(3, { kind: "waiting", pane: "w1:p1", pending: "asking" }),
      entry(4, { kind: "input", machine: "gog", pane: "w2:p1", pending: "asking" }),
      entry(6, { kind: "input", pane: "w1:p2", pending: "unseen" }),
      entry(7, { kind: "done", pane: "w1:p1" }),
    ];
    expect([...waitingBadges(entries)].sort()).toEqual([4, 5]);
    expect(waitingBadges([]).size).toBe(0);
  });
});
