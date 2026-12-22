// The sections of a workspace's details — the note, the agents' progress lines, the pull requests with their checks, the
// issues its work names — each only when it has something, drawn by the hover card (CardDetails.tsx) and the inspector's
// Overview. Every action they carry stays: Edit the note, the request's menu, copy and open. A viewer's are read-only.

import { actions } from "@/app/store";
import { copyText, openUrl } from "@/lib/host";
import { useNow } from "@/lib/clock";
import { t } from "@/lib/i18n";
import { ago } from "@/lib/time";
import { Icon, Logo, Tip, tipLines } from "@/ui";
import { VENDOR_NAME, brandColor } from "@/ui/brand";
import { freshnessOf, freshWords, noteDir, type CardIssue } from "./cardFacts";
import { checkoutOf, prHost, prLook, prNumber, prRepo, prTitle, type CardPR } from "./cardPR";
import { panelOpener } from "./prMenu";
import { checksTone, checksWords, reviewTone, reviewWords } from "./prStatus";
import type { Machine, Progress, Session } from "./api";

export function NoteSection({ machine, session, name, note, editable }: { machine: Machine; session: Session; name: string; note: string; editable: boolean }) {
  if (!note) return null;
  const editNote = () => actions.openDialog({ kind: "note", machineId: machine.id, dir: noteDir(session), name, text: note });
  return (
    <section className="hc-section">
      <h3 className="hc-label">{t("Note")}</h3>
      {editable ? (
        <Tip text={t("Edit the note")}>
          <button type="button" className="linkish hc-note" onClick={editNote}>
            {note}
          </button>
        </Tip>
      ) : (
        <p className="hc-note">{note}</p>
      )}
    </section>
  );
}

export function ProgressSection({ progress }: { progress: Progress[] }) {
  const now = useNow(15_000);
  if (progress.length === 0) return null;
  return (
    <section className="hc-section">
      <h3 className="hc-label">{progress.length > 1 ? t("Progress · {n}", { n: progress.length }) : t("Progress")}</h3>
      {progress.map((p) => (
        <ProgressItem key={p.pane} update={p} now={now} />
      ))}
    </section>
  );
}

export function PullRequestsSection({ prs, machine, session, editable }: { prs: CardPR[]; machine: Machine; session: Session; editable: boolean }) {
  if (prs.length === 0) return null;
  return (
    <section className="hc-section">
      <h3 className="hc-label">{prs.length > 1 ? t("Pull requests · {n}", { n: prs.length }) : t("Pull request")}</h3>
      {prs.map((p) => (
        <PRItem key={p.pr.url} item={p} machine={machine} session={session} editable={editable} />
      ))}
    </section>
  );
}

export function IssuesSection({ issues }: { issues: CardIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <section className="hc-section">
      <h3 className="hc-label">{issues.length > 1 ? t("Issues · {n}", { n: issues.length }) : t("Issue")}</h3>
      {issues.map((issue) => (
        <IssueItem key={issue.url} issue={issue} />
      ))}
    </section>
  );
}

// ProgressItem is one agent's progress line: its logo, the text, the agent and when it was published; an outdated one
// is dimmed and tagged
function ProgressItem({ update, now }: { update: Progress; now: number }) {
  return (
    <div className={`hc-item${update.outdated ? " is-outdated" : ""}`}>
      <span className="hc-icon" style={{ color: brandColor(update.agent) }}>
        <Logo agent={update.agent} />
      </span>
      <span className="hc-text">
        <span className="hc-title">{update.text}</span>
        <span className="hc-meta">
          <span>{VENDOR_NAME[update.agent] ?? update.agent}</span>
          <span>{ago(update.at, now)}</span>
          {update.outdated && <span className="hc-state">{t("Outdated")}</span>}
        </span>
      </span>
    </div>
  );
}

// PRItem is one request: its state's icon, its title (a button that opens the panel for the person), its number,
// state and repository, its checks and review, and copy and open on its site at the right
function PRItem({ item, machine, session, editable }: { item: CardPR; machine: Machine; session: Session; editable: boolean }) {
  const { pr } = item;
  const open = editable ? panelOpener(machine.id, item.paneId, pr, checkoutOf(session, item.paneId)) : null;
  const look = prLook(pr);
  const status = pr.status;
  const review = status ? reviewWords(status) : "";
  return (
    <div className="hc-item">
      <span className={`hc-icon tone-${look.tone}`}>
        <Icon name={look.icon} size={14} />
      </span>
      <span className="hc-text">
        {open ? (
          <Tip text={t("Open in the panel")}>
            <button type="button" className="linkish hc-title" onClick={open}>
              {prTitle(pr)}
            </button>
          </Tip>
        ) : (
          <span className="hc-title">{prTitle(pr)}</span>
        )}
        <span className="hc-meta">
          <span>{prNumber(pr)}</span>
          <span className={`hc-state tone-${look.tone}`}>{look.label}</span>
          <span className="hc-where">{prRepo(pr.url)}</span>
        </span>
        {status && (
          <span className="hc-chips">
            <span className={`pr-state is-${checksTone(status)}`}>
              <i className="pr-dot" aria-hidden="true" />
              {checksWords(status)}
            </span>
            {review && <span className={`pr-state is-${reviewTone(status)}`}>{review}</span>}
          </span>
        )}
      </span>
      <LinkButtons url={pr.url} host={prHost(pr.url)} />
    </div>
  );
}

// IssueItem is a Jira issue the work names, or a GitHub issue the request closes
function IssueItem({ issue }: { issue: CardIssue }) {
  return (
    <div className="hc-item">
      <span className={`hc-icon${issue.jira ? ` jira-chip tone-${issue.tone}` : " tone-none"}`}>{issue.jira ? <i className="jira-dot" aria-hidden="true" /> : <Icon name="circle-dot" size={14} />}</span>
      <span className="hc-text">
        <span className="hc-title">{issue.title}</span>
        <span className="hc-meta">
          <span>{issue.key}</span>
          {issue.state && <span className="hc-state">{issue.state}</span>}
          <span className="hc-where">{issue.where}</span>
        </span>
      </span>
      <LinkButtons url={issue.url} host={issue.jira ? "Jira" : "GitHub"} />
    </div>
  );
}

// LinkButtons copy an address and open it on its site
function LinkButtons({ url, host }: { url: string; host: string }) {
  const copy = async () => {
    if (await copyText(url)) actions.notify(t("Link copied"), { brief: true });
  };
  return (
    <span className="hc-links">
      <Tip text={t("Copy link")}>
        <button type="button" className="icon-btn sm" aria-label={t("Copy link")} onClick={() => void copy()}>
          <Icon name="copy" size={14} />
        </button>
      </Tip>
      <Tip text={t("Open on {host}", { host })}>
        <button type="button" className="icon-btn sm" aria-label={t("Open on {host}", { host })} onClick={() => openUrl(url)}>
          <Icon name="external-link" size={14} />
        </button>
      </Tip>
    </span>
  );
}

// Freshness is the card's foot: a read under way, a read that failed with how old the state shown is, or when the
// site last answered
export function Freshness({ prs }: { prs: CardPR[] }) {
  const now = useNow(15_000);
  const f = freshnessOf(prs);
  const words = freshWords(f, now);
  if (!words) return null;
  const line = (
    <div className={`hc-foot${f.kind === "failed" ? " is-failed" : ""}`}>
      {f.kind === "reading" && <span className="spinner" aria-hidden="true" />}
      {words}
    </div>
  );
  return f.kind === "failed" && f.reason ? <Tip text={tipLines(f.reason)}>{line}</Tip> : line;
}
