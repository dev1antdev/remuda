// The Jira mode's head: the search first, the Filter button naming the list's scope, and the JQL field behind it —
// editable, with Reset back to the person's own filter from a folder's scope, else to the default list.

import { useRef } from "react";
import { isTouch } from "@/lib/prefs";
import { Icon, Tip } from "@/ui";
import { t as tr } from "@/lib/i18n";
import { DEFAULT_JQL, isCustom, scopeName } from "./filter";

export default function JiraHead({ search, onSearch, listed, scoped, draft, onDraft, onApply, onReset, open, onOpen, onRefresh }: {
  search: string;
  onSearch: (value: string) => void;
  listed: string;
  scoped: boolean;
  draft: string;
  onDraft: (value: string) => void;
  onApply: (jql: string) => void;
  onReset: () => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  onRefresh: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const custom = isCustom(listed);

  return (
    <>
      <div className="tasks-head jira-head">
        <h1>{tr("Jira")}</h1>
        <form className="issue-search jira-search" role="search" onSubmit={(e) => e.preventDefault()}>
          <Icon name="search" size={14} />
          <input
            ref={field}
            value={search}
            enterKeyHint="search"
            spellCheck={false}
            aria-label={tr("Search Jira issues")}
            placeholder={tr("Search a key, a link or words…")}
            autoFocus={!isTouch}
            onChange={(e) => onSearch(e.target.value)}
          />
          <Tip text={tr("Clear the search")}>
            <button
              type="button"
              className="icon-btn sm"
              aria-label={tr("Clear the search")}
              onClick={() => {
                onSearch("");
                field.current?.focus();
              }}
            >
              <Icon name="x" size={12} />
            </button>
          </Tip>
        </form>
        <Tip text={tr("Filter the list with JQL")}>
          <button type="button" className={`btn jira-filter-btn${open ? " on" : ""}`} aria-expanded={open} aria-controls={open ? "jira-filter" : undefined} onClick={() => onOpen(!open)}>
            <Icon name="filter" size={14} />
            {custom && <span className="jira-filter-dot" aria-hidden="true" />}
            {scopeName(listed)}
          </button>
        </Tip>
        <Tip text={tr("Refresh")}>
          <button type="button" className="icon-btn" aria-label={tr("Refresh")} onClick={onRefresh}>
            <Icon name="refresh-cw" size={16} />
          </button>
        </Tip>
      </div>
      {open && (
        <div id="jira-filter" className="jira-filter">
          <div className="jira-filter-row">
            <textarea
              className="jira-jql"
              rows={2}
              value={draft}
              spellCheck={false}
              aria-label={tr("JQL")}
              placeholder={DEFAULT_JQL}
              autoFocus
              onChange={(e) => onDraft(e.target.value)}
              onBlur={() => onApply(draft.trim())}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onApply(draft.trim());
                }
                if (e.key === "Escape") onDraft(listed);
              }}
            />
            {(scoped || custom) && (
              <button type="button" className="btn sm" onClick={onReset}>
                {tr("Reset")}
              </button>
            )}
          </div>
          <p className="jira-hint">{tr("Words in the search narrow this filter; a key or an issue's link finds its issue anywhere. Enter applies, Esc undoes.")}</p>
        </div>
      )}
    </>
  );
}
