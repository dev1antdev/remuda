// What the chat's status region says for the pane's status, and the spinner's verb it keeps while the turn runs — the
// words a screen reader hears when the state changes, never the ticking clock the line over the composer shows.

import { t, tc } from "@/lib/i18n";
import { spinnerWords } from "./progress";

// statusWords is the region's words for the pane's status and the spinner's verb: the verb while the turn runs ("Working…"
// where the screen names none), the agent asking, the agent finished; "" for anything else
export function statusWords(status: string, verb: string): string {
  if (status === "run") return spinnerWords(verb || tc("progress", "Working"), null);
  if (status === "input") return t("The agent is waiting for an answer.");
  if (status === "done" || status === "idle") return t("The agent finished.");
  return "";
}

// keptVerb is the verb the region keeps: the screen's when it names one, else the one before while the turn runs (a read
// that drops it for a poll does not flicker "Working…" back in); "" once the turn stopped
export function keptVerb(before: string, status: string, read: string | undefined): string {
  if (status !== "run") return "";
  return read || before;
}
