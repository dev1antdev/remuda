import { describe, expect, it } from "vitest";
import { agentLine, workspaceSummary } from "./summary";
import type { AgentKind } from "./api";

const agents: AgentKind[] = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
];

describe("agentLine", () => {
  it("names the agent and the model asked for, or the dialog's word for a shell", () => {
    expect(agentLine(agents, "claude", "", "Plain shell")).toBe("Claude Code");
    expect(agentLine(agents, "claude", "opus", "Plain shell")).toBe("Claude Code · opus");
    expect(agentLine(agents, "unknown", "m", "Plain shell")).toBe("unknown · m");
    expect(agentLine(agents, "shell", "opus", "Plain shell")).toBe("Plain shell");
    expect(agentLine(agents, "", "opus", "Plain shell")).toBe("Plain shell");
  });
});

describe("workspaceSummary", () => {
  it("says where, in which folder and with which agent, and the options that change it", () => {
    const summary = workspaceSummary({ machine: "GOG", dir: "/Users/me/code/app", agent: "Claude Code · opus", name: "Checkout", args: "--permission-mode plan" });
    expect(summary.rows).toEqual([
      { key: "machine", label: "Machine", value: "GOG" },
      { key: "folder", label: "Folder", value: "/Users/me/code/app", mono: true, vacant: false },
      { key: "agent", label: "Agent", value: "Claude Code · opus" },
    ]);
    expect(summary.effects).toEqual(["Named “Checkout”", "Extra arguments: --permission-mode plan"]);
  });

  it("says the folder is not picked yet and leaves out effects that are empty", () => {
    const summary = workspaceSummary({ machine: "GOG", dir: "  ", agent: "Plain shell", name: " ", args: " " });
    expect(summary.rows[1]).toEqual({ key: "folder", label: "Folder", value: "not picked yet", mono: true, vacant: true });
    expect(summary.effects).toEqual([]);
  });
});
