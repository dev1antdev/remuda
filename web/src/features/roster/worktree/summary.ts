// What the New worktree dialog's summary says before Create: the project and machine, the branch and what Create does
// with it, where the folder goes, the agent, and the effects the chosen options add. Pure.

import { t } from "@/lib/i18n";
import type { Summary } from "../summary";
import { folderFor, type Pick, type Plan, type Where } from "./plan";
import { tilde, type Source } from "./sources";

export type WorktreeSummaryInput = {
  project: string; // the repository as the Project pick shows it (through the screen-sharing mode)
  machine: string; // the machine's label as shown
  src: Source;
  where: Where;
  plan: Plan | null;
  branch: string;
  pick: Pick;
  agent: string; // the agent line, with the model asked for
  opened: boolean; // a workspace of the machine already stands at the plan's checkout
  name: string;
  args: string;
  setup: string; // the project's setup script, "" when it has none or the plan opens a checkout
  run: boolean | null; // null: the project asks and nothing is chosen yet
};

export function worktreeSummary(i: WorktreeSummaryInput): Summary | null {
  const plan = i.plan;
  if (!plan || plan.action === "error") return null;
  const branch = i.branch.trim();
  let folder: string;
  let branchWords: string;
  let agent = i.agent;
  switch (plan.action) {
    case "open":
      branchWords = t("{branch} · opens its checkout as it stands", { branch });
      folder = tilde(plan.path, i.where.home);
      if (i.opened) agent = t("none: its workspace is open already");
      break;
    case "local":
      branchWords = plan.fetch ? t("{branch} · fetches the fork's pull request into it", { branch }) : t("{branch} · checks out the local branch", { branch });
      folder = tilde(folderFor(i.src, i.where, branch), i.where.home);
      break;
    case "remote":
      branchWords = plan.fetch ? t("{branch} · fetches it from origin, then tracks it", { branch }) : t("{branch} · tracks origin/{branch}", { branch });
      folder = tilde(folderFor(i.src, i.where, branch), i.where.home);
      break;
    case "new":
      branchWords = t("{branch} · new from {from}", { branch, from: plan.from });
      folder = plan.folder;
      break;
  }
  const effects: string[] = [];
  if (plan.action !== "open" && i.setup) {
    if (i.run === true) effects.push(t("Runs the setup script: {script}", { script: i.setup }));
    else if (i.run === false) effects.push(t("Skips the setup script"));
  }
  if (i.name.trim()) effects.push(t("Named “{name}”", { name: i.name.trim() }));
  if (i.args.trim()) effects.push(t("Extra arguments: {args}", { args: i.args.trim() }));
  return {
    rows: [
      { key: "project", label: t("Project"), value: `${i.project} · ${i.machine}` },
      { key: "branch", label: t("Branch"), value: branchWords, mono: true },
      { key: "folder", label: t("Folder"), value: folder, mono: true },
      { key: "agent", label: t("Agent"), value: agent },
    ],
    effects,
  };
}
