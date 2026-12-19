// What the page offers for the pull request an agent named, beyond its link: which hand-offs its state allows — the
// failed checks' log, the reviewers' comments — whether its worktree may go, and the words that follow each.

import type { PRStatus, PullRequest, Session } from "./api";
import { isMergeURL } from "@/features/pr/links";
import { t } from "@/lib/i18n";

export type PRAction = "failure" | "review";

// canHandFailure: the request is open and a check failed
export const canHandFailure = (s?: PRStatus): boolean => !!s && s.state === "OPEN" && s.checks.fail > 0;

// canInspectPipeline: the link is a GitLab merge request remuda has read, any state and any counts — the roster's
// count looks one level below the head pipeline while the dialog walks the whole tree
export const canInspectPipeline = (pr?: PullRequest): boolean => !!pr?.status && isMergeURL(pr.url);

// canSendReview: the request is open, so a reviewer may have spoken (the server says when nobody has)
export const canSendReview = (s?: PRStatus): boolean => !!s && s.state === "OPEN";

// canRemoveWorktree: a linked worktree whose request gh or glab read as merged
export const canRemoveWorktree = (session: Pick<Session, "worktree">, pr?: PullRequest): boolean => !!session.worktree?.linked && pr?.status?.state === "MERGED";

// actionsFor lists the hand-offs the request's state allows, in the menu's order
export function actionsFor(pr?: PullRequest): PRAction[] {
  const out: PRAction[] = [];
  if (canHandFailure(pr?.status)) out.push("failure");
  if (canSendReview(pr?.status)) out.push("review");
  return out;
}

// actionLabel is the menu row's words
export const actionLabel = (action: PRAction, label: string): string =>
  action === "failure" ? t("Hand the failed checks of {pr} to the agent", { pr: label }) : t("Send the review comments of {pr} to the agent", { pr: label });

// handedWords is the toast once the message went
export const handedWords = (action: PRAction, label: string): string =>
  action === "failure" ? t("The failed checks of {pr} are with the agent", { pr: label }) : t("The review comments of {pr} are with the agent", { pr: label });
