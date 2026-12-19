import { describe, expect, it } from "vitest";
import type { Part, Turn } from "./api";
import { columnAt, columns, columnOf, COMPACTION_PREFIX, LONG_WAIT_MS, MAX_COLUMNS, MIN_COLUMNS, notable, SQUEEZE_MS, squeezer, stepColumn, stepRow, timeline, type Column, type EventKind, type Timeline, type TimelineEvent } from "./timeline";

const T0 = Date.parse("2026-10-24T10:00:00.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const user = (s: number, text: string, id = `u${s}`): Turn => ({ role: "user", ts: at(s), ids: [id], parts: [{ type: "text", text }] });
const answer = (s: number, took: number | undefined, parts: Part[], id = `a${s}`): Turn => ({ role: "assistant", ts: at(s), ids: [id], ...(took === undefined ? {} : { took }), parts });
const call = (name: string, input: unknown, extra: Partial<Part> = {}): Part => ({ type: "tool", tool_name: name, input, output: "ok", ...extra });

const ev = (key: string, kind: EventKind, x: number, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({ key, kind, at: 0, x, turn: "t", name: "", what: "", file: false, ...extra });
const fake = (events: TimelineEvent[]): Timeline => ({ segments: [], events, start: 0, end: 1, prompts: 0, calls: 0, failed: 0, fixed: 0, questions: 0, waits: 0, total: 0 });
const mk = (i: number): Column => ({ index: i, x: (i + 0.5) / 12, events: [], mark: "read" });

describe("timeline", () => {
  it("records one event per prompt, tool call and completion, each with the turn that holds it", () => {
    const line = timeline(
      [
        user(0, "go", "u0"),
        answer(
          1,
          30,
          [
            call("Read", { file_path: "/w/a.go" }, { at: at(2) }),
            call("Grep", { pattern: "x" }, { at: at(3) }),
            call("Edit", { file_path: "/w/a.go" }, { at: at(4) }),
            call("apply_patch", { input: "patch" }, { at: at(5) }),
            call("Bash", { command: "go test" }, { at: at(6) }),
            call("exec_command", { cmd: "ls" }, { at: at(7) }),
            call("TodoWrite", { todos: [] }, { at: at(8) }),
            call("Agent", { description: "x" }, { at: at(9) }),
            call("AskUserQuestion", { questions: [] }, { at: at(10) }),
          ],
          "a1",
        ),
      ],
      { live: false },
    );
    expect(line.events.map((e) => [e.kind, e.turn])).toEqual([
      ["prompt", "u0"],
      ["read", "a1"],
      ["read", "a1"],
      ["edit", "a1"],
      ["edit", "a1"],
      ["command", "a1"],
      ["command", "a1"],
      ["tool", "a1"],
      ["tool", "a1"],
      ["question", "a1"],
      ["completion", "a1"],
    ]);
    expect(line.prompts).toBe(1);
    expect(line.calls).toBe(9);
    expect(line.questions).toBe(1);
  });

  it("marks a compaction instead of a prompt and a queued message as a sent prompt", () => {
    const line = timeline(
      [
        user(0, `${COMPACTION_PREFIX} from something`, "u0"),
        answer(1, 0, [{ type: "queued", text: "sent later", at: at(5) }], "a1"),
        { role: "user", ts: at(1500), ids: ["u1500"], parts: [{ type: "text", text: "next" }, { type: "queued", text: "while worked", at: at(1505) }] },
      ],
      { live: false },
    );
    expect(line.events.map((e) => [e.kind, e.turn, !!e.sent])).toEqual([
      ["compaction", "u0", false],
      ["prompt", "a1", true],
      ["prompt", "u1500", false],
      ["prompt", "u1500", true],
    ]);
    expect(line.prompts).toBe(1);
  });

  it("counts a failure a later identical call ended as fixed, and lists the retry and the failure newest first", () => {
    const fail = call("Bash", { command: "go test ./..." }, { at: at(5), is_error: true, output: "\n--- FAIL: TestScreens\n    x_test.go:12" });
    const retry = call("Bash", { command: "go test ./..." }, { at: at(9), took: 4 });
    const line = timeline([user(0, "go"), answer(1, 20, [fail, retry], "a1")], { live: false });
    expect(line.events.find((e) => e.kind === "failure")).toMatchObject({ state: "fixed", output: "--- FAIL: TestScreens", turn: "a1" });
    expect(line.events.find((e) => e.kind === "retry")).toMatchObject({ name: "Bash", what: "go test ./...", turn: "a1" });
    expect(line.failed).toBe(0);
    expect(line.fixed).toBe(1);
    expect(notable(line).map((e) => e.kind)).toEqual(["retry", "failure"]);
  });

  it("keeps a failure unresolved when the later call has a different command", () => {
    const line = timeline(
      [
        user(0, "go"),
        answer(1, 20, [call("Bash", { command: "go test ./..." }, { at: at(5), is_error: true, output: "fail" }), call("Bash", { command: "go test -run X" }, { at: at(9) })], "a1"),
      ],
      { live: false },
    );
    expect(line.events.find((e) => e.kind === "failure")).toMatchObject({ output: "fail" });
    expect(line.events.find((e) => e.kind === "failure")?.state).toBeUndefined();
    expect(line.events.find((e) => e.kind === "command")?.what).toBe("go test -run X");
    expect(line.failed).toBe(1);
    expect(line.fixed).toBe(0);
  });

  it("calls a call still open while live running, and at rest unanswered with the completion present", () => {
    const parts: Part[] = [{ type: "tool", tool_name: "Bash", input: { command: "make e2e" }, at: at(3) }];
    const turns = [user(0, "go"), answer(1, 12, parts, "a1")];
    const live = timeline(turns, { live: true });
    expect(live.events.find((e) => e.kind === "command")?.state).toBe("running");
    expect(live.events.some((e) => e.kind === "completion")).toBe(false);
    const settled = timeline(turns, { live: false });
    expect(settled.events.find((e) => e.kind === "command")?.state).toBe("unanswered");
    expect(settled.events.find((e) => e.kind === "completion")).toMatchObject({ at: T0 + 12_000, turn: "a1", took: 12 });
  });

  it("draws nothing for a gap and counts only recorded events", () => {
    const line = timeline(
      [user(0, "a"), answer(1, 10, [call("Read", { file_path: "/w/a" }, { at: at(2) })], "a1"), user(2 * 3600, "b"), answer(2 * 3600 + 1, 5, [], "a2")],
      { live: false },
    );
    expect(line.events.map((e) => e.kind)).toEqual(["prompt", "read", "completion", "prompt", "completion"]);
    expect(line.events).toHaveLength(2 + 1 + 2);
    expect(line.waits).toBe(1);
    const kinds: EventKind[] = ["prompt", "read", "edit", "command", "tool", "failure", "retry", "question", "compaction", "completion"];
    expect(line.events.every((e) => kinds.includes(e.kind))).toBe(true);
  });

  it("places an untimed call at its turn's time, skips a part with no time at all, and squeezes long gaps", () => {
    const line = timeline(
      [
        user(0, "a"),
        answer(1, 20, [call("Read", { file_path: "/w/a" }, { output: "ok" }), call("Edit", { file_path: "/w/a" }, { at: at(4) })], "a1"),
        { role: "assistant", ids: ["aX"], parts: [{ type: "tool", tool_name: "Bash", input: { command: "late" }, output: "ok" }] },
      ],
      { live: false },
    );
    expect(line.events.map((e) => [e.kind, e.at])).toEqual([
      ["prompt", T0],
      ["read", T0 + 1000],
      ["edit", T0 + 4000],
      ["completion", T0 + 20_000],
    ]);
    expect(line.events.some((e) => e.what === "late")).toBe(false);

    const squeezed = timeline([user(0, "a"), answer(1, 60, [], "a1"), user(2 * 3600, "b"), answer(2 * 3600 + 1, 60, [], "a2")], { live: false });
    expect(squeezed.events.map((e) => e.at)).toEqual([T0, T0 + 60_000, T0 + 2 * 3600_000, T0 + 2 * 3600_000 + 60_000]);
    const span = 60_000 + SQUEEZE_MS + 60_000;
    expect(squeezed.events[1]!.x).toBeCloseTo(60_000 / span);
    expect(squeezed.events[2]!.x).toBeCloseTo((60_000 + SQUEEZE_MS) / span);
    expect(squeezed.total).toBe(2 * 3600 + 60);
    expect(LONG_WAIT_MS).toBe(30 * 60 * 1000);
  });

  it("groups events into columns with the strongest kind's mark, clamped between twelve and a hundred and sixty", () => {
    const strongest = ["failure", "question", "retry", "compaction", "prompt", "command", "edit", "read", "tool", "completion"] as const;
    for (let i = 0; i < strongest.length; i++) {
      const events = strongest.slice(i).map((kind, j) => ev(`e${j}`, kind, 0.01));
      expect(columns(fake(events), MIN_COLUMNS)[0]!.mark, strongest[i]).toBe(strongest[i]);
    }
    expect(columns(fake([ev("a", "failure", 0.01), ev("b", "question", 0.01)]), MIN_COLUMNS)[0]!.mark).toBe("failure");
    expect(columns(fake([ev("a", "failure", 0.01, { state: "fixed" }), ev("b", "read", 0.01)]), MIN_COLUMNS)[0]!.mark).toBe("retry");
    expect(columns(fake([ev("a", "question", 0.01), ev("b", "retry", 0.01)]), MIN_COLUMNS)[0]!.mark).toBe("question");

    const wide = columns(fake([ev("a", "read", 0.999)]), 1000);
    expect(wide[0]!.index).toBe(MAX_COLUMNS - 1);
    expect(columns(fake([ev("a", "read", 0.999)]), 0)[0]!.index).toBe(MIN_COLUMNS - 1);
    const grouped = columns(fake([ev("a", "read", 0.01), ev("b", "edit", 0.02), ev("c", "read", 0.5)]), MIN_COLUMNS);
    expect(grouped.map((c) => [c.index, c.events.map((e) => e.key), c.mark])).toEqual([
      [0, ["a", "b"], "edit"],
      [6, ["c"], "read"],
    ]);
  });

  it("picks the nearest column within sixteen pixels and walks the non-empty ones", () => {
    const cols = [mk(2), mk(5), mk(8)];
    const wide = cols.map((c, i) => ({ ...c, x: 0.25 + i * 0.25 }));
    expect(columnAt(wide, 0.25, 400)).toBe(wide[0]);
    expect(columnAt(wide, 0.26, 400)).toBe(wide[0]);
    expect(columnAt(wide, 0.5, 400)).toBe(wide[1]);
    expect(columnAt(wide, 0.375, 400)).toBeNull();
    expect(columnAt(wide, 0.1, 400)).toBeNull();
    expect(columnAt(wide, 0.25, 0)).toBeNull();
    expect(columnAt([], 0.25, 400)).toBeNull();
    expect(stepColumn([], null, "ArrowRight")).toBeNull();
    expect(stepColumn(cols, null, "ArrowRight")?.index).toBe(2);
    expect(stepColumn(cols, null, "Home")?.index).toBe(2);
    expect(stepColumn(cols, null, "ArrowLeft")?.index).toBe(8);
    expect(stepColumn(cols, null, "End")?.index).toBe(8);
    expect(stepColumn(cols, 2, "ArrowRight")?.index).toBe(5);
    expect(stepColumn(cols, 5, "ArrowLeft")?.index).toBe(2);
    expect(stepColumn(cols, 2, "ArrowLeft")?.index).toBe(2);
    expect(stepColumn(cols, 8, "ArrowRight")?.index).toBe(8);
    expect(stepColumn(cols, 5, "Home")?.index).toBe(2);
    expect(stepColumn(cols, 5, "End")?.index).toBe(8);
    expect(stepColumn(cols, 999, "ArrowRight")?.index).toBe(2);
  });

  it("walks the list's rows by arrow, Home and End, never wrapping and skipping a row that cannot jump", () => {
    const rows = [ev("a", "read", 0), ev("b", "read", 0, { turn: "" }), ev("c", "read", 0), ev("d", "read", 0)];
    expect(stepRow([], -1, "ArrowDown")).toBe(-1);
    expect(stepRow(rows, -1, "ArrowDown")).toBe(0);
    expect(stepRow(rows, -1, "ArrowUp")).toBe(3);
    expect(stepRow(rows, 0, "ArrowDown")).toBe(2);
    expect(stepRow(rows, 2, "ArrowUp")).toBe(0);
    expect(stepRow(rows, 0, "ArrowUp")).toBe(-1);
    expect(stepRow(rows, 3, "ArrowDown")).toBe(-1);
    expect(stepRow(rows, 2, "Home")).toBe(0);
    expect(stepRow(rows, 0, "End")).toBe(3);
    expect(stepRow([ev("x", "read", 0, { turn: "" })], -1, "ArrowDown")).toBe(-1);
  });

  it("finds the picked event's column across a rebuilt model with another event appended", () => {
    const first = timeline([user(0, "go"), answer(1, 20, [call("Read", { file_path: "/w/a" }, { at: at(2) })], "a1")], { live: false });
    const key = first.events.find((e) => e.kind === "read")!.key;
    const before = columns(first, 12);
    expect(columnOf(before, key)?.events.some((e) => e.key === key)).toBe(true);
    const second = timeline([user(0, "go"), answer(1, 20, [call("Read", { file_path: "/w/a" }, { at: at(2) }), call("Read", { file_path: "/w/b" }, { at: at(3) })], "a1")], { live: false });
    expect(columnOf(columns(second, 12), key)).not.toBeNull();
    expect(columnOf(before, null)).toBeNull();
    expect(columnOf(before, "missing")).toBeNull();
  });

  it("stays bounded on a thousand prompts and twenty thousand calls", () => {
    const turns: Turn[] = [];
    for (let i = 0; i < 1000; i++) {
      const base = i * 60;
      turns.push(user(base, `prompt ${i}`, `u${i}`));
      const parts: Part[] = [];
      for (let j = 0; j < 20; j++) {
        const failed = j === 5 && i % 10 === 0;
        parts.push(call("Bash", { command: `go test ${i}-${j}` }, { at: at(base + j), ...(failed ? { is_error: true, output: "fail" } : {}) }));
      }
      turns.push(answer(base + 0.5, 25, parts, `a${i}`));
    }
    const line = timeline(turns, { live: false });
    expect(line.events).toHaveLength(1000 * (1 + 20 + 1));
    expect(line.prompts).toBe(1000);
    expect(line.calls).toBe(20_000);
    expect(line.failed).toBe(100);
    expect(notable(line)).toHaveLength(100);
    expect(columns(line, 160).length).toBeLessThanOrEqual(MAX_COLUMNS);
    expect(columns(line, 160).reduce((n, c) => n + c.events.length, 0)).toBe(line.events.length);
  });

  it("is empty on a clean, stampless or one-turn conversation", () => {
    expect(timeline([], { live: false })).toEqual({ segments: [], events: [], start: 0, end: 0, prompts: 0, calls: 0, failed: 0, fixed: 0, questions: 0, waits: 0, total: 0 });
    expect(timeline([user(0, "hi")], { live: false }).segments).toEqual([]);
    expect(timeline([{ role: "user", parts: [{ type: "text", text: "no stamp" }] }], { live: false }).events).toEqual([]);
  });
});

describe("squeezer", () => {
  it("draws a gap over ten minutes as ten and keeps time inside a span proportional", () => {
    const place = squeezer([0, 1000, 1000 + SQUEEZE_MS * 3, 1000 + SQUEEZE_MS * 3 + 1000]);
    expect(place(500)).toBeCloseTo(500 / (2000 + SQUEEZE_MS));
    expect(place(1000 + SQUEEZE_MS * 3)).toBeCloseTo((1000 + SQUEEZE_MS) / (2000 + SQUEEZE_MS));
    expect(place(-5)).toBe(0);
    expect(place(10 ** 15)).toBe(1);
    expect(squeezer([])(5)).toBe(0);
  });
});
