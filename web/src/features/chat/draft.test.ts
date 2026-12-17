import { describe, expect, it } from "vitest";
import { isShared } from "@/lib/syncKeys";
import { draftKey, isBlank, joinRestored, MAX_ATTACHMENTS, NO_DRAFT, recordToWrite, restorable, savedDraftOf, type SavedDraft, type SavedFile } from "./draft";

const file = (over: Partial<SavedFile> = {}): SavedFile => ({
  name: "shot.png",
  upload: { name: "1700000000-ab-shot.png", path: "/w/.remuda/uploads/1700000000-ab-shot.png", rel: ".remuda/uploads/1700000000-ab-shot.png", size: 12, kind: "image" },
  ...over,
});

describe("draftKey", () => {
  it("names the pref by machine, folder and pane, and it does not travel between devices", () => {
    const key = draftKey("local", "/work/app", "w1:p1");
    expect(key).toBe("chat.draft:local|/work/app|w1:p1");
    expect(isShared(key)).toBe(false);
  });
});

describe("savedDraftOf", () => {
  const draft: SavedDraft = { conversation: "11111111-1111-4111-8111-111111111111", text: "hi @.remuda/uploads/x", files: [file()] };

  it("keeps a stored draft whole", () => {
    expect(savedDraftOf(draft)).toEqual(draft);
  });
  it("answers NO_DRAFT to anything that is not a record of the shape", () => {
    for (const bad of [null, undefined, "text", 42, [], { conversation: 1, text: "", files: [] }, { conversation: "a", files: [] }, { text: "a" }]) {
      expect(savedDraftOf(bad)).toEqual(NO_DRAFT);
    }
  });
  it("drops malformed files and keeps no count cap on a restore", () => {
    const six = Array.from({ length: MAX_ATTACHMENTS + 2 }, (_, i) => file({ name: `f${i}.txt` }));
    const kept = savedDraftOf({ conversation: "c", text: "t", files: [...six, file({ name: 7 as unknown as string }), { name: "x", upload: { ...file().upload, size: "12" } }, null] });
    expect(kept.files.map((f) => f.name)).toEqual(six.map((f) => f.name));
    expect(savedDraftOf({ conversation: "c", text: "t", files: "nope" }).files).toEqual([]);
  });
});

describe("isBlank", () => {
  it("is true for no text worth keeping and no files", () => {
    expect(isBlank("", [])).toBe(true);
    expect(isBlank("  \n ", [])).toBe(true);
    expect(isBlank("a", [])).toBe(false);
    expect(isBlank("", [file()])).toBe(false);
  });
});

describe("restorable", () => {
  const draft: SavedDraft = { conversation: "a", text: "hello", files: [] };

  it("restores a draft written in this conversation only", () => {
    expect(restorable(draft, "a")).toEqual(draft);
    expect(restorable(draft, "b")).toBeNull();
  });
  it("never matches an unknown (empty) conversation", () => {
    expect(restorable({ ...draft, conversation: "" }, "")).toBeNull();
    expect(restorable(draft, "")).toBeNull();
  });
  it("restores nothing when the record holds nothing", () => {
    expect(restorable({ ...draft, text: "   " }, "a")).toBeNull();
    expect(restorable(NO_DRAFT, "a")).toBeNull();
    expect(restorable({ conversation: "a", text: "", files: [file()] }, "a")).not.toBeNull();
  });
});

describe("recordToWrite", () => {
  const stored: SavedDraft = { conversation: "a", text: "old", files: [] };

  it("never writes without an owner or for an unknown identity", () => {
    expect(recordToWrite(stored, undefined, "text", [])).toBeNull();
    expect(recordToWrite(NO_DRAFT, undefined, "", [])).toBeNull();
  });
  it("writes the box under its owner, the text as typed", () => {
    expect(recordToWrite(stored, "b", "  new ", [file()])).toEqual({ conversation: "b", text: "  new ", files: [file()] });
  });
  it("clears the record it owns when the box becomes empty", () => {
    expect(recordToWrite(stored, "a", "", [])).toEqual(NO_DRAFT);
    expect(recordToWrite(stored, "a", "   ", [])).toEqual(NO_DRAFT);
  });
  it("never clears a record the box did not own", () => {
    expect(recordToWrite(stored, "b", "", [])).toBeNull();
    expect(recordToWrite(NO_DRAFT, "b", "", [])).toBeNull();
  });
});

describe("joinRestored", () => {
  it("puts the restored draft before what was typed meanwhile", () => {
    expect(joinRestored("saved", "")).toBe("saved");
    expect(joinRestored("saved", "   ")).toBe("saved");
    expect(joinRestored("saved", "typed")).toBe("saved\n\ntyped");
    expect(joinRestored("saved\n", "typed")).toBe("saved\n\ntyped");
  });
});
