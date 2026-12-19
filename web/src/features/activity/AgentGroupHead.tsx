// One agent's group head in the activity panel's "By agent" view: its mark and workspace name open the pane (and
// mark nothing), the unread count and "Mark read" stand beside it for a person who is signed in.

import { t } from "@/lib/i18n";
import { Icon, Logo } from "@/ui";

export default function AgentGroupHead({ label, agent, openable, unread, viewOnly, onOpen, onMarkRead }: {
  label: string;
  agent: string;
  openable: boolean;
  unread: number;
  viewOnly: boolean;
  onOpen: () => void;
  onMarkRead: () => void;
}) {
  return (
    <div className="activity-group-head">
      <button type="button" className="btn ghost sm activity-group-open" disabled={!openable} aria-label={t("Open {name}", { name: label })} onClick={onOpen}>
        {agent ? <Logo agent={agent} /> : <Icon name="bell" size={14} />}
        <span className="activity-group-name">{label}</span>
      </button>
      {unread > 0 && <span className="badge quiet">{unread}</span>}
      {!viewOnly && unread > 0 && (
        <button type="button" className="btn sm ghost activity-group-mark" onClick={onMarkRead}>
          {t("Mark read")}
        </button>
      )}
    </div>
  );
}
