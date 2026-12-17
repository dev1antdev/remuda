import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let wake: typeof import("./wakeAgent");
let actions: typeof import("@/app/store").actions;
let n = 0;

beforeAll(async () => {
  vi.stubGlobal("location", { search: "", pathname: "/", hash: "" });
  ({ actions } = await import("@/app/store"));
  wake = await import("./wakeAgent");
});

beforeEach(() => vi.stubGlobal("location", { search: "", pathname: "/", hash: "" }));
afterEach(() => vi.unstubAllGlobals());

const key = () => `m|p${++n}|2026-12-16T09:00:00Z`;

// a server whose wake route answers the job given and whose job read answers the given end (once)
function server(job: { status?: number; body?: unknown; pending?: Promise<Response> }, end?: { ok: boolean; error?: string }) {
  const asked: string[] = [];
  const fetch = vi.fn(async (url: string) => {
    asked.push(url);
    if (url === "/api/panes/wake") {
      if (job.pending) return job.pending;
      return new Response(JSON.stringify(job.body ?? { job: "j1", agents: 1 }), { status: job.status ?? 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ id: "j1", machine: "m", title: "Wake", command: "", started: "", done: true, ok: end?.ok ?? true, error: end?.error, output: "" }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, asked };
}

describe("waking one asleep agent", () => {
  it("wakes once, reports waking while the job runs, then settles when the agent is back", async () => {
    const k = key();
    expect(wake.stateOf(k)).toEqual({ state: "idle" });
    const { fetch, asked } = server({});
    const ok = await wake.wakeAgent("m", "p1", k);
    expect(ok).toBe(true);
    expect(asked).toEqual(["/api/panes/wake", "/api/jobs/j1"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(wake.stateOf(k)).toEqual({ state: "idle" });
    expect(wake.shellOpened(k)).toBe(true); // settled: nothing remounting asks again
  });

  it("joins a wake already in flight for the same sleep instead of sending a second", async () => {
    const k = key();
    let answer: (r: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const { asked } = server({ pending }, { ok: true });
    const first = wake.wakeAgent("m", "p1", k);
    const second = wake.wakeAgent("m", "p1", k);
    expect(wake.stateOf(k).state).toBe("waking");
    answer(new Response(JSON.stringify({ job: "j1", agents: 1 }), { status: 200 }));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(asked.filter((u) => u === "/api/panes/wake")).toHaveLength(1);
  });

  it("keeps the job's error when the wake failed, and wakes again only when asked", async () => {
    const k = key();
    server({}, { ok: false, error: "Claude Code in api is still asleep: it did not start" });
    expect(await wake.wakeAgent("m", "p1", k)).toBe(false);
    expect(wake.stateOf(k)).toEqual({ state: "failed", why: "Claude Code in api is still asleep: it did not start" });
    expect(wake.shellOpened(k)).toBe(false);
    // a second press runs another wake and the record takes it
    server({}, { ok: true });
    expect(await wake.wakeAgent("m", "p1", k)).toBe(true);
    expect(wake.stateOf(k)).toEqual({ state: "idle" });
  });

  it("says an HTTP refusal in a toast and as the failed state", async () => {
    const k = key();
    server({ status: 409, body: { error: "this workspace is going to sleep right now" } });
    const toast = vi.spyOn(actions, "notify").mockImplementation(() => {});
    expect(await wake.wakeAgent("m", "p1", k)).toBe(false);
    expect(toast).toHaveBeenCalledWith("this workspace is going to sleep right now", { error: true });
    expect(wake.stateOf(k)).toEqual({ state: "failed", why: "this workspace is going to sleep right now" });
    toast.mockRestore();
  });

  it("remembers the shell the person opened, and notifies listeners on each change", () => {
    const k = key();
    let calls = 0;
    const off = wake.subscribeWakes(() => {
      calls++;
    });
    const before = wake.wakesVersion();
    wake.markShellOpened(k);
    expect(wake.shellOpened(k)).toBe(true);
    expect(wake.wakesVersion()).toBeGreaterThan(before);
    expect(calls).toBe(1);
    off();
    wake.markShellOpened(key());
    expect(calls).toBe(1);
  });
});
