// useQuestions reads, for the agents that ask the person something, what they ask — the dialog off the pane's screen
// (`GET /api/question`), one pane after another every QUESTIONS_EVERY while this very document is on screen (not while
// the Mac app's window is shut, which keeps the page counting as visible), at most MAX_ASKING of them, a round never
// begun while the last is still out — for the sidebar's "Needs you", with the kind of dialog it is. Nothing is read while nobody asks (a caller off screen passes none), and a reading that says what the last one
// did draws nothing again.

import { useEffect, useState } from "react";
import { fetchQuestion } from "@/features/chat/api";
import { documentVisible } from "@/lib/visibility";
import { QUESTIONS_EVERY, askedOf, commandOf, dialogKind, questionLine, sameQuestions, type Asked, type Asker } from "./questions";

export function useQuestions(askers: Asker[]): Map<string, Asked> {
  const [held, setHeld] = useState<Map<string, Asked>>(() => new Map());
  const { wanted, signature } = askedOf(askers);
  useEffect(() => {
    if (!signature) {
      setHeld((was) => (was.size ? new Map() : was));
      return;
    }
    let stopped = false;
    let reading = false;
    const read = async () => {
      if (reading || !documentVisible()) return;
      reading = true;
      const next = new Map<string, Asked>();
      for (const asker of wanted) {
        try {
          const question = await fetchQuestion(asker.machine, asker.pane);
          const line = questionLine(question);
          if (line) next.set(asker.key, { line, kind: dialogKind(question!), ...commandOf(question) });
        } catch {
          // a pane that cannot be read holds nothing up
        }
        if (stopped) return;
      }
      reading = false;
      setHeld((was) => (sameQuestions(was, next) ? was : next));
    };
    void read();
    const id = setInterval(() => void read(), QUESTIONS_EVERY);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [signature]); // read again only when who asks changes
  return held;
}
