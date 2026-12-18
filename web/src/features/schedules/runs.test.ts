import { describe, expect, it } from "vitest";
import type { Schedule } from "./api";
import { overview, resultTone, resultWords } from "./runs";
import { NEVER } from "./cron";

describe("a schedule's last run", () => {
  it("says a skip in the page's words, else the server's result", () => {
    expect(resultWords({ skipped: "working", last_result: "skipped: its previous agent (w5:p2) is still working" })).toBe("skipped: the agent is still working");
    expect(resultWords({ skipped: "asking" })).toBe("skipped: the agent waits for an answer");
    expect(resultWords({ skipped: "running" })).toBe("skipped: the previous run is still on its way");
    expect(resultWords({ skipped: "limit", last_result: "skipped: Codex's 5 h window is at 97 % until Nov 12 16:50" })).toBe("skipped: its agent's plan window is nearly spent");
    expect(resultWords({ last_result: "sent to api · w3:p1" })).toBe("sent to api · w3:p1");
    expect(resultWords({})).toBe("");
  });
  it("colours a skip quietly, a run that went green, a failure red", () => {
    expect(resultTone({ skipped: "starting", last_ok: true })).toBe("skip");
    expect(resultTone({ last_ok: true })).toBe("ok");
    expect(resultTone({ last_ok: false })).toBe("bad");
  });
});

const schedule = (over: Partial<Schedule>): Schedule => ({ machine: "local", dir: "/w/app", label: "Check", cron: "0 9 * * *", prompt: "go", enabled: true, ...over });

describe("overview", () => {
  it("has no overview without automations", () => {
    expect(overview([])).toBeNull();
  });

  it("names the soonest enabled run and the latest run with its words and tone", () => {
    const items = [
      schedule({ label: "later", next: "2026-12-19T10:00:00Z", last_run: "2026-12-18T08:00:00Z", last_ok: true, last_result: "sent" }),
      schedule({ label: "soon", next: "2026-12-19T09:00:00Z", last_run: "2026-12-18T09:00:00Z", last_ok: false, last_result: "exit 1" }),
      schedule({ label: "off", enabled: false, next: "2026-12-19T08:00:00Z" }),
    ];
    expect(overview(items)).toEqual({
      next: { label: "soon", at: "2026-12-19T09:00:00Z" },
      last: { label: "soon", at: "2026-12-18T09:00:00Z", words: "exit 1", tone: "bad" },
      off: false,
    });
  });

  it("skips zero times and says when every automation is off", () => {
    const items = [schedule({ label: "off", enabled: false, next: NEVER, last_run: NEVER, last_ok: true })];
    expect(overview(items)).toEqual({ next: undefined, last: undefined, off: true });
  });
});
