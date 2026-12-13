// One row of the Jira mode's list: the issue's key with its status's colour, its summary, its type and its status.

import { issueTone } from "./jira";
import type { JiraItem } from "./api";

export function JiraRow({ item, selected, onOpen }: { item: JiraItem; selected: boolean; onOpen: () => void }) {
  return (
    <div
      className={`tasks-row jira-row${selected ? " is-open" : ""}`}
      role="button"
      tabIndex={0}
      title={`${item.key} — ${item.summary}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span className={`jira-chip tone-${issueTone(item.category)}`}>
        <span className="jira-dot" />
        <span className="jira-key">{item.key}</span>
      </span>
      <span className="tasks-row-title">{item.summary}</span>
      {item.type && <span className="jira-row-type">{item.type}</span>}
      <span className="jira-status">{item.status}</span>
      {item.assignee && <span className="jira-row-who">{item.assignee}</span>}
    </div>
  );
}
