import { describe, expect, it } from "vitest";
import type { LimitWindow, PaneUsage } from "@/features/roster/api";
import type { BudgetStatus } from "./api";
import { limitWords } from "./limits";
import { contextOf, estimateWords, markerShort, markerWords, pillLabel, usageMarker, type Names } from "./summary";

const now = Date.parse("2026-11-04T10:00:00Z");
const win = (over: Partial<LimitWindow> = {}): LimitWindow => ({ agent: "claude", name: "week", used: 86, resets_at: "2026-11-07T14:00:00Z", at: "2026-11-04T09:59:00Z", ...over });
const budget = (over: Partial<BudgetStatus> = {}): BudgetStatus => ({ id: "b", limit: 20, period: "week", spent: 17, start: "2026-11-02T00:00:00Z", collected: "2026-11-04T10:00:00Z", ...over });
const usage = (over: Partial<PaneUsage> = {}): PaneUsage => ({ model: "claude-opus-4-5", name: "Opus 4.5", context: 124000, window: 200000, cost: 4.2, turns: 12, tokens: { input: 1200, output: 3400, cache_read: 98000, cache_write: 2100 }, ...over });

const names: Names = { machine: (id) => (id === "gog" ? "machine 1" : id), redact: (text) => text.replaceAll("secret-app", "project 1") };

describe("contextOf", () => {
  it("is the context over the window, with the fill's own thresholds", () => {
    expect(contextOf(usage())).toEqual({ share: 0.62, percent: 62, tone: "" });
    expect(contextOf(usage({ context: 140000 })).tone).toBe("amber");
    expect(contextOf(usage({ context: 180000 })).tone).toBe("red");
  });
  it("is nothing when the pane has no usage or no known window", () => {
    expect(contextOf(undefined)).toEqual({ share: null, percent: null, tone: "" });
    expect(contextOf(usage({ window: 0 }))).toEqual({ share: null, percent: null, tone: "" });
  });
});

describe("usageMarker", () => {
  it("is null when nothing reaches 80 %", () => {
    expect(usageMarker([], [], [])).toBeNull();
    expect(usageMarker([win({ used: 79.9 })], [], [])).toBeNull();
    expect(usageMarker([], [], [budget({ spent: 12 })])).toBeNull(); // 60 %, dim
  });
  it("picks the gravest window, spend or collected budget, red before amber", () => {
    expect(usageMarker([win({ used: 31, agent: "codex", name: "week" }), win({ used: 86 })], [], [])).toMatchObject({ kind: "window", tone: "amber", percent: 86 });
    expect(usageMarker([win({ name: "5h", used: 100 }), win({ used: 86 })], [], [budget({ spent: 17 })])).toMatchObject({ kind: "window", tone: "red", percent: 100 });
    expect(usageMarker([win({ used: 86 })], [], [budget({ spent: 24 })])).toMatchObject({ kind: "budget", tone: "red", percent: 120 });
    expect(usageMarker([], [], [budget({ collected: undefined, spent: 90 })])).toBeNull();
  });
  it("keeps scoped windows and accounts with a spend; an account without a spend adds nothing", () => {
    expect(usageMarker([win({ used: 86 }), win({ used: 95, scope: "Fable" })], [], [])).toMatchObject({ kind: "window", tone: "amber", percent: 95 });
    expect(usageMarker([], [{ agent: "claude", spend: { used: 12, limit: 15, percent: 82, currency: "USD" } }], [])).toMatchObject({ kind: "spend", agent: "claude", tone: "amber", percent: 82 });
    expect(usageMarker([win({ used: 86 })], [{ agent: "codex", error: "expired" }], [])).toMatchObject({ kind: "window", tone: "amber", percent: 86 });
  });
  it("breaks ties by input order: windows, then accounts, then budgets", () => {
    expect(usageMarker([win({ used: 86 })], [], [budget({ spent: 17.2 })])).toMatchObject({ kind: "window", percent: 86 });
    const spend = { used: 17, limit: 20, percent: 85, currency: "USD" };
    const picked = usageMarker([], [{ agent: "claude", spend }, { agent: "codex", spend }], []);
    expect(picked).toMatchObject({ kind: "spend", agent: "claude", percent: 85 });
  });
});

describe("markerShort and markerWords", () => {
  it("says the window, the spend or the budget in few characters and in a sentence", () => {
    const marker = usageMarker([win({ used: 86 })], [], []);
    expect(markerShort(marker!)).toBe("wk 86%");
    expect(markerWords(marker!, now, names)).toBe(limitWords(win({ used: 86 }), now));
    const spend = usageMarker([], [{ agent: "claude", spend: { used: 12, limit: 15, percent: 82, currency: "USD" } }], []);
    expect(markerShort(spend!)).toBe("mo 82%");
    expect(markerWords(spend!, now, names)).toBe("Claude extra usage this month: 82 %");
    const over = usageMarker([], [], [budget({ spent: 17 })]);
    expect(markerShort(over!)).toBe("budget 85%");
  });
});

describe("pillLabel", () => {
  it("names the context, the marker and the estimate, and says what a press does", () => {
    const marker = usageMarker([win({ used: 86 })], [], []);
    const label = pillLabel(usage(), marker, now, names);
    expect(label).toContain("context 62 % (Opus 4.5)");
    expect(label).toContain("Claude week: 86 %");
    expect(label).toContain("≈ $4.20 API-equivalent, an estimate");
    expect(label.endsWith("Opens the usage summary.")).toBe(true);
  });
  it("says a context is not reported yet and leaves out the cost when there is no usage", () => {
    const label = pillLabel(undefined, null, now, names);
    expect(label).toContain("context not reported yet");
    expect(label).not.toContain("API-equivalent");
    expect(estimateWords(4.2)).toBe("≈ $4.20");
  });
  it("keeps a hidden folder and machine out through Names", () => {
    const marker = usageMarker([], [], [budget({ machine: "gog", dir: "/work/secret-app", spent: 17 })]);
    for (const text of [markerWords(marker!, now, names), pillLabel(usage(), marker, now, names)]) {
      expect(text).not.toContain("secret-app");
      expect(text).not.toContain("gog");
      expect(text).toContain("machine 1");
      expect(text).toContain("project 1");
    }
  });
});
