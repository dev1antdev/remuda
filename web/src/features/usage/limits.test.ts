import { describe, expect, it } from "vitest";
import type { LimitAccount, LimitWindow, Machine } from "@/features/roster/api";
import { agentName, errorShort, errorWords, forecastTone, forecastWords, gravest, limitLine, limitTone, limitWords, machineWindows, planWords, resetForHit, resetTime, runsOutEarly, spendWords, windowTitle } from "./limits";

const now = Date.parse("2026-11-04T10:00:00Z");
const win = (over: Partial<LimitWindow>): LimitWindow => ({ agent: "claude", name: "5h", used: 10, resets_at: "2026-11-04T14:00:00Z", at: "2026-11-04T09:00:00Z", ...over });
const machine = (id: string, windows: LimitWindow[], accounts: LimitAccount[] = [], over: Partial<Machine> = {}): Machine => ({ id, label: id.toUpperCase(), state: "connected", sessions: [], limits: { windows, accounts }, ...over }) as Machine;

describe("machineWindows", () => {
  it("keeps only that machine's windows not reset, in the server's order with the plan's own before a scoped one", () => {
    const gog = machine("gog", [
      win({ scope: "Fable", name: "week", resets_at: "2026-11-10T00:00:00Z" }),
      win({ name: "week" }),
      win({ agent: "opencode-go", name: "month", resets_at: "2026-11-30T00:00:00Z" }),
      win({ agent: "codex", name: "week", resets_at: "2026-11-09T00:00:00Z" }),
      win({ used: 99, resets_at: "2026-11-04T09:00:00Z" }),
    ]);
    const list = machineWindows(gog, now);
    expect(list.map((w) => `${w.agent} ${w.name}${w.scope ? ":" + w.scope : ""}`)).toEqual(["claude week", "claude week:Fable", "codex week", "opencode-go month"]);
    expect(machineWindows(undefined, now)).toEqual([]);
    expect(machineWindows(machine("x", []), now)).toEqual([]);
  });
});

describe("the words and tones", () => {
  it("colours from 80 % and at the limit", () => {
    expect(limitTone(79.9)).toBe("");
    expect(limitTone(80)).toBe("amber");
    expect(limitTone(100)).toBe("red");
    expect(gravest([win({ used: 20 }), win({ used: 85 })])).toBe("amber");
    expect(gravest([])).toBe("");
  });

  it("names the agents and titles a window with its scope", () => {
    expect(agentName("claude")).toBe("Claude");
    expect(agentName("codex")).toBe("Codex");
    expect(agentName("opencode-go")).toBe("OpenCode Go");
    expect(agentName("gemini")).toBe("gemini");
    expect(windowTitle(win({ name: "week" }))).toBe("week");
    expect(windowTitle(win({ name: "week", scope: "Fable" }))).toBe("week · Fable");
    expect(windowTitle(win({ name: "month" }))).toBe("month");
    expect(planWords("team")).toBe("Team");
    expect(planWords("")).toBe("");
  });

  it("says a window in a line, the reset by time today and by weekday later", () => {
    const today = new Date(now);
    today.setHours(14, 0, 0, 0);
    const time = today.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    expect(limitWords(win({ used: 62.7, resets_at: today.toISOString() }), now)).toBe(`Claude 5 h: 62 %, resets ${time}`);
    const scoped = win({ name: "week", scope: "Fable", used: 40, resets_at: today.toISOString() });
    expect(limitWords(scoped, now)).toBe(`Claude week · Fable: 40 %, resets ${time}`);
    const later = new Date(now + 3 * 86_400_000);
    expect(resetTime(later.toISOString(), now)).toBe(`${later.toLocaleDateString(undefined, { weekday: "short" })} ${later.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`);
  });

  it("writes a monthly spend limit in its own currency", () => {
    const money = (n: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n);
    expect(spendWords({ used: 91.23, limit: 1500, percent: 6.082, currency: "USD" })).toBe(`${money(91.23)} of ${money(1500)}`);
  });
});

