import { describe, expect, it } from "vitest";
import type { Question } from "@/features/chat/api";
import type { LimitWindow, Pane } from "@/features/roster/api";
import { asks, bandOf, readsDialog, type BandInput } from "./band";

const pane = (over: Partial<Pane> = {}): Pane => ({ id: "p1", title: "", agent: "claude", cwd: "/w", focused: false, status: "input", cols: 80, rows: 24, radar: { state: "blocked", since: 1000 }, ...over }) as Pane;
const NOW = 100_000;
const input = (over: Partial<BandInput> = {}): BandInput => ({ pane: pane(), speaker: "Claude Code", question: undefined, windows: [], hidden: false, viewOnly: false, lens: "chat", canOpenPR: false, now: NOW, ...over });
const permission: Question = { text: "Bash command\n\n  go build ./...\n  Build it\n\nDo you want to proceed?", key: "k1", options: [{ n: 1, label: "Yes", picked: true }, { n: 2, label: "Yes, and don't ask again", picked: false }, { n: 3, label: "No", picked: false }] };

describe("bandOf", () => {
  it("is none for a shell and while an agent works or idles", () => {
    expect(bandOf(input({ pane: pane({ agent: "" }) }))).toBeNull();
    expect(bandOf(input({ pane: pane({ radar: { state: "working" }, status: "run" }) }))).toBeNull();
    expect(bandOf(input({ pane: pane({ radar: { state: "idle" }, status: "idle" }) }))).toBeNull();
  });

  it("offers one button per choice while the pane asks, the first filled only when it is the one-time yes, then Esc", () => {
    const band = bandOf(input({ question: permission }))!;
    expect(band.kind).toBe("ask");
    expect(band.asking).toBe(true);
    expect(band.title).toBe("Claude Code asks permission · Bash command");
    expect(band.command).toBe("go build ./...");
    expect(band.actions.map((a) => (a.id === "option" ? `${a.n}:${a.primary}` : a.id))).toEqual(["1:true", "2:false", "3:false", "esc"]);
  });

  it("draws no choice filled when the first one is not a yes", () => {
    const band = bandOf(input({ question: { ...permission, options: [{ n: 1, label: "No", picked: true }, { n: 2, label: "Yes", picked: false }] } }))!;
    expect(band.actions.filter((a) => a.id === "option" && a.primary)).toEqual([]);
  });

  it("waits for the read with no button, and falls back to the blind keys when the screen shows no dialog", () => {
    const waiting = bandOf(input({ question: undefined }))!;
    expect(waiting.actions).toEqual([]);
    expect(waiting.keys).toBe(false);
    const blind = bandOf(input({ question: null }))!;
    expect(blind.keys).toBe(true);
    expect(blind.asking).toBe(false);
  });

  it("gives a multi-select the words and the blind keys, never a digit", () => {
    const band = bandOf(input({ question: { text: "Pick\n\nwhich?", key: "k", multi: true, options: [{ n: 1, label: "[ ] a", picked: true }] } }))!;
    expect(band.actions).toEqual([]);
    expect(band.keys).toBe(true);
    expect(band.asking).toBe(false);
  });

  it("shows words only while the radar holds blocked but the core says the pane is not asking", () => {
    const band = bandOf(input({ pane: pane({ status: "idle" }), question: permission }))!;
    expect(band.kind).toBe("ask");
    expect(band.actions).toEqual([]);
    expect(band.keys).toBe(false);
    expect(band.asking).toBe(false);
    expect(readsDialog(pane({ status: "idle" }), false)).toBe(false);
    expect(readsDialog(pane(), false)).toBe(true);
    expect(readsDialog(pane(), true)).toBe(false);
  });

  it("gives a viewer the words and no button or key", () => {
    const band = bandOf(input({ question: permission, viewOnly: true }))!;
    expect(band.actions).toEqual([]);
    expect(band.keys).toBe(false);
    expect(band.asking).toBe(false);
    expect(bandOf(input({ question: null, viewOnly: true }))!.keys).toBe(false);
  });

  it("is neutral, with no dialog, command or button, while the folder is hidden", () => {
    for (const p of [pane(), pane({ radar: { state: "blocked", alert: "quiet for 25 min" } }), pane({ radar: { state: "done" }, status: "done" })]) {
      const band = bandOf(input({ pane: p, question: permission, hidden: true }))!;
      expect(band.command).toBe("");
      expect(band.detail).toBe("");
      expect(band.actions).toEqual([]);
      expect(band.keys).toBe(false);
      expect(band.title).toMatch(/hidden folder/);
    }
  });

  it("is a note with the terminal button when the watchdog speaks of a pane that is not asking", () => {
    const stuck = pane({ status: "run", radar: { state: "blocked", alert: "the same call six times" } });
    const band = bandOf(input({ pane: stuck }))!;
    expect(band.kind).toBe("note");
    expect(band.detail).toBe("the same call six times");
    expect(band.actions).toEqual([{ id: "terminal" }]);
    expect(asks(stuck)).toBe(false);
  });

  it("keeps the choices of a dialog still open after the watchdog's note, and gives the note to a pane no longer asking", () => {
    const noted = pane({ radar: { state: "blocked", alert: "waiting for 15 min" } });
    expect(bandOf(input({ pane: noted, question: permission }))!.kind).toBe("ask");
    expect(bandOf(input({ pane: noted, question: permission }))!.actions.length).toBeGreaterThan(0);
    expect(bandOf(input({ pane: { ...noted, status: "idle" } }))!.kind).toBe("note");
  });

  it("books the continue after a plan limit's reset, or calls a booking off, and offers nothing to a viewer", () => {
    const resets = new Date(NOW + 3_600_000).toISOString();
    const windows: LimitWindow[] = [{ agent: "claude", name: "5h", used: 100, resets_at: resets, at: new Date(NOW).toISOString() }];
    const hit = pane({ radar: { state: "idle" }, status: "idle", limit: { hit_at: new Date(NOW - 60_000).toISOString() } });
    expect(bandOf(input({ pane: hit, windows }))!.actions).toEqual([{ id: "continue", reset: resets }]);
    expect(bandOf(input({ pane: hit, windows }))!.tone).toBe("red");
    const booked = pane({ radar: { state: "idle" }, status: "idle", limit: { hit_at: new Date(NOW - 60_000).toISOString(), continue_at: resets } });
    expect(bandOf(input({ pane: booked, windows }))!.actions).toEqual([{ id: "calloff" }]);
    expect(bandOf(input({ pane: hit, windows, viewOnly: true }))!.actions).toEqual([]);
    expect(bandOf(input({ pane: hit }))!.actions).toEqual([]);
  });

  it("says a finish with its files and pull request, and leaves Review changes out on the Changes lens", () => {
    const done = pane({ radar: { state: "done", last_active: NOW - 240_000 }, status: "done", pr: { url: "https://github.com/o/r/pull/16", label: "#16" } });
    const session = { review: { changed: 3, fresh: 3 } } as BandInput["session"];
    const band = bandOf(input({ pane: done, session, canOpenPR: true }))!;
    expect(band.kind).toBe("done");
    expect(band.tone).toBe("green");
    expect(band.title).toContain("3 files to review");
    expect(band.actions.map((a) => a.id)).toEqual(["pr", "review"]);
    expect(bandOf(input({ pane: done, session, canOpenPR: true, lens: "changes" }))!.actions.map((a) => a.id)).toEqual(["pr"]);
    expect(bandOf(input({ pane: done, session }))!.actions.map((a) => a.id)).toEqual(["review"]);
  });
});
