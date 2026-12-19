// What the lens compares, in the head's words as gitview names it — the uncommitted work, or the branch's whole work
// against the branch it was cut from — what the remote does not have yet, and the agent whose work a write would land on.

import { t, tn } from "@/lib/i18n";
import { underFolder } from "@/lib/pathname";
import { ago } from "@/lib/time";
import type { Machine } from "@/features/roster/api";
import type { BaseView, Outgoing, Review, Stat } from "./api";

export type Scope = "uncommitted" | "base";

// outgoingTitle is the group's name: what is committed and where it is not yet
export const outgoingTitle = (outgoing: Outgoing): string => t("Committed — not on {ref}", { ref: outgoing.against });

// pullWords is how far the upstream is ahead, as of the last fetch; "" when it is not, or there is no upstream
export const pullWords = (outgoing: Outgoing | undefined): string => (outgoing?.upstream && outgoing.behind ? tn(outgoing.behind, "{n} to pull", "{n} to pull") : "");

// baseWords is the head's line in the base scope: against what, and how far the branch went
export function baseWords(view: BaseView | null): string {
  if (!view) return t("Finding the branch it was cut from…");
  if (!view.base) return t("No branch to compare with");
  const ahead = tn(view.ahead, "{n} commit ahead", "{n} commits ahead");
  return `${t("vs {base}", { base: view.base })} · ${ahead}${view.merge_base ? ` · ${t("since {sha}", { sha: view.merge_base.slice(0, 7) })}` : ""}`;
}

// lastLookWords is what the lens says of the last look: never looked, approved, rejected — with the agent's ready
// word — or since when
export function lastLookWords(review: Review | null, lastLook: Date | null): string {
  const verdict = review?.baseline?.verdict;
  if (!lastLook) return t("not reviewed yet");
  if (verdict === "approved") return t("approved {ago}", { ago: ago(lastLook) });
  if (verdict === "changes") return t("rejected {ago}", { ago: ago(lastLook) }) + (review?.baseline?.ready ? t(" · ready again") : "");
  return t("since you looked {ago}", { ago: ago(lastLook) });
}

// emptyWords is what the detail says when no file is selected: the work's three cases, or the base scope's pick
// prompt once it lists files, "" while the list already says why
export function emptyWords(scope: Scope, files: number, commits: number, looked: boolean, baseFiles: number): string {
  if (scope === "base") return baseFiles > 0 ? t("Pick a file to see its changes.") : "";
  if (commits > 0) return t("Everything here is committed.");
  return looked ? t("Nothing has changed here since you looked.") : t("Nothing is uncommitted here.");
}

// AUTO_BASE is the pick that leaves the base to remuda
export const AUTO_BASE = "";

// baseChoices is the branches a base may be pinned to: remuda's own find first, then the newest branches
export function baseChoices(view: BaseView | null): { value: string; label: string; hint?: string }[] {
  const detected = view?.detected ?? "";
  const choices: { value: string; label: string; hint?: string }[] = [{ value: AUTO_BASE, label: detected ? t("Detected: {base}", { base: detected }) : t("Detected"), hint: t("the branch this one left most recently") }];
  for (const ref of view?.refs ?? []) if (ref) choices.push({ value: ref, label: ref });
  return choices;
}

// WriteGuard is what the lens hands every write: the reason no write may land now, and the mark of the list on screen
// when the person pressed the button that started it.
export type WriteGuard = { hold: () => string; mark: () => string };

// readingWords is why the writes are held while the list on screen is read again: nothing irreversible lands on a list
// the person has not seen confirmed.
export const readingWords = (): string => t("Reading the folder again: a moment.");

// whyNotWrite is the reason no write can run now — the agent at work first, then the list not read again yet — "" when
// they can.
export function whyNotWrite(busy: string, reading: boolean): string {
  if (busy) return t("{agent} is working here: wait until it rests.", { agent: busy });
  if (reading) return readingWords();
  return "";
}

// summaryMark is what a write acts on, as one string: HEAD and, per listed file, its path, git's two letters, its
// conflict, its two sides' counts, whether it is untracked, and the blob the look recorded for it. A read that changed
// nothing a write acts on gives the same mark: the read's own time is not in it.
export function summaryMark(review: Review | null): string {
  if (!review) return "";
  const side = (stat?: Stat): string => (stat ? `${stat.added}:${stat.removed}:${stat.binary ? "b" : ""}` : "");
  const files = review.files.map((file) =>
    [file.path, file.index ?? "", file.work ?? "", file.conflict ?? "", side(file.staged), side(file.unstaged), file.untracked ? "u" : "", review.blobs?.[file.path] ?? ""].join("\x1f"),
  );
  files.sort();
  return [review.head ?? "", ...files].join("\x1e");
}

// writeRefusal is what to say instead of sending a write whose list mark was captured at the press: the hold while the
// list is read again, or the list having changed since; "" when the write may go.
export function writeRefusal(guard: WriteGuard, captured: string): string {
  const held = guard.hold();
  if (held) return held;
  if (guard.mark() !== captured) return t("The list changed since you pressed it: look at it and press again.");
  return "";
}

// isSubfolder says the lens's folder lies inside the repository rather than at its top; git names the top by its real
// path (a Mac's /private/var for /var), so a top that ends with the folder is the folder itself
export function isSubfolder(repo: string | undefined, dir: string): boolean {
  const top = (repo ?? "").replace(/[\\/]+$/, "");
  const folder = dir.replace(/[\\/]+$/, "");
  return !!top && top !== folder && !top.endsWith(folder);
}

// busyAgent is the agent at work, or asking, in the checkout as the roster has it: a pane whose workspace folder is
// inside the checkout (or holds the lens's folder); "" when none, so the server's own word then stands
export function busyAgent(machine: Machine | undefined, repo: string | undefined, dir: string, agentLabel: (kind: string) => string): string {
  if (!machine || !repo) return "";
  const inside = (folder: string, root: string) => folder === root.replace(/[\\/]+$/, "") || underFolder(folder, root) !== null;
  for (const session of machine.sessions) {
    const folder = (session.dir ?? "").replace(/[\\/]+$/, "");
    if (!folder || !(inside(folder, repo) || inside(folder, dir))) continue;
    for (const tab of session.tabs)
      for (const pane of tab.panes) {
        const state = pane.radar?.state;
        if (pane.agent && (state === "working" || state === "blocked")) return agentLabel(pane.agent);
      }
  }
  return "";
}
