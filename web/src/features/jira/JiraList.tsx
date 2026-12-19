// The Jira mode's list: a row is the issue's key with its status's colour and its summary, then its status, who has
// it and its type on a second line; a skeleton while the first answer is read.

import { t } from "@/lib/i18n";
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
      <div className="jira-row-main">
        <span className={`jira-chip tone-${issueTone(item.category)}`}>
          <span className="jira-dot" />
          <span className="jira-key">{item.key}</span>
        </span>
        <span className="tasks-row-title">{item.summary}</span>
      </div>
      <div className="jira-row-meta">{[item.status, item.assignee || t("unassigned"), item.type].filter(Boolean).join(" · ")}</div>
    </div>
  );
}

// JiraSkeleton is the list before its first answer: rows of the one shimmer
export function JiraSkeleton() {
  return (
    <>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="tasks-row jira-row is-skeleton" aria-hidden="true">
          <span className="issue-bone is-title" />
          <span className="issue-bone is-line" />
        </div>
      ))}
    </>
  );
}
