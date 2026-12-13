// The Jira mode: the person's issues, read from their site (internal/jira) — a JQL list on the left, the issue on the
// right with its description and the ways to hand it to an agent. Read only: nothing is written to Jira.

import { useState } from "react";
import { useCurrent } from "@/app/current";
import { actions } from "@/app/store";
import SendToAgent from "@/features/agents/SendToAgent";
import { useAgentTargets } from "@/features/agents/useAgentTargets";
import { submitPrompt } from "@/features/roster/api";
import { usePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { Empty, Icon, Notice, PANELS, Resizer, Tip, useDebounced } from "@/ui";
import { t as tr } from "@/lib/i18n";
import { getJiraIssue, searchJira, type JiraFull } from "./api";
import JiraDetail from "./JiraDetail";
import { JiraRow } from "./JiraList";
import { placeKey } from "./place";
import { jiraPrompt } from "./prompt";

// DEFAULT_JQL is the list shown until the person writes their own, as internal/jira's Compose has it
export const DEFAULT_JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

export default function Jira({ site }: { site: string }) {
  const agents = useAgentTargets();
  const located = useCurrent();
  const currentPane = located ? { machineId: located.machine.id, paneId: located.pane.id } : null;

  const [stored, setStored] = usePref<string>("jira.jql", "");
  const [draft, setDraft] = useState(stored);
  const [search, setSearch] = useState("");
  const searched = useDebounced(search, 300);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [send, setSend] = useState<{ issue: JiraFull; groom: boolean } | null>(null);

  const list = useQuery(() => searchJira(stored, searched), [stored, searched]);
  const detail = useQuery(() => (openKey ? getJiraIssue(openKey) : Promise.resolve(undefined)), [openKey], { enabled: openKey !== null });
  const issues = list.data?.issues ?? [];
  const issue = openKey && detail.data?.key === openKey ? detail.data : null;

  // Enter or leaving the field keeps the JQL on this device; clearing it goes back to the default list
  const apply = () => {
    if (draft.trim() !== stored) setStored(draft.trim());
  };
  const refresh = () => {
    list.reload();
    detail.reload();
  };

  return (
    <>
      <main className="pane-area tasks-main">
        <div className="tasks-head">
          <h1>{tr("Jira")}</h1>
          <input
            className="tasks-search jira-jql"
            value={draft}
            placeholder={DEFAULT_JQL}
            aria-label={tr("JQL")}
            title={tr("The JQL your issues are read with")}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={apply}
            onKeyDown={(e) => {
              if (e.key === "Enter") apply();
              if (e.key === "Escape") setDraft(stored);
            }}
          />
          <input className="tasks-search" type="search" value={search} placeholder={tr("Search a key or text…")} aria-label={tr("Search a key or text")} onChange={(e) => setSearch(e.target.value)} />
          <Tip text={tr("Refresh")}>
            <button type="button" className="icon-btn" aria-label={tr("Refresh")} onClick={refresh}>
              <Icon name="refresh-cw" size={16} />
            </button>
          </Tip>
        </div>
        {list.error && (
          <Notice tone="error" icon="alert-triangle" className="tasks-notice" onDismiss={list.reload}>
            {list.error}
          </Notice>
        )}
        <div className={`tasks-list${list.fetching ? " loading" : ""}`}>
          {issues.length === 0 && !list.fetching && <Empty icon="list" title={tr("Nothing matches.")} hint={tr("Widen the JQL, or clear it for the default list.")} />}
          {issues.map((item) => (
            <JiraRow key={item.key} item={item} selected={item.key === openKey} onOpen={() => setOpenKey(item.key === openKey ? null : item.key)} />
          ))}
          {list.data?.more && <p className="jira-more">{tr("The first 50: narrow the JQL to see the rest.")}</p>}
        </div>
      </main>

      {openKey && <Resizer spec={PANELS.taskDetail} edge="left" label={tr("Issue width")} />}
      {openKey && (
        <JiraDetail
          key={openKey}
          site={site}
          issueKey={openKey}
          issue={issue}
          loading={detail.loading || (detail.fetching && !issue)}
          error={detail.error}
          onClose={() => setOpenKey(null)}
          onSend={(groom) => issue && setSend({ issue, groom })}
        />
      )}

      {send && (
        <SendToAgent
          title={send.groom ? tr("Send for grooming") : tr("Send to agent")}
          text={jiraPrompt(send.issue, send.groom)}
          agents={agents}
          currentPane={currentPane}
          rememberKey={`jira:${placeKey(site, send.issue.key)}`}
          onClose={() => setSend(null)}
          onSend={async (target, text) => {
            await submitPrompt(target.machineId, target.paneId, text);
            setSend(null);
            const words = { task: send.issue.key, agent: target.agent, workspace: target.sessionName, machine: target.machineLabel };
            actions.notify(target.machineId !== "local" ? tr("Sent “{task}” to {agent} in {workspace} on {machine}.", words) : tr("Sent “{task}” to {agent} in {workspace}.", words));
          }}
        />
      )}
    </>
  );
}
