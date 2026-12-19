import { describe, expect, it } from "vitest";
import { MAX_PENDING, fitsNote, legacyNotes, lostEdit, noteId, noteLine, queuedId, queueKey, unresolved, withoutNotes } from "./queue";

describe("the queue's legacy local key and its notes", () => {
  it("keeps a pane's old queue under its machine, folder and pane", () => {
    expect(queueKey("gog", "/p/api", "w1:p2")).toBe("queue:gog|/p/api|w1:p2");
  });

  it("names a note by its first line", () => {
    expect(noteLine({ text: "the title\nthe rest" })).toBe("the title");
    expect(noteLine({ text: "only" })).toBe("only");
  });

  it("makes a note id of letters, digits, - and _", () => {
    expect(noteId()).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });
});

describe("legacyNotes", () => {
  it("reads every entry with a text, in order, keeping a good id", () => {
    const stored = [
      { id: "m1x2-ab12cd", text: "first", at: 5 },
      { id: "b", text: "  \n " },
      { text: "second" },
      { id: "bad id!", text: "third" },
      "junk",
      null,
      7,
    ];
    const notes = legacyNotes(stored);
    expect(notes.map((n) => n.text)).toEqual(["first", "second", "third"]);
    expect(notes[0]!.id).toBe("m1x2-ab12cd");
  });

  it("derives the same id from the text on every read of an entry without a usable one", () => {
    expect(legacyNotes([{ text: "second" }])).toEqual(legacyNotes([{ text: "second" }]));
    expect(legacyNotes([{ id: "bad id!", text: "third" }])).toEqual(legacyNotes([{ id: 7, text: "third" }]));
    const derived = legacyNotes([{ text: "second" }])[0]!.id;
    expect(derived).toMatch(/^legacy-[0-9a-z]+-6$/);
    expect(derived).not.toBe(legacyNotes([{ text: "other!" }])[0]!.id);
  });

  it("reads anything that is not a list as none", () => {
    expect(legacyNotes(null)).toEqual([]);
    expect(legacyNotes("x")).toEqual([]);
    expect(legacyNotes({ id: "a", text: "one" })).toEqual([]);
  });
});

describe("withoutNotes", () => {
  it("drops the ids named, keeps every other note as stored and never grows", () => {
    const stored = [
      { id: "a", text: "one", at: 1 },
      { id: "bad id!", text: "two", at: 2 },
      { text: "three" },
      { id: "d", text: "four", at: 4 },
    ];
    const two = legacyNotes([stored[1]])[0]!.id;
    const three = legacyNotes([stored[2]])[0]!.id;
    const kept = withoutNotes(stored, ["a", two, "unknown"]);
    expect(kept).toEqual([stored[2], stored[3]]);
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(JSON.stringify(stored).length);
    expect(withoutNotes(stored, [three])).toEqual([stored[0], stored[1], stored[3]]);
    expect(withoutNotes(null, ["a"])).toEqual([]);
  });
});

describe("fitsNote", () => {
  it("holds 64 KB of UTF-8 after trimming, not one byte more", () => {
    expect(fitsNote("  " + "a".repeat(64 * 1024) + "  ")).toBe(true);
    expect(fitsNote("a".repeat(64 * 1024 + 1))).toBe(false);
    expect(fitsNote("ж".repeat(32 * 1024))).toBe(true);
    expect(fitsNote("ж".repeat(32 * 1024 + 1))).toBe(false);
  });
});

describe("lostEdit", () => {
  it("keeps the editor while the note is there, closes it when nothing changed, sends the text to the box otherwise", () => {
    const notes = [{ id: "a", text: "one" }];
    expect(lostEdit(notes, { id: "a", original: "one", text: "changed" })).toBe("keep");
    expect(lostEdit([], { id: "a", original: "one", text: " one " })).toBe("close");
    expect(lostEdit([], { id: "a", original: "one", text: "changed" })).toBe("to-box");
  });
});

describe("an add whose answer never came", () => {
  it("reuses the id of a lost add for the same text, however many other adds were tried", () => {
    const a = queuedId([], "first");
    let pending = unresolved([], { id: a, text: "first" }, "lost");
    const b = queuedId(pending, "second");
    pending = unresolved(pending, { id: b, text: "second" }, "lost");
    expect(b).not.toBe(a);
    expect(queuedId(pending, " first ")).toBe(a);
    expect(queuedId(pending, "third")).not.toBe(a);
    pending = unresolved(pending, { id: a, text: "first" }, "settled");
    expect(queuedId(pending, "first")).not.toBe(a);
    expect(queuedId(pending, "second")).toBe(b);
  });

  it("keeps at most twenty lost adds, newest last", () => {
    let pending = unresolved([], { id: "id0", text: "n0" }, "lost");
    for (let i = 1; i <= MAX_PENDING + 5; i++) pending = unresolved(pending, { id: `id${i}`, text: `n${i}` }, "lost");
    expect(pending.length).toBe(MAX_PENDING);
    expect(pending[0]!.id).toBe("id6");
    expect(pending[pending.length - 1]!.id).toBe(`id${MAX_PENDING + 5}`);
  });
});
