import { describe, expect, it } from "vitest";
import { createGate, parseOsc52, type PendingWrite } from "./osc52";

describe("parseOsc52", () => {
  it("reads the text of a base64 payload, whatever the clipboard the program names", () => {
    expect(parseOsc52("c;aGVsbG8=")).toBe("hello");
    expect(parseOsc52("p;0J/RgNC40LLQtdGC")).toBe("Привет");
    expect(parseOsc52(";aGk=")).toBe("hi");
  });
  it("knows nothing of a clear request, a read, a malformed payload or one too large", () => {
    expect(parseOsc52("c;")).toBeNull();
    expect(parseOsc52("c;?")).toBeNull();
    expect(parseOsc52("c;not base64!")).toBeNull();
    expect(parseOsc52("c;////")).toBeNull(); // bytes that are not UTF-8
    expect(parseOsc52("c;" + "A".repeat(1_400_001))).toBeNull();
    expect(parseOsc52("c")).toBeNull(); // no separator
  });
});

// clock is the gate's time and its timers, driven by hand
function clock() {
  let now = 0;
  let id = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  return {
    now: () => now,
    schedule: (fn: () => void, ms: number) => {
      const timer = { at: now + ms, fn, id: id++ };
      timers.push(timer);
      return () => {
        const at = timers.indexOf(timer);
        if (at >= 0) timers.splice(at, 1);
      };
    },
    advance: (ms: number) => {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now) {
          timers.splice(timers.indexOf(timer), 1);
          timer.fn();
        }
      }
    },
  };
}

// flush lets the promise a settled write returns reach its then
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// harness wires the gate to a fake browser: writes it starts, a clipboard that may refuse them, a fallback copy
function harness({ copyWorks = true, canWrite = true } = {}) {
  const c = clock();
  const writes: { text: string | null; settle: (text: string) => Promise<boolean>; resolve: (ok: boolean) => void; reject: () => void; rejected: boolean }[] = [];
  const copied: number[] = [];
  const copies: string[] = [];
  let failures = 0;
  const writePending = () => {
    const write = {
      text: null as string | null,
      rejected: false,
      resolve: (_: boolean) => {},
      reject: () => {},
      settle: (_text: string): Promise<boolean> => Promise.resolve(false),
    };
    write.settle = (text: string) =>
      new Promise<boolean>((resolve) => {
        write.text = text;
        write.resolve = resolve;
      });
    write.reject = () => (write.rejected = true);
    writes.push(write);
    return write as PendingWrite;
  };
  const gate = createGate({
    now: c.now,
    schedule: c.schedule,
    writePending: canWrite ? writePending : () => null,
    copyNow: async (text) => {
      copies.push(text);
      return copyWorks;
    },
    onCopied: (n) => copied.push(n),
    onFailed: () => (failures += 1),
  });
  return { gate, c, writes, copied, copies, failures: () => failures };
}

describe("the clipboard gate", () => {
  it("writes the text an OSC 52 carries after a drag's release", async () => {
    const h = harness();
    h.gate.prepare();
    h.gate.authorize();
    h.gate.offer("hello");
    expect(h.writes[0]!.text).toBe("hello");
    h.writes[0]!.resolve(true);
    await flush();
    expect(h.copied).toEqual([5]);
  });

  it("swallows an OSC 52 with no drag release before it", () => {
    const h = harness();
    h.gate.prepare();
    h.gate.offer("hello");
    expect(h.writes[0]!.text).toBeNull();
    expect(h.copied).toEqual([]);
  });

  it("swallows one that arrives after the two seconds", () => {
    const h = harness();
    h.gate.prepare();
    h.gate.authorize();
    h.c.advance(2001);
    h.gate.offer("hello");
    expect(h.writes[0]!.text).toBeNull();
    expect(h.writes[0]!.rejected).toBe(true);
  });

  it("takes one write per drag: a second OSC 52 is swallowed", async () => {
    const h = harness();
    h.gate.prepare();
    h.gate.authorize();
    h.gate.offer("a");
    h.writes[0]!.resolve(true);
    await flush();
    h.gate.offer("b");
    expect(h.writes[0]!.text).toBe("a");
    expect(h.copied).toEqual([1]);
  });

  it("drops the write a click's release cancels", () => {
    const h = harness();
    h.gate.prepare();
    h.gate.cancel();
    expect(h.writes[0]!.rejected).toBe(true);
    h.gate.offer("hello");
    expect(h.writes[0]!.text).toBeNull();
  });

  it("falls back to the browser's own copy when the prepared write is refused", async () => {
    const h = harness();
    h.gate.prepare();
    h.gate.authorize();
    h.gate.offer("hi");
    h.writes[0]!.resolve(false);
    await flush();
    expect(h.copies).toEqual(["hi"]);
    expect(h.copied).toEqual([2]);
  });

  it("says so when both the prepared write and the fallback fail", async () => {
    const h = harness({ copyWorks: false });
    h.gate.prepare();
    h.gate.authorize();
    h.gate.offer("hi");
    h.writes[0]!.resolve(false);
    await flush();
    expect(h.failures()).toBe(1);
    expect(h.copied).toEqual([]);
  });

  it("copies when the browser can start no write at all", async () => {
    const h = harness({ canWrite: false });
    h.gate.prepare();
    h.gate.authorize();
    h.gate.offer("hi");
    await flush();
    expect(h.writes).toEqual([]);
    expect(h.copies).toEqual(["hi"]);
    expect(h.copied).toEqual([2]);
  });
});
