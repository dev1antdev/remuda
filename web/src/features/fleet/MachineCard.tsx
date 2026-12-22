// One machine of the Fleet place: its state and name, the bars of what it carries, who runs there, what is out of date
// with the one button that answers it, and — folded under it — its workspaces by memory (Sleep and Wake) and the other
// processes listening there. The ⋯ menu holds the machine's own actions. A machine that does not answer is grey and says
// since when it was read and that its agents keep running. A viewer link's card is drawn from the roster alone: the
// vitals' load and disk, no read of the machine, nothing to press.

import { useState } from "react";
import { act } from "@/app/act";
import { actions } from "@/app/store";
import { removeMachine, type Latest, type Machine } from "@/features/roster/api";
import { MachineMenu } from "@/features/roster/MachineMenu";
import { onWindows, systemWords } from "@/features/roster/system";
import { useMachineHealth } from "@/features/roster/useMachineHealth";
import { useSharing } from "@/features/roster/useSharing";
import UpdatesDialog from "@/features/updates/Updates";
import { t } from "@/lib/i18n";
import { useQuery } from "@/lib/query";
import { Icon } from "@/ui";
import { awayWords, cardBars, offerOf, offerWords, runningOn, runningWords, updateLine } from "./cards";
import { LoadList } from "./LoadList";
import { fetchLoad } from "./loadApi";
import OtherProcesses from "./OtherProcesses";

export default function MachineCard({ machine, latest, serverVersion, viewOnly, step }: {
  machine: Machine;
  latest?: Latest;
  serverVersion?: string;
  viewOnly: boolean;
  step?: { first: boolean; last: boolean; move: (by: -1 | 1) => void }; // a place earlier or later among the machines, when there are several
}) {
  const share = useSharing();
  const name = share.machineLabel(machine);
  const vitals = useMachineHealth(machine, latest, serverVersion, viewOnly);
  const away = machine.state !== "connected";
  const measured = !viewOnly && !away && !onWindows(machine);
  const usage = useQuery(() => fetchLoad(machine.id), [machine.id], { every: 5000, enabled: measured });
  const health = vitals.health;
  const bars = cardBars(measured ? usage.data ?? undefined : undefined, away ? undefined : health);
  const running = runningOn(machine);
  const offer = offerOf(machine, vitals.list, viewOnly);
  const system = [machine.os ? systemWords(machine.os) : "", health?.model].filter(Boolean).join(" · ");
  const press = () => (offer === "update" ? vitals.run("") : void vitals.refresh());
  const remove = () => actions.ask(t("Remove machine “{machine}”? Nothing on the PC is touched.", { machine: name }), t("Remove"), () => void act(removeMachine(machine.id)));
  const [fold, setFold] = useState(false);
  return (
    <article className={`fleet-card${away ? " is-away" : ""}`} data-machine={machine.id} aria-labelledby={`fleet-card-${machine.id}`}>
      {vitals.updateWhat !== null && <UpdatesDialog machine={machine} what={vitals.updateWhat || undefined} onClose={vitals.closeUpdates} onDone={() => void vitals.refresh()} />}
      <header className="fleet-card-head">
        <span className={`machine-state is-${machine.state}`} aria-hidden="true" />
        <h3 className="fleet-card-name" id={`fleet-card-${machine.id}`}>
          {name}
        </h3>
        <span className="fleet-card-state">{machine.state === "connected" ? t("Connected") : machine.state === "connecting" ? t("Connecting…") : t("Away")}</span>
        {!viewOnly && (
          <MachineMenu
            machine={machine}
            inFleet
            onRename={() => actions.openDialog({ kind: "renameMachine", machine })}
            onRemove={machine.id !== "local" ? remove : undefined}
            onStep={step?.move}
            first={step?.first}
            last={step?.last}
          />
        )}
      </header>
      {system && <p className="fleet-card-system dim">{share.redact(system)}</p>}
      {away ? (
        <p className="fleet-card-away">{awayWords(machine)}</p>
      ) : (
        bars.length > 0 && (
          <div className="fleet-bars">
            {bars.map((bar) => (
              <div key={bar.key} className={`fleet-bar${bar.tone ? ` is-${bar.tone}` : ""}`}>
                <span className="fleet-bar-label">{bar.label}</span>
                <span className="fleet-bar-words">{bar.words}</span>
                <span className="fleet-bar-track" aria-hidden="true">
                  <span className="fleet-bar-fill" style={{ width: `${Math.round(bar.share * 100)}%` }} />
                </span>
              </div>
            ))}
          </div>
        )
      )}
      <p className="fleet-card-running">
        <span className="fleet-bar-label">{t("Agents running")}</span> {runningWords(running)}
      </p>
      {machine.state === "error" && machine.error && <p className="fleet-card-error">{share.redact(machine.error)}</p>}
      {!away && (
        <div className={`fleet-update${vitals.worst ? ` is-${vitals.worst}` : ""}`}>
          <span className="fleet-update-line">{updateLine(vitals.list, !!health)}</span>
        </div>
      )}
      {offer && (
        <div className="fleet-card-foot">
          <button type="button" className={`btn${offer === "update" ? " primary" : ""}`} disabled={vitals.busy} onClick={press}>
            {vitals.busy && <Icon name="refresh-cw" size={14} className="spin" />}
            {offerWords(offer)}
          </button>
        </div>
      )}
      {!viewOnly && !away && (
        <section className="fleet-fold">
          <button type="button" className="linkish fleet-fold-head" aria-expanded={fold} aria-controls={`fleet-load-${machine.id}`} onClick={() => setFold(!fold)}>
            <Icon name={fold ? "chevron-down" : "chevron-right"} size={12} />
            {t("Workspaces by memory")}
          </button>
          {fold && (
            <div className="fleet-fold-body" id={`fleet-load-${machine.id}`}>
              {usage.data ? <LoadList usage={usage.data} machine={machine} onPick={() => {}} /> : <p className="fleet-note">{usage.error ?? (onWindows(machine) ? t("Not on Windows yet: Git Bash's ps says nothing of a process's CPU or memory") : t("Measuring…"))}</p>}
            </div>
          )}
        </section>
      )}
      {!viewOnly && !away && !onWindows(machine) && <OtherProcesses machine={machine} viewOnly={viewOnly} />}
    </article>
  );
}
