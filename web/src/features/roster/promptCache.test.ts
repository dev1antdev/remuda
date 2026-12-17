import { describe, expect, it } from "vitest";
import { DEFAULT_RADAR } from "./radar";
import { CACHE_WARN_MS, cacheLeft, cacheTip, cacheTone, cacheWords } from "./promptCache";
import type { Pane, PaneUsage } from "./api";

const NOW = 1_800_000_000_000;

function pane(over: Partial<Pane> = {}): Pane {
  return { id: "p", title: "", agent: "claude", cwd: "/x", focused: false, status: "idle", cols: 80, rows: 24, ...over } as Pane;
}

const usage = (over: Partial<PaneUsage> = {}): PaneUsage => ({
  model: "claude-opus-5-5",
  name: "Opus 5.5",
  context: 418_000,
  window: 1_000_000,
  cost: 6.1,
  turns: 40,
  tokens: { input: 900, output: 21000, cache_read: 380000, cache_write: 38000, cache_write_1h: 38000 },
  updated: NOW - 20 * 60_000,
  cache_at: NOW - 12 * 60_000,
  cache_ttl: 3600,
  ...over,
});

describe("cacheLeft", () => {
  it("counts down from the request start and the entry's lifetime while the agent is done or idle", () => {
    expect(cacheLeft(pane({ radar: { state: "done" }, usage: usage() }), NOW)).toBe(48 * 60_000);
    expect(cacheLeft(pane({ radar: { state: "idle" }, usage: usage() }), NOW)).toBe(48 * 60_000);
  });
  it("is hidden for a working, blocked, unknown or radar-less pane", () => {
    for (const state of ["working", "blocked", "unknown"] as const) {
      expect(cacheLeft(pane({ radar: { state }, usage: usage() }), NOW)).toBeNull();
    }
    expect(cacheLeft(pane({ usage: usage() }), NOW)).toBeNull();
  });
  it("is hidden without usage, cache_at or cache_ttl", () => {
    const done = { state: "done" as const };
    expect(cacheLeft(pane({ radar: done }), NOW)).toBeNull();
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_at: undefined }) }), NOW)).toBeNull();
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_at: 0 }) }), NOW)).toBeNull();
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_ttl: undefined }) }), NOW)).toBeNull();
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_ttl: 0 }) }), NOW)).toBeNull();
  });
  it("is hidden at and after expiry, and does not read updated", () => {
    const done = { state: "done" as const };
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_at: NOW - 3600_000, cache_ttl: 3600 }) }), NOW)).toBeNull();
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_at: NOW - 3601_000, cache_ttl: 3600 }) }), NOW)).toBeNull();
    expect(cacheLeft(pane({ radar: done, usage: usage({ cache_at: undefined, updated: NOW - 60_000 }) }), NOW)).toBeNull();
  });
});

describe("cacheWords", () => {
  it("words the time left in minutes, or under a minute", () => {
    expect(cacheWords(48 * 60_000 + 30_000)).toBe("~48m");
    expect(cacheWords(60_000)).toBe("~1m");
    expect(cacheWords(59_999)).toBe("<1m");
  });
});

describe("cacheTone", () => {
  it("is amber in the last five minutes", () => {
    expect(cacheTone(5 * 60_000)).toBe(" is-amber");
    expect(cacheTone(5 * 60_000 + 1)).toBe("");
  });
  it("uses the five-minute limit", () => {
    expect(CACHE_WARN_MS).toBe(5 * 60_000);
  });
});

describe("cacheTip", () => {
  it("labels the chip as an estimate, names the lifetime and time, and claims no count", () => {
    const tip = cacheTip(usage({ cache_at: NOW - 5 * 60_000, cache_ttl: 3600 }), 47.5 * 60_000);
    const lines = tip.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("an estimate");
    expect(lines[0]).toContain("47 min");
    expect(lines[1]).toContain("1 h");
  });
  it("says less than a minute when under a minute is left", () => {
    expect(cacheTip(usage(), 30_000).split("\n")[0]).toContain("less than a minute");
  });
  it("names a five-minute entry's lifetime", () => {
    expect(cacheTip(usage({ cache_ttl: 300 }), 4 * 60_000).split("\n")[1]).toContain("5 min");
  });
  // Regression: a mixed-tier write can leave an earlier 1-hour entry alive, so the tip never says how much expires.
  it("never claims a token amount, for either lifetime", () => {
    for (const ttl of [300, 3600]) {
      const tip = cacheTip(usage({ cache_ttl: ttl, context: 418_000 }), 4 * 60_000);
      const third = tip.split("\n")[2]!;
      expect(third).toContain("may");
      expect(third).not.toContain("418");
      expect(third).not.toContain("k tokens");
    }
    expect(cacheTip(usage({ cache_ttl: 300 }), 4 * 60_000).split("\n")[2]).toBe(cacheTip(usage({ cache_ttl: 3600 }), 4 * 60_000).split("\n")[2]);
  });
});

it("shows the countdown by default", () => {
  expect(DEFAULT_RADAR.cacheCountdown).toBe(true);
});
