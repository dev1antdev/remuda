// The pull request's menu, shared by the sidebar card's badge and the workspace's ⋯ menu: Open, then the hand-offs its state
// allows — the failed checks' log, the reviewers' comments — each a message the server composes with gh (glab for a
// GitLab merge request) on the machine
// and sends to the pane's agent, a toast when it went, the server's word when it could not; and, for a merged worktree,
// its removal through the remove dialog.

import { actions } from "@/app/store";
import { openUrl } from "@/lib/host";
import { errMsg } from "@/lib/text";
import type { MenuItem } from "@/ui";
import { handFailure, sendReview, type Machine, type PullRequest, type Session } from "./api";
import { actionLabel, actionsFor, canInspectPipeline, handedWords, type PRAction } from "./prActions";
import { prWords } from "./prStatus";
import { mergeFromURL, opensPanel } from "@/features/pr/links";
import { t } from "@/lib/i18n";

// handPR sends one hand-off: the server reads GitHub with gh, or GitLab with glab, on the machine and submits the
// message to the agent.
export async function handPR(action: PRAction, machineId: string, paneId: string, label: string): Promise<void> {
  actions.notify(action === "failure" ? t("Reading the failed checks of {pr}…", { pr: label }) : t("Reading the reviews of {pr}…", { pr: label }), { brief: true });
  try {
    await (action === "failure" ? handFailure(machineId, paneId) : sendReview(machineId, paneId));
    actions.notify(handedWords(action, label));
  } catch (e) {
    actions.notify(errMsg(e), { error: true });
  }
}

// askRemoveWorktree opens the remove dialog: what goes, what would be lost, and the server's checks when it is confirmed.
export function askRemoveWorktree(machine: Machine, session: Session): void {
  actions.openDialog({ kind: "remove-worktree", machineId: machine.id, session });
}

// panelOpener opens the pull request panel on a request (GitHub's or GitLab's) in the checkout it came from; null when
// the address is neither, or the checkout is unknown
export function panelOpener(machineId: string, paneId: string, pr: PullRequest, dir: string): (() => void) | null {
  if (!opensPanel(pr.url) || !dir) return null;
  return () => actions.openPRPanel({ machineId, dir, paneId, url: pr.url });
}

// prPanelRow is the panel's row: "Pull request panel" for a GitHub pull request, "Merge request panel" for a GitLab
// merge request, opened in the checkout it came from
export function prPanelRow(machineId: string, paneId: string, pr: PullRequest, dir: string): MenuItem[] {
  const open = panelOpener(machineId, paneId, pr, dir);
  if (!open) return [];
  const gitlab = mergeFromURL(pr.url) !== null;
  return [{ label: gitlab ? t("Merge request panel") : t("Pull request panel"), icon: "git-pull-request", hint: gitlab ? t("description, files, approvals, threads") : t("comments, checks, files, merge"), onSelect: open }];
}

// pipelineRow opens a GitLab merge request's failed jobs dialog; none for a GitHub pull request or one not yet read
export function pipelineRow(machineId: string, paneId: string, pr: PullRequest): MenuItem[] {
  if (!canInspectPipeline(pr)) return [];
  return [
    {
      label: t("Failed jobs of {pr}…", { pr: pr.label }),
      icon: "alert-triangle",
      hint: t("child pipelines too, each job's log"),
      onSelect: () => actions.openDialog({ kind: "pipeline", machineId, paneId, label: pr.label }),
    },
  ];
}

// prMenuItems are the rows behind a card's badge: Open with the state as its hint, then the pull request panel, a
// merge request's failed jobs and the hand-offs the state allows (a viewer's menu ends before them).
export function prMenuItems(machineId: string, paneId: string, pr: PullRequest, dir = ""): MenuItem[] {
  const items: MenuItem[] = [{ label: t("Open {pr}", { pr: pr.label }), icon: "external-link", hint: pr.status ? prWords(pr.status) : undefined, onSelect: () => openUrl(pr.url) }];
  const hands = actionsFor(pr);
  const panel = prPanelRow(machineId, paneId, pr, dir);
  const pipeline = pipelineRow(machineId, paneId, pr);
  if (hands.length > 0 || panel.length > 0 || pipeline.length > 0) items.push({ sep: true }, ...panel, ...pipeline);
  for (const action of hands) {
    items.push({ label: actionLabel(action, pr.label), icon: action === "failure" ? "alert-triangle" : "git-branch", onSelect: () => void handPR(action, machineId, paneId, pr.label) });
  }
  return items;
}
