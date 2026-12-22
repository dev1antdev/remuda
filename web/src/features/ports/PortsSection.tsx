// The live ports of one workspace for the inspector's Overview: read from the machine every five seconds while the
// section is on screen, each port with Preview and Stop as the status bar's popup has them. Only listed when it has a port.

import type { Machine, Session } from "@/features/roster/api";
import { t } from "@/lib/i18n";
import { useQuery } from "@/lib/query";
import { fetchPorts } from "./api";
import { PortRow, useStopPort } from "./PortRow";

export default function PortsSection({ machine, session, viewOnly }: { machine: Machine; session: Session; viewOnly: boolean }) {
  const reading = useQuery(() => fetchPorts(machine.id), [machine.id], { every: 5000, enabled: machine.state === "connected" });
  const stop = useStopPort(machine, reading.reload);
  const mine = (reading.data?.read ? reading.data.ports : []).filter((port) => port.workspace === session.id).sort((a, b) => a.port - b.port);
  if (mine.length === 0) return null;
  return (
    <section className="hc-section ov-ports">
      <h3 className="hc-label">{t("Live ports · {n}", { n: mine.length })}</h3>
      {mine.map((port) => (
        <PortRow key={`${port.pid}:${port.port}`} machine={machine} port={port} viewOnly={viewOnly} onStop={stop} />
      ))}
    </section>
  );
}