describe("errors", () => {
  it("says why an account failed, in a sentence and in a couple of words", () => {
    const codes = ["expired", "locked", "signed_out", "refused", "no_subscription", "rate_limited", "failed"] as const;
    for (const code of codes) {
      expect(errorWords({ error: code, detail: "HTTP 500" }).length).toBeGreaterThan(0);
      expect(errorShort(code).length).toBeGreaterThan(0);
    }
    expect(errorShort("expired")).toBe("expired");
    expect(errorShort("signed_out")).toBe("signed out");
    expect(errorShort("no_subscription")).toBe("no plan");
    expect(errorShort("failed")).toBe("no answer");
    expect(errorWords({ error: "failed", detail: "HTTP 500" })).toBe("Could not be read: HTTP 500.");
    expect(errorWords({})).toBe("");
    expect(errorShort(undefined)).toBe("");
  });
});

describe("resetForHit", () => {
  it("is when every window of the agent at the limit has reset, else the ones near it, else none", () => {
    const windows = [win({ used: 100, resets_at: "2026-11-08T00:00:00Z", name: "week" }), win({ used: 100, resets_at: "2026-11-04T14:00:00Z" }), win({ agent: "codex", used: 100, resets_at: "2026-11-04T11:00:00Z" })];
    expect(resetForHit(windows, "claude")).toBe("2026-11-08T00:00:00Z");
    expect(resetForHit([win({ used: 100, resets_at: "2026-11-04T14:00:00Z" }), win({ used: 40, name: "week", resets_at: "2026-11-08T00:00:00Z" })], "claude")).toBe("2026-11-04T14:00:00Z");
    expect(resetForHit(windows, "codex")).toBe("2026-11-04T11:00:00Z");
    expect(resetForHit([win({ used: 96, resets_at: "2026-11-05T00:00:00Z" })], "claude")).toBe("2026-11-05T00:00:00Z");
    expect(resetForHit([win({ used: 50 })], "claude")).toBeUndefined();
  });

  it("leaves a model-scoped window out", () => {
    const scoped = win({ used: 100, scope: "Fable", resets_at: "2026-11-08T00:00:00Z" });
    expect(resetForHit([scoped], "claude")).toBeUndefined();
    expect(resetForHit([scoped, win({ used: 100, resets_at: "2026-11-04T14:00:00Z" })], "claude")).toBe("2026-11-04T14:00:00Z");
  });
});

describe("the forecast", () => {
  it("says when a window runs out at this pace, or that it lasts, and nothing without a pace", () => {
    const runOut = new Date(now);
    runOut.setHours(13, 0, 0, 0);
    const reset = new Date(runOut.getTime() + 3600e3);
    const time = runOut.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const early = win({ used: 70, resets_at: reset.toISOString(), forecast: { runs_out_at: runOut.toISOString(), pace: 12 } });
    expect(forecastWords(early, runOut.getTime() - 3600e3)).toBe(`runs out ≈ ${time} at this pace`);
    expect(runsOutEarly(early)).toBe(3600e3);
    expect(forecastTone(early)).toBe("amber");
    expect(limitLine(early, now)).toContain(" · runs out ≈ ");
    const lasts = win({ forecast: { lasts: true, pace: 2 } });
    expect(forecastWords(lasts, now)).toBe("lasts to its reset at this pace");
    expect(forecastTone(lasts)).toBe("");
    expect(forecastWords(win({}), now)).toBe("");
    expect(limitLine(win({}), now)).toBe(limitWords(win({}), now));
  });

  it("is quiet for a run-out only minutes before the reset", () => {
    const close = win({ resets_at: "2026-11-04T14:00:00Z", forecast: { runs_out_at: "2026-11-04T13:50:00Z", pace: 9 } });
    expect(forecastTone(close)).toBe("");
    expect(runsOutEarly(close)).toBe(10 * 60e3);
  });
});
