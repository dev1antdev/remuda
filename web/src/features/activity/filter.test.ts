import { describe, expect, it } from "vitest";
import type { Entry } from "./api";
import { DEFAULT_FILTER, counts, familyOf, filterEntries, filterWords, isFiltering, toggleFamily, unreadCount } from "./filter";

const entry = (id: number, kind: string, machine = "local", extra: Partial<Entry> = {}): Entry => ({ id, at: "2026-10-29T10:00:00", kind, machine, title: `e${id}`, ...extra });
const feed = [entry(1, "input"), entry(2, "done", "gog"), entry(3, "stuck"), entry(4, "task", "gog"), entry(5, "handover"), entry(6, "sent"), entry(7, "machine", "gog"), entry(8, "something-new")];

describe("familyOf", () => {
  it("gathers the feed's kinds into chips and puts the unknown with the other", () => {
    expect(familyOf("input")).toBe("questions");
    expect(familyOf("done")).toBe("finished");
    expect(familyOf("loop")).toBe("watchdog");
    expect(familyOf("digest")).toBe("other");
    expect(familyOf("sent")).toBe("sent");
    expect(familyOf("machine")).toBe("machines");
    expect(familyOf("handover")).toBe("other");
    expect(familyOf("something-new")).toBe("other");
  });
});

describe("filterEntries", () => {
  it("shows everything with no filter and narrows by family and machine", () => {
    expect(filterEntries(feed, DEFAULT_FILTER)).toHaveLength(8);
    expect(filterEntries(feed, { kinds: ["questions", "other"], machine: "all", unread: false }).map((e) => e.id)).toEqual([1, 4, 5, 8]);
    expect(filterEntries(feed, { kinds: [], machine: "gog", unread: false }).map((e) => e.id)).toEqual([2, 4, 7]);
    expect(filterEntries(feed, { kinds: ["other"], machine: "local", unread: false }).map((e) => e.id)).toEqual([5, 8]);
    expect(filterEntries(feed, { kinds: ["review"], machine: "all", unread: false })).toEqual([]);
  });
  it("with the unread switch on shows the unread entries and the requests the server hints may still wait", () => {
    const mixed = [entry(1, "done", "local", { unread: true }), entry(2, "done", "local"), entry(3, "input", "local", { pane: "w1:p1", pending: "asking" }), entry(4, "waiting", "local", { pane: "w1:p1", pending: "unseen" })];
    const unreadOnly = { ...DEFAULT_FILTER, unread: true };
    expect(filterEntries(mixed, unreadOnly).map((e) => e.id)).toEqual([1, 3, 4]);
    expect(filterEntries(mixed, { ...unreadOnly, machine: "gog" })).toEqual([]);
  });
});

describe("counts and toggles", () => {
  it("counts per family within the machine chosen", () => {
    expect(counts(feed, { kinds: [], machine: "all", unread: false })).toEqual({ questions: 1, finished: 1, watchdog: 1, other: 3, sent: 1, machines: 1 });
    expect(counts(feed, { kinds: [], machine: "gog", unread: false })).toEqual({ finished: 1, other: 1, machines: 1 });
  });
  it("counts only the unread side of the machine when the unread switch is on", () => {
    const mixed = [entry(1, "done", "local", { unread: true }), entry(2, "done", "local"), entry(3, "input", "local", { pane: "w1:p1", pending: "asking" }), entry(4, "done", "gog", { unread: true })];
    expect(counts(mixed, { ...DEFAULT_FILTER, unread: true })).toEqual({ finished: 2, questions: 1 });
    expect(counts(mixed, { kinds: [], machine: "gog", unread: true })).toEqual({ finished: 1 });
  });
  it("counts unread and possibly-waiting entries for the machine chosen", () => {
    expect(unreadCount(feed, "all")).toBe(0);
    const mixed = [entry(1, "done", "local", { unread: true }), entry(2, "done", "local"), entry(3, "input", "local", { pane: "w1:p1", pending: "asking" }), entry(4, "done", "gog", { unread: true })];
    expect(unreadCount(mixed, "all")).toBe(3);
    expect(unreadCount(mixed, "local")).toBe(2);
    expect(unreadCount(mixed, "gog")).toBe(1);
  });
  it("toggles a chip and knows when anything is filtered", () => {
    const on = toggleFamily(DEFAULT_FILTER, "questions");
    expect(on.kinds).toEqual(["questions"]);
    expect(toggleFamily(on, "questions").kinds).toEqual([]);
    expect(isFiltering(DEFAULT_FILTER)).toBe(false);
    expect(isFiltering(on)).toBe(true);
    expect(isFiltering({ kinds: [], machine: "gog", unread: false })).toBe(true);
    expect(isFiltering({ kinds: [], machine: "all", unread: true })).toBe(true);
  });
  it("says what is on for the bell", () => {
    const label = (f: { label: string }) => f.label.toLowerCase();
    expect(filterWords(DEFAULT_FILTER, label, "GOG")).toBe("");
    expect(filterWords({ kinds: ["other", "questions"], machine: "all", unread: false }, label, "GOG")).toBe("questions, other");
    expect(filterWords({ kinds: ["sent"], machine: "gog", unread: false }, label, "GOG")).toBe("sent · GOG");
  });
});
