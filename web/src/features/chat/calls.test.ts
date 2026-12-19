import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import type { Part, Turn } from "./api";
import { callKey, callStats, callWords, recoveredCalls, recoveredWords, retriesOf } from "./calls";

afterEach(() => setLang("en"));

const turn = (...parts: Turn["parts"]): Turn => ({ role: "assistant", parts });
const bash = (command: string, extra: Partial<Part> = {}) => ({ type: "tool" as const, tool_name: "Bash", input: { command }, output: "", ...extra });
const read = (path: string, extra: Partial<Part> = {}) => ({ type: "tool" as const, tool_name: "Read", input: { file_path: path }, output: "", ...extra });

describe("callKey", () => {
  it("is the tool and its input, to the byte", () => {
    expect(callKey(bash("ls"))).not.toBe(callKey(bash("ls -l")));
    expect(callKey(bash("ls"))).not.toBe(callKey(read("ls")));
    expect(callKey({ type: "tool", tool_name: "Read", input: '{"file_path":"/a"}' })).toBe(callKey({ type: "tool", tool_name: "Read", input: { file_path: "/a" } }));
  });
});

describe("retriesOf", () => {
  it("pairs a failed call with the first later identical call that ended done", () => {
    const parts = [bash("go test", { is_error: true }), read("/a"), bash("go test"), bash("go test")];
    expect([...retriesOf(parts)]).toEqual([[0, 2]]);
  });

  it("does not pair a call with a different tool or input", () => {
    expect([...retriesOf([bash("go test", { is_error: true }), bash("go test -run X")])]).toEqual([]);
    expect([...retriesOf([bash("go test", { is_error: true }), read("go test")])]).toEqual([]);
    expect([...retriesOf([bash("go test", { is_error: true })])]).toEqual([]);
  });

  it("pairs two failures before one fix with that fix", () => {
    const parts = [bash("go test", { is_error: true }), bash("go test", { is_error: true }), bash("go test")];
    expect([...retriesOf(parts)]).toEqual([[0, 2], [1, 2]]);
  });

  it("agrees with recoveredCalls on the same turn", () => {
    const parts = [bash("go test", { is_error: true }), read("/a"), bash("go test")];
    expect([...retriesOf(parts).keys()]).toEqual([...recoveredCalls(parts)]);
  });
});

describe("recoveredCalls", () => {
  it("names a failure a later identical call of the turn ended done", () => {
    const parts = [bash("go test", { is_error: true }), read("/a"), bash("go test")];
    expect([...recoveredCalls(parts)]).toEqual([0]);
  });

  it("keeps a failure fixed any other way unresolved", () => {
    expect([...recoveredCalls([bash("go test", { is_error: true }), bash("go test -run X")])]).toEqual([]);
    expect([...recoveredCalls([bash("go test"), bash("go test", { is_error: true })])]).toEqual([]);
    expect([...recoveredCalls([bash("go test", { is_error: true }), read("go test", { is_error: true })])]).toEqual([]);
    expect([...recoveredCalls([bash("go test", { is_error: true })])]).toEqual([]);
  });

  it("counts a failure fixed twice as fixed once, and both failures when a retry passes after failing again", () => {
    const failedAgain = [bash("go test", { is_error: true }), bash("go test", { is_error: true }), bash("go test")];
    expect([...recoveredCalls(failedAgain)]).toEqual([0, 1]);
    expect([...recoveredCalls([bash("go test", { is_error: true }), bash("go test"), bash("go test")])]).toEqual([0]);
  });
});

describe("callStats", () => {
  it("counts unresolved failures, the failures a retry fixed, and true repeats", () => {
    // the e2e fixture's answer: Read, Edit, a failed go test, then the same go test passed
    const fixture = turn(read("/app.go"), { type: "tool", tool_name: "Edit", input: {} }, { type: "thinking", text: "t" }, bash("go test ./...", { is_error: true }), bash("go test ./..."));
    expect(callStats(fixture)).toEqual({ failed: 0, recovered: 1, repeated: 0 });
  });

  it("keeps a failure no later identical call fixed unresolved", () => {
    expect(callStats(turn(bash("go test", { is_error: true }), bash("ls")))).toEqual({ failed: 1, recovered: 0, repeated: 0 });
  });

  it("counts a call repeating an earlier one exactly, but not a call retrying a failed one", () => {
    expect(callStats(turn(bash("go test"), bash("ls"), bash("go test"), bash("go test")))).toEqual({ failed: 0, recovered: 0, repeated: 2 });
    expect(callStats(turn(read("/a"), read("/a")))).toEqual({ failed: 0, recovered: 0, repeated: 1 });
    expect(callStats(turn(bash("go test", { is_error: true }), bash("go test"), bash("go test")))).toEqual({ failed: 0, recovered: 1, repeated: 1 });
  });

  it("tells tools and inputs apart and ignores text and thinking", () => {
    expect(callStats(turn(bash("ls"), read("ls"), bash("ls -l"), { type: "thinking", text: "ls" }))).toEqual({ failed: 0, recovered: 0, repeated: 0 });
    expect(callStats(turn())).toEqual({ failed: 0, recovered: 0, repeated: 0 });
  });
});

describe("callWords", () => {
  it("says what went wrong and nothing when nothing did", () => {
    expect(callWords({ failed: 0, recovered: 0, repeated: 0 })).toBe("");
    expect(callWords({ failed: 2, recovered: 0, repeated: 0 })).toBe("2 failed");
    expect(callWords({ failed: 1, recovered: 0, repeated: 3 })).toBe("1 failed · 3 repeated");
    expect(callWords({ failed: 0, recovered: 1, repeated: 0 })).toBe("");
  });
});

describe("recoveredWords", () => {
  it("says how many failures a retry fixed", () => {
    expect(recoveredWords(1)).toBe("1 failure fixed on retry");
    expect(recoveredWords(2)).toBe("2 failures fixed on retry");
  });
  it("speaks Russian in Russian", () => {
    setLang("ru");
    expect(recoveredWords(1)).toMatch(/1 ошибка исправлена повтором/);
    expect(recoveredWords(2)).toMatch(/2 ошибки исправлены повтором/);
    expect(recoveredWords(5)).toMatch(/5 ошибок исправлено повтором/);
  });
});
