// One issue on the right of the Jira mode: its words, its description as Markdown, and the ways to hand it to an
// agent — a new worktree of a repository, or a running agent, for work or for grooming. Read only on Jira's side.

import { useMemo, useState } from "react";
import { actions } from "@/app/store";
import { issueTone } from "@/features/jira/jira";
import { useRoster } from "@/features/roster/useRoster";
import { openUrl } from "@/lib/host";
import { usePref } from "@/lib/prefs";
import { Icon, Menu, Notice, Select, Tip } from "@/ui";
import { Markdown } from "@/ui/Markdown";
import { t as tr } from "@/lib/i18n";
import type { JiraFull } from "./api";
import { startReason } from "./filter";
import { chosenPlace, placeKey, startPlaces, type Place } from "./place";
import { jiraBranch, jiraPrompt } from "./prompt";

export default function JiraDetail({ site, issueKey, issue, loading, error, onClose, onSend }: {
  site: string;
  issueKey: string;
  issue: JiraFull | null;
  loading: boolean;
  error: string;
  onClose: () => void;
  onSend: (groom: boolean) => void;
}) {
  const { machines } = useRoster();
  const places = useMemo(() => startPlaces(machines), [machines]);
  // the place last used for this site and project, until the person picks another on this issue
  const [saved, setSaved] = usePref<Record<string, { machine: string; root: string }>>("jira.start", {});
  const [picked, setPicked] = useState<Place | null>(null);
  const place = chosenPlace(places, picked, saved[placeKey(site, issueKey)]);
  const options = places.map((p) => ({ value: `${p.machine}|${p.root}`, label: p.label, hint: p.root, group: machines.find((m) => m.id === p.machine)?.label }));

  const start = () => {
    if (!place || !issue) return;
    const machine = machines.find((m) => m.id === place.machine);
    const session = machine?.sessions.find((s) => s.id === place.workspace);
    if (!session) return;
    setSaved({ ...saved, [placeKey(site, issueKey)]: { machine: place.machine, root: place.root } });
    actions.openDialog({ kind: "worktree", machineId: place.machine, session, branch: jiraBranch(issue.key, issue.summary), title: issue.summary, prompt: jiraPrompt(issue, false) });
  };

  const reason = startReason(places.length, !!place);

  return (
    <aside className="tasks-detail jira-detail">
      <div className="tasks-detail-head">
        {issue && (
          <span className={`jira-chip tone-${issueTone(issue.category)}`}>
            <span className="jira-dot" />
            <span className="jira-key">{issue.key}</span>
          </span>
        )}
        {!issue && <span className="jira-key">{issueKey}</span>}
        <span className="tasks-ident">{issue?.status ?? ""}</span>
        <Tip text={tr("Open in Jira")}>
          <button type="button" className="icon-btn" aria-label={tr("Open in Jira")} disabled={!issue} onClick={() => issue && openUrl(issue.url)}>
            <Icon name="external-link" size={16} />
          </button>
        </Tip>
        <Tip text={tr("Close")}>
          <button type="button" className="icon-btn tasks-close" onClick={onClose} aria-label={tr("Close")}>
            <Icon name="x" size={16} />
          </button>
        </Tip>
      </div>

      {error && (
        <Notice tone="error" icon="alert-triangle" onDismiss={onClose}>
          {error}
        </Notice>
      )}
      {loading && !issue && <p className="tasks-meta">{tr("Reading the issue…")}</p>}

      {issue && (
        <>
          <h2 className="jira-title">{issue.summary}</h2>
          <p className="tasks-meta">
            {[issue.type, issue.reporter && tr("by {name}", { name: issue.reporter }), issue.assignee && tr("assigned to {name}", { name: issue.assignee })].filter(Boolean).join(" · ")}
          </p>
          {issue.labels.length > 0 && (
            <div className="jira-labels">
              {issue.labels.map((label) => (
                <span key={label} className="tasks-label" style={{ borderColor: "var(--line)" }}>
                  {label}
                </span>
              ))}
            </div>
          )}
          <div className="jira-description">
            {issue.description.trim() ? <Markdown text={issue.description} onOpenFile={() => {}} diagrams /> : <p className="tasks-meta">{tr("No description.")}</p>}
          </div>

          <div className="tasks-detail-foot jira-foot">
            <div className="jira-place">
              <span className="tasks-field-name">{tr("Start in")}</span>
              <Select value={place ? `${place.machine}|${place.root}` : ""} options={options} onChange={(value) => setPicked(places.find((p) => `${p.machine}|${p.root}` === value) ?? null)} placeholder={tr("Pick a repository…")} />
            </div>
            {reason && (
              <p id="jira-start-why" className="jira-start-why">
                {reason}
              </p>
            )}
            <div className="jira-actions">
              <button type="button" className="btn primary jira-start" disabled={!place} aria-describedby={reason ? "jira-start-why" : undefined} onClick={start}>
                <Icon name="play" size={14} /> {tr("Start agent")}
              </button>
              <Menu
                label={tr("Send to a running agent")}
                side="top"
                align="end"
                trigger={
                  <button type="button" className="btn jira-send">
                    {tr("Send to an agent…")}
                  </button>
                }
                items={[
                  { label: tr("For work"), icon: "send", hint: tr("the issue as its prompt"), onSelect: () => onSend(false) },
                  { label: tr("For grooming"), icon: "sparkles", hint: tr("/grill-me, then the issue"), onSelect: () => onSend(true) },
                ]}
              />
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
