// ChatStatus is the chat's one status region, on the page for the chat's whole life: empty at mount, it says what
// changed since — the turn's verb starting or changing, the agent waiting, the agent finished — never a tick.
// ProgressLine, ShellsLine and the timeline show their times outside every live region.

import { useRef } from "react";
import { keptVerb, statusWords } from "./statusWords";

export function ChatStatus({ status, verb }: { status: string; verb?: string }) {
  const kept = useRef("");
  const atMount = useRef<string | null>(null); // the words when the chat came on screen: opening a pane says nothing
  const changed = useRef(false);
  kept.current = keptVerb(kept.current, status, verb);
  const words = statusWords(status, kept.current);
  if (atMount.current === null) atMount.current = words;
  else if (words !== atMount.current) changed.current = true;
  return (
    <div className="sr-only" role="status">
      {changed.current ? words : ""}
    </div>
  );
}
