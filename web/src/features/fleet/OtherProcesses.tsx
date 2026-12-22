// A machine's other processes: what listens there for no workspace of remuda's (its own, one outside every folder), a
// folded section of the machine's Fleet card — read only while it is open — each with Stop behind the same confirm the
// workspaces' ports have. The workspaces' own ports live in the Overview of their agent.

import { useState } from "react";
import type { Machine } from "@/features/roster/api";
import { fetchPorts } from "@/features/ports/api";
import { PortRow, useStopPort } from "@/features/ports/PortRow";
import { portGroups } from "@/features/ports/ports";
import { useSharing } from "@/features/roster/useSharing";
import { t } from "@/lib/i18n";
import { useQuery } from "@/lib/query";
import { ago } from "@/lib/time";
import { Icon } from "@/ui";

export default function OtherProcesses({ machine, viewOnly }: { machine: Machine; viewOnly: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="fleet-fold">
      <button type="button" className="linkish fleet-fold-head" aria-expanded={open} aria-controls={`fleet-other-${machine.id}`} onClick={() => setOpen(!open)}>
        <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
        {t("Other processes")}
      </button>
      {open && <OtherList machine={machine} viewOnly={viewOnly} />}
    </section>
  );
}

function OtherList({ machine, viewOnly }: { machine: Machine; viewOnly: boolean }) {
  const { redact, machineLabel } = useSharing();
  const reading = useQuery(() => fetchPorts(machine.id), [machine.id], { every: 5000, enabled: machine.state === "connected" });
  const stop = useStopPort(machine, reading.reload);
  const data = reading.data;
  const other = data?.read ? portGroups(machine.sessions, data.ports).other : [];
  const failed = data?.error || reading.error;
  const words = data?.unsupported ? redact(data.unsupported) : failed ? redact(failed) : !data?.read ? t("Looking at the ports…") : other.length === 0 ? t("Nothing else listens on {machine}.", { machine: machineLabel(machine) }) : "";
  return (
    <div className="fleet-fold-body" id={`fleet-other-${machine.id}`}>
      {words && <p className="fleet-note">{words}</p>}
      {other.map((port) => (
        <PortRow key={`${port.pid}:${port.port}`} machine={machine} port={port} viewOnly={viewOnly} onStop={stop} />
      ))}
      {data?.at && other.length > 0 && <p className="fleet-note dim">{t("Read {ago} on {machine}", { ago: ago(data.at), machine: machineLabel(machine) })}</p>}
    </div>
  );
}
