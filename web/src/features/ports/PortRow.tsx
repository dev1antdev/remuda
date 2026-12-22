// One listening port with its two actions, drawn by the status bar's popup and the inspector's Overview: the number,
// what listens and where, Preview (the port opened through this cockpit) and Stop (SIGTERM, after a confirm that names
// the process, the port and the machine). A viewer sees the port and nothing to press.

import { actions } from "@/app/store";
import type { Machine } from "@/features/roster/api";
import { useSharing } from "@/features/roster/useSharing";
import { previewServed } from "@/features/triggers/offer";
import { t } from "@/lib/i18n";
import { errMsg } from "@/lib/text";
import { Icon, Tip } from "@/ui";
import { stopPort } from "./api";
import { processWithPid, processWords, stopAsk, stoppedWords, type MachinePort } from "./ports";

// useStopPort is the Stop a port's row asks for: the confirm first, then the SIGTERM, the toast and a fresh reading
export function useStopPort(machine: Machine, onStopped: () => void): (port: MachinePort) => void {
  const { machineLabel, redact } = useSharing();
  return (port) =>
    actions.ask(redact(stopAsk(port, machineLabel(machine))), t("Stop it"), () => {
      stopPort(machine.id, port)
        .then(() => {
          actions.notify(stoppedWords(port), { brief: true });
          onStopped();
        })
        .catch((e) => actions.notify(errMsg(e), { error: true }));
    });
}

export function PortRow({ machine, port, viewOnly, onStop }: { machine: Machine; port: MachinePort; viewOnly: boolean; onStop: (port: MachinePort) => void }) {
  return (
    <div className="port-row">
      <span className="port-number">{port.port}</span>
      <span className="port-what">
        <span className="port-process">{processWords(port)}</span>
        <span className="port-address">{port.address}</span>
      </span>
      {!viewOnly && (
        <span className="port-actions">
          <Tip text={t("Open it through this cockpit, in a tab of its own")} side="top">
            <button type="button" className="btn ghost sm" onClick={() => void previewServed(machine.id, port.port)}>
              <Icon name="external-link" size={12} />
              {t("Preview")}
            </button>
          </Tip>
          <Tip text={t("Stop {process}", { process: processWithPid(port) })} side="top">
            <button type="button" className="btn ghost sm port-stop" onClick={() => onStop(port)}>
              <Icon name="square" size={12} />
              {t("Stop")}
            </button>
          </Tip>
        </span>
      )}
    </div>
  );
}
