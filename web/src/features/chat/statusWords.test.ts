import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import { keptVerb, statusWords } from "./statusWords";

afterEach(() => setLang("en"));

describe("statusWords", () => {
  it("names the spinner's verb while the turn runs, else Working…", () => {
    expect(statusWords("run", "Refactoring")).toBe("Refactoring…");
    expect(statusWords("run", "")).toBe("Working…");
  });
  it("says the agent is waiting, or finished, and nothing for any other state", () => {
    expect(statusWords("input", "Refactoring")).toBe("The agent is waiting for an answer.");
    expect(statusWords("done", "")).toBe("The agent finished.");
    expect(statusWords("idle", "")).toBe("The agent finished.");
    expect(statusWords("", "")).toBe("");
  });
  it("speaks Russian in Russian", () => {
    setLang("ru");
    expect(statusWords("run", "Refactoring")).toBe("Refactoring…");
    expect(statusWords("run", "")).toBe("Работает…");
    expect(statusWords("input", "")).toBe("Агент ждёт ответа.");
    expect(statusWords("done", "")).toBe("Агент закончил.");
  });
  it("never says a time or a count", () => {
    for (const status of ["run", "input", "done", "idle"]) expect(statusWords(status, "Refactoring"), status).not.toMatch(/\d/);
  });
});

describe("keptVerb", () => {
  it("keeps the last verb while the turn runs, the screen's own when it names one", () => {
    expect(keptVerb("Refactoring", "run", "Testing")).toBe("Testing");
    expect(keptVerb("Refactoring", "run", undefined)).toBe("Refactoring");
    expect(keptVerb("", "run", undefined)).toBe("");
  });
  it("forgets the verb once the turn stopped", () => {
    expect(keptVerb("Refactoring", "done", "Testing")).toBe("");
    expect(keptVerb("Refactoring", "input", undefined)).toBe("");
    expect(keptVerb("Refactoring", "", undefined)).toBe("");
  });
});
