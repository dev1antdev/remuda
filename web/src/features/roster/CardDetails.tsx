// What a workspace's hover card holds, after Orca's: the note, the pull requests with their checks and review, the
// issues its work names or its request closes, the ports its checkout serves — each section only when it has
// something — and how fresh the requests' state is. CardHover.tsx opens it beside the card.

import { t } from "@/lib/i18n";
import type { Details } from "./cardFacts";
import { Freshness, IssuesSection, NoteSection, ProgressSection, PullRequestsSection } from "./overviewSections";
import type { LivePort, Machine, Session } from "./api";

export function CardDetails({ machine, session, name, details, about, editable }: { machine: Machine; session: Session; name: string; details: Details; about: string[]; editable: boolean }) {
  const { note, prs, issues, ports, progress } = details;
  return (
    <div className="hc">
      {about.length > 0 && (
        <div className="hc-about">
          {about.map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </div>
      )}
      <NoteSection machine={machine} session={session} name={name} note={note} editable={editable} />
      <ProgressSection progress={progress} />
      <PullRequestsSection prs={prs} machine={machine} session={session} editable={editable} />
      <IssuesSection issues={issues} />
      {ports.length > 0 && (
        <section className="hc-section">
          <h3 className="hc-label">{t("Live ports · {n}", { n: ports.length })}</h3>
          {ports.map((port) => (
            <PortRow key={`${port.pid}:${port.port}`} port={port} />
          ))}
        </section>
      )}
      {prs.length > 0 && <Freshness prs={prs} />}
    </div>
  );
}

// PortRow is a port the checkout serves: a dot, the port, what listens and where
function PortRow({ port }: { port: LivePort }) {
  return (
    <div className="hc-port">
      <i className="hc-port-dot" aria-hidden="true" />
      <span className="hc-port-num">{port.port}</span>
      <span className="hc-port-proc">{port.process}</span>
      <span className="hc-port-addr">{port.address}</span>
    </div>
  );
}

