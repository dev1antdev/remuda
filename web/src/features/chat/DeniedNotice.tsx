// DeniedNotice is the chat's quiet word over the composer on the calls Claude Code denied without asking, nobody being
// there to approve them: one warn line whose count is the disclosure (the chevron opens it) and a dismissal that holds
// until another call is denied (denied.ts); opened, the reason, each call with what it named and Open in the terminal
// lie below the count across the notice's width.

import { useId, useState } from "react";
import { deniedCount, denialLine, type Denial } from "@/features/agents/deny";
import { t } from "@/lib/i18n";
import { usePref } from "@/lib/prefs";
import { Icon, Notice } from "@/ui";
import { deniedHead, deniedKey, lastDenial, shownDenials, showsDenied } from "./denied";

export function DeniedNotice({ machineId, session, denied, onTerminal }: {
  machineId: string;
  session: string; // the conversation shown, whose dismissal this is
  denied?: Denial[];
  onTerminal: () => void;
}) {
  const [dismissed, setDismissed] = usePref<string>(deniedKey(machineId, session), "");
  const [open, setOpen] = useState(false);
  const moreId = useId();
  if (!denied || !showsDenied(denied, dismissed)) return null;
  const { shown, more } = shownDenials(denied);
  // the count and its chevron are one control, so collapsed the notice is one line; the terminal link stays under the
  // calls, giving the list the whole width
  return (
    <Notice tone="warn" icon="alert-triangle" className="chat-notice chat-denied" onDismiss={() => setDismissed(lastDenial(denied))}>
      <button
        type="button"
        className="linkish chat-denied-toggle"
        aria-expanded={open}
        aria-controls={moreId}
        // keeping the focus where it was (the composer field) stops the phone's rail from returning under the finger
        // and shifting the notice away before the click lands
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen(!open)}
      >
        <span className="chat-denied-head">{deniedCount(denied.length)}</span>
        <Icon name="chevron-down" size={12} />
      </button>
      <span id={moreId} className="chat-denied-more" hidden={!open}>
        <span className="chat-denied-reason">{deniedHead(denied.length)}</span>
        <span className="chat-denied-list">
          {shown.map((call, i) => (
            <span key={call.tool_id || i} className="chat-denied-call">
              {denialLine(call)}
            </span>
          ))}
          {more > 0 && <span className="chat-denied-call">{t("+{n} more", { n: more })}</span>}
        </span>
        <button type="button" className="linkish" onClick={onTerminal}>
          {t("Open in the terminal")}
        </button>
      </span>
    </Notice>
  );
}
