// The inspector's Overview: what one agent's workspace is on, each fact only when it has one (a missing fact is left
// out, never "None"): the branch and its distance from upstream, the pull requests with their checks, the issues, the
// note, the agents' progress lines, the live ports (Preview and Stop as the status bar has them), the context and what
// it cost so far, the subagents at work and the machine. A folder the screen-sharing mode hides shows none of it.

import { useEffect, useMemo, type ReactNode } from "react";
import PortsSection from "@/features/ports/PortsSection";
import type { Machine, Pane, Session } from "@/features/roster/api";
import { refreshPRs } from "@/features/roster/cardApi";
import { detailsOf } from "@/features/roster/cardFacts";
import { Freshness, IssuesSection, NoteSection, ProgressSection, PullRequestsSection } from "@/features/roster/overviewSections";
import { subagentCount, subagentsOf, syncTip, syncWords } from "@/features/roster/sidebarAgents";
import { useSharing } from "@/features/roster/useSharing";
import { contextOf, estimateWords } from "@/features/usage/summary";
import { t } from "@/lib/i18n";
import { Icon, Tip } from "@/ui";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="hc-section ov-fact">
      <h3 className="hc-label">{label}</h3>
      <div className="ov-body">{children}</div>
    </section>
  );
}

export default function Overview({ machine, session, pane, viewOnly, hidden }: { machine: Machine; session: Session; pane: Pane; viewOnly: boolean; hidden: boolean }) {
  const share = useSharing();
  const details = useMemo(() => detailsOf(session, pane.id, hidden), [session, pane.id, hidden]);
  const panes = details.prs.map((p) => p.paneId).join(" ");
  useEffect(() => {
    if (!viewOnly && panes) refreshPRs(machine.id, panes.split(" ")).catch(() => {}); // the requests shown as they stand now; a read that fails leaves the state it has
  }, [viewOnly, machine.id, panes]);
  if (hidden) return <div className="overview hc" />;
  const sync = syncWords(session.sync);
  const { percent, tone } = contextOf(pane.usage);
  const cost = pane.usage?.cost ?? 0;
  const working = subagentCount(pane);
  const subagents = subagentsOf(pane);
  const core = machine.health?.remuda_core;
  return (
    <div className="overview hc">
      {session.branch && (
        <Fact label={t("Branch")}>
          <span className="ov-branch">
            <Icon name="git-branch" size={14} />
            <span className="ov-mono">{session.branch}</span>
            {sync && (
              <Tip text={syncTip(session.sync)}>
                <span className="ov-sync" tabIndex={0}>
                  {sync}
                </span>
              </Tip>
            )}
          </span>
        </Fact>
      )}
      <PullRequestsSection prs={details.prs} machine={machine} session={session} editable={!viewOnly} />
      <IssuesSection issues={details.issues} />
      <NoteSection machine={machine} session={session} name={session.name} note={details.note} editable={!viewOnly} />
      <ProgressSection progress={details.progress} />
      {details.prs.length > 0 && <Freshness prs={details.prs} />}
      <PortsSection machine={machine} session={session} viewOnly={viewOnly} />
      {(percent !== null || cost > 0) && (
        <Fact label={t("Context")}>
          {percent !== null && <p className={`ov-line${tone ? ` is-${tone}` : ""}`}>{t("{percent} % of the window", { percent })}</p>}
          {cost > 0 && <p className="ov-line">{t("{estimate} so far, an estimate, not a bill", { estimate: estimateWords(cost) })}</p>}
        </Fact>
      )}
      {working > 0 && (
        <Fact label={t("Subagents · {n}", { n: working })}>
          {subagents.list.map((sub) => (
            <p key={sub.id} className="ov-line">
              {share.redact(sub.description)}
            </p>
          ))}
          {subagents.more > 0 && <p className="ov-line ov-dim">{t("{n} more, not named", { n: subagents.more })}</p>}
        </Fact>
      )}
      <Fact label={t("Machine")}>
        <p className="ov-line">{share.machineLabel(machine)}</p>
        {core && <p className="ov-line ov-dim">{t("remuda-core {version}", { version: core })}</p>}
      </Fact>
    </div>
  );
}
