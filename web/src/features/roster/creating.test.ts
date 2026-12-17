import { describe, expect, it } from "vitest";
import type { Creation, Machine, Session } from "./api";
import { creatingNow, failedWords, stepWords } from "./creating";

const creation = (over: Partial<Creation> = {}): Creation => ({ id: "c1", root: "/p/app", branch: "feature", step: "fetch", started: "2026-12-16T10:00:00Z", ...over });
const machine = (creating: Creation[] = [], sessions: Partial<Session>[] = []): Machine => ({ id: "local", label: "This Mac", state: "connected", sessions, creating }) as unknown as Machine;

describe("stepWords", () => {
  it("says what each step is doing", () => {
    expect(stepWords("queued")).toBe("waiting for another worktree of this repository");
    expect(stepWords("fetch")).toBe("fetching from origin…");
    expect(stepWords("checkout")).toBe("checking out…");
    expect(stepWords("files")).toBe("copying the .worktreeinclude files…");
    expect(stepWords("setup")).toBe("running the setup script…");
    expect(stepWords("agent")).toBe("starting the agent…");
  });
});

describe("failedWords", () => {
  it("names the step that failed and git's words", () => {
    expect(failedWords(creation({ step: "fetch", failed: true, error: "fatal: could not read from remote" }))).toBe("The fetch from origin failed: fatal: could not read from remote");
    expect(failedWords(creation({ step: "checkout", failed: true, error: "git worktree add: fatal: nope" }))).toBe("The checkout failed: git worktree add: fatal: nope");
  });
});

describe("creatingNow", () => {
  it("is true while a creation goes and for a workspace on its creating step, never for a failed one alone", () => {
    expect(creatingNow([machine()])).toBe(false);
    expect(creatingNow([machine([creation({ failed: true, error: "x" })])])).toBe(false);
    expect(creatingNow([machine([creation({ failed: true }), creation({ id: "c2", step: "setup" })])])).toBe(true);
    expect(creatingNow([machine([], [{ creating: "agent" }])])).toBe(true);
  });
});
