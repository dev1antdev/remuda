import { describe, expect, it } from "vitest";
import create from "./NewWorktreeDialog.tsx?raw";
import confirm from "./ConfirmBar.tsx?raw";
import summary from "../StartSummary.tsx?raw";
import settings from "../project/ProjectSettingsDialog.tsx?raw";

// the New worktree dialog's words carry the repository's folder (~/code/app, ~/.herdr/worktrees/app/x), gh's
// sentence and the machine's name: under the screen-sharing mode they go through its redact like the project pick does
describe("the worktree dialogs under the screen-sharing mode", () => {
  it("say the note, the rows, the empty list, the errors and the summary through the mode", () => {
    expect(create).toMatch(/note=\{share\.redact\(note\.note\)\}/);
    expect(create).toMatch(/words: share\.redact\(empty\.words\)/);
    expect(create).toMatch(/rows=\{shownRows\}/);
    expect(create).toMatch(/\{share\.redact\(answer\.error\)\}/);
    expect(create).toMatch(/\{share\.redact\(trouble\.text\)\}/);
    expect(create).toMatch(/<ConfirmBar[^>]*redact=\{share\.redact\}/);
    expect(confirm).toMatch(/\{redact\(error\)\}/);
    expect(summary).toMatch(/redact\(row\.value\)/);
    expect(summary).toMatch(/redact\(effect\)/);
    expect(settings).not.toMatch(/worktrees\/\$\{p\?\.name/);
  });
});
