// The waking panel over an asleep pane: the terminal shows read-only, the mount wakes the agent once per sleep, and a
// failed wake says why with Wake again and Open its shell. After Open its shell a notice over the live terminal
// offers Wake; nothing wakes by itself again.

import { useEffect, useSyncExternalStore } from "react";
import type { PaneAsleep } from "@/features/roster/api";
import { t } from "@/lib/i18n";
import { Icon, Notice } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";
import { agentWakeKey } from "./sleep";
import { markShellOpened, shellOpened, stateOf, subscribeWakes, wakeAgent, wakesVersion } from "./wakeAgent";

const agentName = (agent: string): string => VENDOR_NAME[agent] ?? agent;
const useWakes = () => useSyncExternalStore(subscribeWakes, wakesVersion, wakesVersion);

// WakePanel is the panel covering the pane body while its agent is asleep: said waking first, then on failure why,
// with Wake again (another attempt) and Open its shell (the panel goes, the terminal turns writable).
export function WakePanel({ machineId, paneId, asleep }: { machineId: string; paneId: string; asleep: PaneAsleep }) {
  const key = agentWakeKey(machineId, paneId, asleep);
  useWakes();
  const st = stateOf(key);
  useEffect(() => {
    if (stateOf(key).state === "idle" && !shellOpened(key)) void wakeAgent(machineId, paneId, key);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const agent = agentName(asleep.agent);
  if (st.state === "failed") {
    return (
      <div className="wake-panel" role="status">
        <Icon name="moon" size={18} />
        <p>{t("{agent} did not wake", { agent })}</p>
        {st.why && <p className="wake-why">{st.why}</p>}
        <div className="wake-actions">
          <button type="button" className="btn primary" onClick={() => void wakeAgent(machineId, paneId, key)}>
            {t("Wake again")}
          </button>
          <button type="button" className="btn" onClick={() => markShellOpened(key)}>
            {t("Open its shell")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="wake-panel" role="status">
      <Icon name="moon" size={18} />
      <p>{t("Waking {agent} on its conversation…", { agent })}</p>
    </div>
  );
}

// AsleepNotice is the notice over an opened asleep shell: who sleeps here, and Wake pressed by the person.
export function AsleepNotice({ machineId, paneId, asleep }: { machineId: string; paneId: string; asleep: PaneAsleep }) {
  const key = agentWakeKey(machineId, paneId, asleep);
  useWakes();
  const st = stateOf(key);
  const agent = agentName(asleep.agent);
  const waking = st.state === "waking";
  const action = (
    <button type="button" className="btn" disabled={waking} onClick={() => void wakeAgent(machineId, paneId, key)}>
      {waking ? t("Waking {agent}…", { agent }) : t("Wake")}
    </button>
  );
  return (
    <Notice tone="info" icon="moon" className="wake-notice" action={action}>
      {t("{agent} is asleep here.", { agent })}
      {st.state === "failed" && st.why ? ` ${st.why}` : ""}
    </Notice>
  );
}
