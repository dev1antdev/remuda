import { describe, expect, it, vi } from "vitest";
import type { MenuItem } from "@/ui";
import type { Turn } from "./api";
import { speakerName, turnFigures, turnMenuItems, turnTitle } from "./turnHead";

const assistant = (more: Partial<Turn> = {}): Turn => ({ role: "assistant", ids: ["a1"], ts: "2026-12-19T10:00:00Z", parts: [{ type: "text", text: "Drew the list." }], ...more });
const user = (more: Partial<Turn> = {}): Turn => ({ role: "user", ids: ["u1"], ts: "2026-12-19T09:59:00Z", parts: [{ type: "text", text: "Draw the list." }], ...more });
const row = (items: MenuItem[], id: string) => {
  const found = items.find((item) => "id" in item && item.id === id);
  if (!found || !("id" in found)) throw new Error(`no ${id} row`);
  return found;
};
const shape = (items: MenuItem[]) => items.map((item) => ("sep" in item ? "|" : "heading" in item ? item.heading : item.id));

describe("speakerName", () => {
  it("is the vendor's own name, the agent's own word when unknown, and Agent with no agent", () => {
    expect(speakerName("claude")).toBe("Claude Code");
    expect(speakerName("codex")).toBe("Codex");
    expect(speakerName("some-new-agent")).toBe("some-new-agent");
    expect(speakerName(undefined)).toBe("Agent");
  });
});

describe("turnFigures", () => {
  it("names how long the answer took, the tokens it wrote, its tokens in all and what it cost", () => {
    const turn = assistant({ took: 252, tokens: 38000, output: 9100, cost: 0.42 });
    expect(turnFigures(turn, false)).toEqual(["4 min 12 s", "↓ 9.1k", "38k tokens", "$0.42"]);
  });

  it("leaves the figures to the progress line while the turn is under way", () => {
    expect(turnFigures(assistant({ took: 252, tokens: 38000, output: 9100, cost: 0.42 }), true)).toEqual([]);
  });

  it("says nothing for a turn that spent nothing it knows of", () => {
    expect(turnFigures(assistant(), false)).toEqual([]);
    expect(turnFigures(assistant({ tokens: 1200 }), false)).toEqual(["1k tokens"]);
  });
});

describe("turnTitle", () => {
  it("names the model when it is known and explains the calls only when asked", () => {
    const turn = assistant({ model: "claude-opus-5-5" });
    expect(turnTitle(turn, false)).toMatch(/^claude-opus-5-5 · from your prompt .*a measure, not a bill$/);
    expect(turnTitle(turn, true)).toMatch(/a measure, not a bill; a repeated call .*fixed on retry$/);
    expect(turnTitle(assistant(), false)).toMatch(/^from your prompt /);
  });
});

describe("turnMenuItems", () => {
  const callbacks = () => ({ onForward: vi.fn(), onLink: vi.fn(), onPin: vi.fn(), onUndo: vi.fn() });

  it("offers an answer forward, link, pin and undo in words, undo after a separator", () => {
    const items = turnMenuItems({ turn: assistant(), text: "Drew the list.", pinned: false, undo: "turn-1", ...callbacks() });
    expect(shape(items)).toEqual(["forward", "link", "pin", "|", "undo"]);
    expect(row(items, "forward").label).toBe("Forward to another agent…");
    expect(row(items, "link").label).toBe("Copy link to this turn");
    expect(row(items, "pin").label).toBe("Pin this turn");
    expect(row(items, "pin").checked).toBe(false);
    expect(row(items, "undo").label).toBe("Undo this turn…");
  });

  it("marks the pin row checked while the turn is pinned", () => {
    expect(row(turnMenuItems({ turn: assistant(), text: "x", pinned: true, onPin: () => {} }), "pin").checked).toBe(true);
  });

  it("offers the person's message only a link and a pin", () => {
    const items = turnMenuItems({ turn: user(), text: "Draw the list.", pinned: false, undo: "turn-1", ...callbacks() });
    expect(shape(items)).toEqual(["link", "pin"]);
  });

  it("leaves out a row the turn cannot have and draws no menu when none is left", () => {
    expect(shape(turnMenuItems({ turn: assistant(), text: "", pinned: false, onForward: () => {}, onLink: () => {}, onPin: () => {} }))).toEqual(["link", "pin"]);
    expect(shape(turnMenuItems({ turn: assistant({ ids: [] }), text: "x", pinned: false, onForward: () => {}, onLink: () => {}, onPin: () => {} }))).toEqual(["forward"]);
    expect(turnMenuItems({ turn: assistant(), text: "x", pinned: false })).toEqual([]);
    expect(turnMenuItems({ turn: user(), text: "", pinned: false })).toEqual([]);
    expect(shape(turnMenuItems({ turn: assistant(), text: "x", pinned: false, undo: "turn-1", onUndo: () => {} }))).toEqual(["undo"]);
  });

  it("runs the turn's own action with its own turn", () => {
    const turn = assistant();
    const c = callbacks();
    const items = turnMenuItems({ turn, text: "Drew the list.", pinned: false, undo: "turn-1", ...c });
    row(items, "forward").onSelect();
    row(items, "link").onSelect();
    row(items, "pin").onSelect();
    row(items, "undo").onSelect();
    expect(c.onForward).toHaveBeenCalledWith("Drew the list.");
    expect(c.onLink).toHaveBeenCalledWith(turn);
    expect(c.onPin).toHaveBeenCalledWith(turn);
    expect(c.onUndo).toHaveBeenCalledWith("turn-1");
  });
});
