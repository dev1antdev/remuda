import { describe, expect, it } from "vitest";
import type { Question } from "@/features/chat/api";
import { MAX_ASKING, askedOf, commandOf, dialogKind, questionLine, sameQuestions, type Asked } from "./questions";

const ask = (text: string, labels: string[], over: Partial<Question> = {}): Question => ({
  text,
  key: "k",
  options: labels.map((label, i) => ({ n: i + 1, label, picked: i === 0 })),
  ...over,
});

describe("questionLine", () => {
  it("holds up the dialog's head and the first line of its detail", () => {
    expect(questionLine({ text: "Bash command\nrm -rf build\nclean the build\nDo you want to proceed?", key: "k", options: [] })).toBe("Bash command · rm -rf build");
  });

  it("holds the asking line when the dialog has no head, nothing without a dialog", () => {
    expect(questionLine({ text: "Which database?", key: "k", options: [] })).toBe("Which database?");
    expect(questionLine(null)).toBe("");
  });

});

describe("dialogKind", () => {
  it("reads a permission request: Claude Code's Bash and Edit prompts, the trust prompt and opencode's dialog", () => {
    const bash = ask("Bash command\n\nrm -rf build\nRemove the build folder\n\nDo you want to proceed?", [
      "Yes",
      "Yes, and don't ask again for rm commands in /Users/me/project",
      "No, and tell Claude what to do differently (esc)",
    ]);
    expect(dialogKind(bash)).toBe("permission");
    const edit = ask("Edit file\nsrc/app.ts\n\n1  const a = 1;\n2 -const b = 2;\n2 +const b = 3;\n\nDo you want to make this edit to app.ts?", [
      "Yes",
      "Yes, allow all edits during this session (shift+tab)",
      "No, and tell Claude what to do differently (esc)",
    ]);
    expect(dialogKind(edit)).toBe("permission");
    const trust = ask(
      "Accessing workspace:\n\n/Users/me/.herdr/worktrees/run/repo/task-test-hello\n\nQuick safety check: Is this a project you created or one you trust? (Like your\nown code, a well-known open source project, or work from your team). If not,\ntake a moment to review what's in this folder first.",
      ["No, exit", "Yes, I trust this folder"],
    );
    expect(dialogKind(trust)).toBe("permission");
    const opencode = ask("read the file .env and tell me what FOO is\n\n△ Permission required\n\n$ ls -la /private/tmp/oc-perm", ["Allow once", "Always allow", "Reject"], { axis: "horizontal" });
    expect(dialogKind(opencode)).toBe("permission");
  });

  it("reads a question: an AskUserQuestion's choices, single or multi, even when worded like a permission", () => {
    const single = ask("Which storage should the feed use?\n\nStorage", ["A JSON file Simple, 300 entries, rewritten whole", "SQLite The tasks database is there already", "Type something."]);
    expect(dialogKind(single)).toBe("question");
    const multi = ask("Which features should ship?", ["[ ] Search Find things across machines", "[✔] Export Save a conversation as Markdown", "[ ] Type something"], { multi: true });
    expect(dialogKind(multi)).toBe("question");
    const worded = ask("Do you want to add tests?", ["Yes", "No", "Type something."]);
    expect(dialogKind(worded)).toBe("question");
  });

  it("says unknown for anything else", () => {
    expect(dialogKind(ask("Pick one", ["Apply", "Skip"]))).toBe("unknown");
  });
});

describe("commandOf", () => {
  const q = (text: string): Question => ({ text, key: "k", options: [] });

  it("reads the command from the dialog's own words: Claude Code's Bash command head, opencode's Permission required", () => {
    expect(commandOf(q("Bash command\n\nrm -rf build\nRemove the build folder\n\nDo you want to proceed?"))).toEqual({ command: "rm -rf build", head: "Bash command" });
    expect(commandOf(q("Bash command\ngo build ./...\nbuild the app\nDo you want to proceed?"))).toEqual({ command: "go build ./...", head: "Bash command" });
    expect(commandOf(q("read the file .env and tell me what FOO is\n\n△ Permission required\n\n$ ls -la /private/tmp/oc-perm"))).toEqual({ command: "ls -la /private/tmp/oc-perm", head: "" });
  });

  it("names no command for anything else: a Bash dialog with no command, an edit, a question, the trust prompt, a bare dollar", () => {
    for (const text of [
      "Bash command\nDo you want to proceed?",
      "Edit file\nsrc/app.ts\n\nDo you want to make this edit to app.ts?",
      "Which database?",
      "Accessing workspace:\n\n/tmp/repo\n\nQuick safety check: Is this a project you created or one you trust?",
      "Pick a plan\n\n$ 5 a month\n\nWhich one?",
      "What should I do?\n\n$ ls -la",
    ])
      expect(commandOf(q(text))).toEqual({ command: "", head: "" });
    expect(commandOf(null)).toEqual({ command: "", head: "" });
  });

  it("cuts a long command to the length a line holds", () => {
    const long = "echo " + "a".repeat(200);
    const { command, head } = commandOf(q(`Bash command\n${long}\n\nDo you want to proceed?`));
    expect(head).toBe("Bash command");
    expect(Array.from(command).length).toBeLessThan(long.length);
    expect(command.endsWith("…")).toBe(true);
  });
});

describe("sameQuestions", () => {
  const at = (line: string, kind: Asked["kind"] = "unknown", command = "", head = ""): Asked => ({ line, kind, command, head });

  it("tells an unchanged reading of the questions from a new one, its kind and command included", () => {
    const a = new Map([["local|w1:p1", at("Bash command · rm -rf build", "permission")]]);
    expect(sameQuestions(a, new Map(a))).toBe(true);
    expect(sameQuestions(a, new Map([["local|w1:p1", at("Bash command · ls", "permission")]]))).toBe(false);
    expect(sameQuestions(a, new Map([["local|w1:p1", at("Bash command · rm -rf build", "unknown")]]))).toBe(false);
    expect(sameQuestions(a, new Map([["local|w1:p1", at("Bash command · rm -rf build", "permission", "rm -rf build", "Bash command")]]))).toBe(false);
    expect(sameQuestions(a, new Map())).toBe(false);
    expect(sameQuestions(new Map(), new Map())).toBe(true);
  });
});

describe("askedOf", () => {
  it("reads the first MAX_ASKING panes, and signs who they are so a round starts again only when that changes", () => {
    const askers = Array.from({ length: MAX_ASKING + 3 }, (_, i) => ({ key: `local|w${i}:p1`, machine: "local", pane: `w${i}:p1` }));
    const { wanted, signature } = askedOf(askers);
    expect(wanted).toHaveLength(MAX_ASKING);
    expect(signature).toBe(askedOf(askers.slice(0, MAX_ASKING)).signature);
    expect(askedOf([]).signature).toBe("");
  });
});
