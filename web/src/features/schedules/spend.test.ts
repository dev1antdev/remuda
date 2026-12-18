import { describe, expect, it } from "vitest";
import { fmtDate } from "@/lib/time";
import type { UsageTotals } from "@/features/usage/api";
import type { ScheduleSpend, ScheduleSpendReport } from "./api";
import { agentSpendWords, costWords, promptSpendWords, spendWords } from "./spend";

const totals = (input: number, output: number, cost: number, turns: number, unknown = 0): UsageTotals => ({
  input,
  output,
  cache_read: 0,
  cache_write: 0,
  cost,
  turns,
  unknown,
});

const report = (since = "2026-12-10T00:00:00Z", counted_since = "2026-12-01T00:00:00Z"): { since: string; counted_since: string } => ({
  since,
  counted_since,
});

const spend = (patch: Partial<ScheduleSpend> = {}): ScheduleSpend => ({
  runs: 1,
  measured: 1,
  running: 0,
  missing: 0,
  total: totals(100, 10, 0.42, 1),
  last: { at: "2026-12-16T10:00:00Z", state: "measured", spent: totals(100, 10, 0.42, 1) },
  ...patch,
});

describe("costWords", () => {
  it("words a priced total as an estimate", () => {
    expect(costWords(totals(0, 0, 0.42, 1))).toBe("~$0.42");
    expect(costWords(totals(0, 0, 3.2, 1))).toBe("~$3.20");
  });
  it("marks a part without a price, never as zero", () => {
    expect(costWords(totals(0, 0, 0.42, 3, 1))).toBe("~$0.42 + unpriced tokens");
  });
  it("says no price for its model when every response is unpriced", () => {
    expect(costWords(totals(100, 10, 0, 1, 1))).toBe("no price for its model");
    expect(costWords(totals(100, 10, 0, 3, 3))).toBe("no price for its model");
  });
});

describe("spendWords", () => {
  it("says there were no runs, or none since counting began", () => {
    expect(spendWords(undefined, report())).toBe("No runs in this period");
    expect(spendWords(undefined, report("2026-11-01T00:00:00Z", "2026-12-05T00:00:00Z"))).toBe(`No runs since ${fmtDate("2026-12-05T00:00:00Z")}`);
  });
  it("says one run and its tokens and estimate without a last-run part", () => {
    expect(spendWords(spend(), report())).toBe("1 run · 110 tokens · ~$0.42");
  });
  it("reads the documented example", () => {
    const total = totals(700_000, 300_000, 3.2, 10);
    total.cache_read = 400_000;
    const got = spendWords(
      {
        runs: 12,
        measured: 10,
        running: 0,
        missing: 2,
        total,
        last: { at: "2026-12-16T10:00:00Z", state: "measured", spent: totals(100, 10, 0.42, 1) },
      },
      report(),
    );
    expect(got).toBe("12 runs · 1.4M tokens · ~$3.20 · last run ~$0.42 · 2 without usage data");
  });
  it("says when counting began inside the period", () => {
    expect(spendWords(spend(), report("2026-11-01T00:00:00Z", "2026-12-05T00:00:00Z"))).toBe(`1 run since ${fmtDate("2026-12-05T00:00:00Z")} · 110 tokens · ~$0.42`);
  });
  it("counts running runs and the last run's state", () => {
    const got = spendWords(
      spend({ runs: 3, measured: 1, running: 1, missing: 0, last: { at: "2026-12-16T11:00:00Z", state: "running" } }),
      report(),
    );
    expect(got).toBe("3 runs · 110 tokens · ~$0.42 · last run still running · 1 still running");
  });
  it("reads a missing last run and all-missing period without a figure", () => {
    expect(
      spendWords(
        spend({ runs: 2, measured: 0, missing: 2, total: totals(0, 0, 0, 0), last: { at: "2026-12-16T11:00:00Z", state: "missing" } }),
        report(),
      ),
    ).toBe("2 runs · last run without usage data · 2 without usage data");
  });
  it("shows a last run in tokens when its model has no price", () => {
    const total = totals(700_000, 300_000, 0, 3, 3);
    total.cache_read = 400_000;
    expect(
      spendWords(
        spend({
          runs: 3,
          measured: 3,
          total,
          last: { at: "2026-12-16T10:00:00Z", state: "measured", spent: totals(100, 10, 0, 1, 1) },
        }),
        report(),
      ),
    ).toBe("3 runs · 1.4M tokens · no price for its model · last run 110 tokens");
  });
});

const full: ScheduleSpendReport = {
  since: "2026-12-10T00:00:00Z",
  days: 7,
  prompt_counted_since: "2026-12-01T00:00:00Z",
  counted: { claude: "2026-12-01T00:00:00Z", codex: "2026-12-15T00:00:00Z" },
  not_on_windows: ["codex"],
  schedules: { a: spend() },
};

describe("agentSpendWords", () => {
  it("shows an automation's runs when it has any in the period", () => {
    expect(agentSpendWords({ id: "a", agent: "claude" }, full, "Claude Code", false)).toBe("1 run · 110 tokens · ~$0.42");
  });
  it("says usage is not counted for an uncounted agent", () => {
    expect(agentSpendWords({ id: "g", agent: "gemini" }, full, "Gemini", false)).toBe("Usage is not counted for Gemini");
  });
  it("says usage is not counted for Codex on Windows", () => {
    expect(agentSpendWords({ id: "c", agent: "codex" }, full, "Codex", true)).toBe("Usage is not counted for Codex on Windows");
  });
  it("shows a swapped run of an uncounted automation", () => {
    const swapped = { ...full, schedules: { g: spend() } };
    expect(agentSpendWords({ id: "g", agent: "gemini" }, swapped, "Gemini", false)).toBe("1 run · 110 tokens · ~$0.42");
  });
  it("says a counted automation had no runs in the period, or none since its agent's counting began", () => {
    expect(agentSpendWords({ id: "b", agent: "claude" }, full, "Claude Code", false)).toBe("No runs in this period");
    expect(agentSpendWords({ id: "c", agent: "codex" }, full, "Codex", false)).toBe(`No runs since ${fmtDate("2026-12-15T00:00:00Z")}`);
  });
});

describe("promptSpendWords", () => {
  it("shows a prompt automation's runs when it has any in the period", () => {
    expect(promptSpendWords({ id: "a" }, full)).toBe("1 run · 110 tokens · ~$0.42");
  });
  it("shows nothing for a prompt automation with no runs in the period", () => {
    expect(promptSpendWords({ id: "b" }, full)).toBeUndefined();
  });
  it("dates counting from when prompt runs began", () => {
    const late = { ...full, since: "2026-12-11T00:00:00Z", prompt_counted_since: "2026-12-12T00:00:00Z" };
    expect(promptSpendWords({ id: "a" }, late)).toBe(`1 run since ${fmtDate("2026-12-12T00:00:00Z")} · 110 tokens · ~$0.42`);
  });
  it("shows a prompt automation's runs whatever agents are counted", () => {
    expect(promptSpendWords({ id: "a" }, { ...full, counted: {} })).toBe("1 run · 110 tokens · ~$0.42");
  });
});
