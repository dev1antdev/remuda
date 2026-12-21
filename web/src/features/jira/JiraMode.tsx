// The Jira mode: the person's issues, read from their site (internal/jira) — a search over a JQL list on the left,
// the issue on the right with its description and the ways to hand it to an agent. Read only: nothing is written to
// Jira.

import { useState } from "react";
import { useCurrent } from "@/app/current";
import { actions, app } from "@/app/store";
import SendToAgent from "@/features/agents/SendToAgent";
import { useAgentTargets } from "@/features/agents/useAgentTargets";
import { submitPrompt } from "@/features/roster/api";
import { usePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { Empty, Notice, PANELS, Resizer, useDebounced } from "@/ui";
import { t as tr } from "@/lib/i18n";
import { getJiraIssue, searchJira, type JiraFull } from "./api";
import { emptyWords, isCustom, JQL_PREF, listedJql, listState } from "./filter";
import JiraDetail from "./JiraDetail";
import JiraHead from "./JiraHead";
import { JiraRow, JiraSkeleton } from "./JiraList";
import { placeKey } from "./place";
import { jiraPrompt } from "./prompt";

export default function Jira({ site }: { site: string }) {
  const agents = useAgentTargets();
  const located = useCurrent();
  const currentPane = located ? { machineId: located.machine.id, paneId: located.pane.id } : null;

  const [stored, setStored] = usePref<string>(JQL_PREF, "");
  const scope = app.use((s) => s.jiraScope);
  const listed = listedJql(stored, scope);
  const [draft, setDraft] = useState(listed);
  const [filterOpen, setFilterOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searched = useDebounced(search, 300);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [send, setSend] = useState<{ issue: JiraFull; groom: boolean } | null>(null);

  const list = useQuery(() => searchJira(listed, searched), [listed, searched], { keep: true });
  const detail = useQuery(() => (openKey ? getJiraIssue(openKey) : Promise.resolve(undefined)), [openKey], { enabled: openKey !== null });
  const issues = list.data?.issues ?? [];
  const issue = openKey && detail.data?.key === openKey ? detail.data : null;
  const state = listState(list.error, list.data !== null, list.fetching, issues.length);
  const custom = isCustom(listed);
  const words = emptyWords(listed, searched, scope !== null);

  // applyJql is the one writer of the person's JQL: an edit of what is listed ends a folder's scope and is kept
  const applyJql = (value: string) => {
    setDraft(value);
    if (value === listed) return;
    if (scope) actions.setJiraScope(null);
    if (value !== stored) setStored(value);
  };
  // resetJql takes a folder's scope away first, back to the person's own JQL; unscoped it clears that JQL
  const resetJql = () => {
    if (!scope) return applyJql("");
    actions.setJiraScope(null);
    setDraft(stored);
  };
  const refresh = () => {
    list.reload();
    detail.reload();
  };

  return (
    <>
      <main className="pane-area tasks-main">
        <JiraHead search={search} onSearch={setSearch} listed={listed} scoped={scope !== null} draft={draft} onDraft={setDraft} onApply={applyJql} onReset={resetJql} open={filterOpen} onOpen={setFilterOpen} onRefresh={refresh} />
        {state === "error" && (
          <Notice
            tone="error"
            icon="alert-triangle"
            className="tasks-notice"
            action={
              <span className="jira-notice-actions">
                <button type="button" className="btn sm" onClick={list.reload}>
                  {tr("Retry")}
                </button>
                {custom && (
                  <button type="button" className="btn sm" onClick={() => setFilterOpen(true)}>
                    {tr("Edit filter")}
                  </button>
                )}
                {custom && (
                  <button type="button" className="btn sm" onClick={resetJql}>
                    {tr("Reset filter")}
                  </button>
                )}
              </span>
            }
          >
            {list.error}
          </Notice>
        )}
        <div className={`tasks-list${list.fetching ? " loading" : ""}`} aria-busy={state === "skeleton"}>
          {state === "skeleton" && <JiraSkeleton />}
          {state === "empty" && (
            <Empty
              icon={searched.trim() ? "search" : "list"}
              title={words.title}
              hint={words.hint || undefined}
              action={
                words.reset ? (
                  <button type="button" className="btn" onClick={resetJql}>
                    {tr("Reset filter")}
                  </button>
                ) : undefined
              }
            />
          )}
          {state === "rows" && (
            <>
              {issues.map((item) => (
                <JiraRow key={item.key} item={item} selected={item.key === openKey} onOpen={() => setOpenKey(item.key === openKey ? null : item.key)} />
              ))}
              {list.data?.more && <p className="jira-more">{tr("The first 50: narrow the JQL to see the rest.")}</p>}
            </>
          )}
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
