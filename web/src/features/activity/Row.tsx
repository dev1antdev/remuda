// One activity entry as an inbox row: unread wears a heavier title and a dot, a press opens its pane and marks it
// read, its own button marks it read or unread. What a device sent through remuda is a quiet row: no dot, quiet words.

import { hiddenWords } from "@/features/roster/sharing";
import { useSharing } from "@/features/roster/useSharing";
import { t } from "@/lib/i18n";
import { whenShort } from "@/lib/time";
import { Icon, Logo, Tip, type IconName } from "@/ui";
import type { Entry } from "./api";

// Place is an entry's pane as the roster knows it: the agent, whether the pane is gone, the machine's label until it
// is local, and whether the screen-sharing mode hides its folder
export type Place = { agent: string; gone: boolean; machine: string; hidden: boolean };

const KIND_ICONS: Record<string, IconName> = { input: "alert-triangle", done: "circle-check", stuck: "alert-triangle", waiting: "alert-triangle", loop: "refresh-cw", schedule: "calendar", task: "list", test: "bell", budget: "chart", limits: "chart", review: "eye", handover: "arrow-right", recover: "play", machine: "monitor", sent: "send" };

export default function Row({ entry, place, waiting, viewOnly, onOpen, onMark }: {
  entry: Entry;
  place: Place;
  waiting: boolean;
  viewOnly: boolean;
  onOpen: (entry: Entry) => void;
  onMark: (targets: Entry[], read: boolean) => void;
}) {
  const share = useSharing();
  return (
    <li className="activity-item">
      <button type="button" className={`activity-row${place.gone ? " gone" : ""}${entry.quiet ? " quiet" : ""}${entry.unread ? " unread" : ""}`} disabled={!entry.pane} onClick={() => onOpen(entry)} title={place.gone ? t("That pane is gone") : entry.pane ? t("Open the pane") : undefined}>
        <span className="activity-when">{whenShort(entry.at)}</span>
        {place.agent ? <Logo agent={place.agent} /> : <Icon name={KIND_ICONS[entry.kind] ?? "bell"} size={14} />}
        <span className="activity-text">
          <span className="activity-title">
            {share.redact(entry.title)}
            {place.machine && <span className="activity-machine"> · {place.machine}</span>}
            {waiting && <span className="badge">{t("waiting for an answer")}</span>}
          </span>
          {entry.body && <span className="activity-body">{place.hidden ? hiddenWords() : share.redact(entry.body)}</span>}
        </span>
      </button>
      {!viewOnly && (
        <Tip text={entry.unread ? t("Mark as read") : t("Mark as unread")}>
          <button type="button" className="icon-btn sm activity-mark" aria-label={entry.unread ? t("Mark as read") : t("Mark as unread")} onClick={() => onMark([entry], !!entry.unread)}>
            <Icon name={entry.unread ? "check" : "circle-dot"} size={14} />
          </button>
        </Tip>
      )}
    </li>
  );
}
