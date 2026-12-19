import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import { whenShort } from "@/lib/time";
import type { EventKind, Timeline, TimelineEvent } from "./timeline";
import { columnHead, columnWords, eventWords, kindWords, moreWords, notableHead, nothingNotable, spanWords, summaryWords, trackLabel } from "./timelineWords";

afterEach(() => setLang("en"));

const T0 = Date.parse("2026-10-24T10:00:00.000Z");
const at = (s: number) => T0 + s * 1000;
const ev = (extra: Partial<TimelineEvent>): TimelineEvent => ({ key: "k", kind: "tool", at: at(2), x: 0.1, turn: "a1", name: "", what: "", file: false, ...extra });
const line = (extra: Partial<Timeline> = {}): Timeline => ({ segments: [], events: [], start: at(0), end: at(60), prompts: 2, calls: 5, failed: 0, fixed: 0, questions: 0, waits: 0, total: 60, ...extra });

describe("kindWords", () => {
  it("names every kind in English", () => {
    const names: [EventKind, string][] = [
      ["prompt", "Prompt"],
      ["read", "Read"],
      ["edit", "Edit"],
      ["command", "Command"],
      ["tool", "Tool"],
      ["failure", "Failed"],
      ["retry", "Retry"],
      ["question", "Question"],
      ["compaction", "Compacted"],
      ["completion", "Finished"],
    ];
    for (const [kind, word] of names) expect(kindWords(kind), kind).toBe(word);
  });
});

describe("eventWords", () => {
  it("names a call's tool, its file under the folder, how long it took and how it stands", () => {
    expect(eventWords(ev({ kind: "read", name: "Read", what: "/w/app/src/a.go", file: true }), "/w/app")).toBe("Read · src/a.go");
    expect(eventWords(ev({ kind: "command", name: "Bash", what: "go test ./...", took: 2 }), "/w")).toBe("Bash · go test ./... · 2.0 s");
    expect(eventWords(ev({ kind: "command", name: "Bash", what: "make", state: "running" }), "/w")).toBe("Bash · make · running");
    expect(eventWords(ev({ kind: "read", name: "Read", what: "/w/a", file: true, state: "unanswered" }), "/w")).toBe("Read · a · no result");
    expect(eventWords(ev({ kind: "failure", name: "Bash", what: "go test", state: "fixed" }), "/w")).toBe("Bash · go test · fixed on retry");
  });

  it("names a prompt, a sent message, a compaction and a completion without claiming success", () => {
    expect(eventWords(ev({ kind: "prompt", what: "Fix the tests" }), "/w")).toBe("Fix the tests");
    expect(eventWords(ev({ kind: "prompt", what: "Show it", sent: true }), "/w")).toBe("Show it · sent while it worked");
    expect(eventWords(ev({ kind: "compaction" }), "/w")).toBe("the conversation went on from a summary of the one before");
    expect(eventWords(ev({ kind: "completion", took: 90 }), "/w")).toBe("1 min 30 s");
    expect(kindWords("completion")).not.toMatch(/success/i);
  });
});

describe("columnWords", () => {
  it("names one event by kind, words and time", () => {
    const e = ev({ kind: "failure", name: "Bash", what: "go test", state: "fixed", at: at(5) });
    expect(columnWords({ index: 0, x: 0.05, events: [e], mark: "retry" }, "/w")).toBe(`Failed · Bash · go test · fixed on retry · ${whenShort(at(5))}`);
  });

  it("sums several events by span, count, failures and questions", () => {
    const events = [
      ev({ key: "a", kind: "failure", at: at(10), name: "Bash", what: "go test" }),
      ev({ key: "b", kind: "failure", at: at(12), name: "Bash", what: "go test", state: "fixed" }),
      ev({ key: "c", kind: "question", at: at(15) }),
      ev({ key: "d", kind: "read", at: at(20), name: "Read", what: "/w/a", file: true }),
    ];
    expect(columnWords({ index: 3, x: 0.3, events, mark: "failure" }, "/w")).toBe(
      `${whenShort(at(10))}–${whenShort(at(20))} · 4 events · 1 failed · 1 failure fixed on retry · 1 question`,
    );
  });
});

describe("summaryWords and the track's label", () => {
  it("drops zero counts, and says how many failed, were fixed and were asked", () => {
    expect(summaryWords(line())).toBe("2 prompts · 5 calls");
    expect(summaryWords(line({ prompts: 1, calls: 21, failed: 2, fixed: 1, questions: 3 }))).toBe("1 prompt · 21 calls · 2 failed · 1 failure fixed on retry · 3 questions");
  });

  it("labels the track with the summary and the breaks only when there were any", () => {
    expect(trackLabel(line())).toBe("Session timeline: 2 prompts · 5 calls; a gap over 10 min is drawn as 10. The arrow keys pick a stretch, Enter lists its events.");
    expect(trackLabel(line({ waits: 2 }))).toBe("Session timeline: 2 prompts · 5 calls · 2 breaks over 30 min; a gap over 10 min is drawn as 10. The arrow keys pick a stretch, Enter lists its events.");
  });

  it("spans, heads and the rest's words", () => {
    expect(spanWords(line())).toBe(`${whenShort(at(0))}–${whenShort(at(60))}`);
    expect(notableHead(0)).toBe("Worth a look");
    expect(notableHead(3)).toBe("Worth a look · 3");
    expect(nothingNotable()).toBe("Nothing failed and nothing was asked.");
    const events = [ev({ at: at(10) }), ev({ at: at(20) }), ev({ at: at(30) })];
    expect(columnHead({ index: 0, x: 0.05, events, mark: "read" })).toBe(`${whenShort(at(10))}–${whenShort(at(30))} · 3 events`);
    expect(moreWords(4)).toBe("+4 more");
  });
});

describe("in Russian", () => {
  it("speaks the count words with the right plural forms", () => {
    setLang("ru");
    expect(summaryWords(line({ prompts: 1, calls: 21, failed: 2, fixed: 5, questions: 3 }))).toBe("1 промпт · 21 вызов · 2 с ошибкой · 5 ошибок исправлено повтором · 3 вопроса");
    expect(kindWords("failure")).toBe("Ошибка");
    expect(nothingNotable()).toBe("Ничего не упало и вопросов не было.");
  });
});
