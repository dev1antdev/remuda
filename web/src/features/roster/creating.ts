// What the sidebar says of a worktree being made in the background, and whether the spinner ticks for one. Pure.

import { t } from "@/lib/i18n";
import type { Creation, CreationStep, Machine } from "./api";

// stepWords is what a creation is doing, as its row says it
export function stepWords(step: CreationStep): string {
  switch (step) {
    case "queued":
      return t("waiting for another worktree of this repository");
    case "fetch":
      return t("fetching from origin…");
    case "checkout":
      return t("checking out…");
    case "files":
      return t("copying the .worktreeinclude files…");
    case "setup":
      return t("running the setup script…");
    default:
      return t("starting the agent…");
  }
}

// failedWords is what a failed creation says: the step that failed and its reason
export function failedWords(c: Creation): string {
  if (c.step === "fetch") return t("The fetch from origin failed: {error}", { error: c.error ?? "" });
  return t("The checkout failed: {error}", { error: c.error ?? "" });
}

// creatingNow says whether any creation is under way, so the spinner ticks for it
export function creatingNow(machines: Machine[]): boolean {
  return machines.some((m) => (m.creating ?? []).some((c) => !c.failed) || m.sessions.some((s) => !!s.creating));
}
