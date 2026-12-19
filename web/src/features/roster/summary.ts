// The creation dialogs' summary before Create: what they will do, as rows and the effects that change it, the same
// shape for the New worktree and the New workspace dialogs. Pure.

import { t } from "@/lib/i18n";
import type { AgentKind } from "./api";

export type SummaryRow = { key: "project" | "machine" | "branch" | "folder" | "agent"; label: string; value: string; mono?: boolean; vacant?: boolean };
export type Summary = { rows: SummaryRow[]; effects: string[] };

// agentLine is the agent a dialog starts, as the summary says it: its label and the model asked for, or the dialog's own word for a shell
export function agentLine(agents: AgentKind[], kind: string, model: string, shellWords: string): string {
  if (kind === "" || kind === "shell") return shellWords;
  const label = agents.find((a) => a.id === kind)?.label ?? kind;
  const chosen = model.trim();
  return chosen ? `${label} · ${chosen}` : label;
}

// workspaceSummary is what the New workspace dialog's Create will do: where, in which folder, with which agent, and the options that change it
export function workspaceSummary(input: { machine: string; dir: string; agent: string; name: string; args: string }): Summary {
  const dir = input.dir.trim();
  const effects: string[] = [];
  if (input.name.trim()) effects.push(t("Named “{name}”", { name: input.name.trim() }));
  if (input.args.trim()) effects.push(t("Extra arguments: {args}", { args: input.args.trim() }));
  return {
    rows: [
      { key: "machine", label: t("Machine"), value: input.machine },
      { key: "folder", label: t("Folder"), value: dir || t("not picked yet"), mono: true, vacant: !dir },
      { key: "agent", label: t("Agent"), value: input.agent },
    ],
    effects,
  };
}
