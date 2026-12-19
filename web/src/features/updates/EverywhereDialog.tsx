// Update everywhere: every connected machine's updates as steps with a tick each — only the pending ones across the
// fleet, every update a machine offers when opened for one machine — each with the command it runs, shown before Run;
// then the run, one step after another on the server, the page's own host last, with how each went and one summary.
// Closing the dialog keeps the run going.

import { useEffect, useRef, useState } from "react";
import { useRoster } from "@/features/roster/useRoster";
import { useSharing } from "@/features/roster/useSharing";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { Dialog, Notice } from "@/ui";
import { t } from "@/lib/i18n";
import { everywherePlan, fetchEverywhere, startEverywhere, type Batch, type Step } from "./api";
import { byMachine, hostRestarting, machineTick, pendingKeys, pickedSteps, shownSteps, stateWords, stepKey, summaryWords, toggledMachine } from "./everywhere";

export default function EverywhereDialog({ machineId, onClose }: { machineId?: string; onClose: () => void }) {
  const { host, machines } = useRoster();
  const { machineLabel, redact } = useSharing(); // under the screen-sharing mode the machines and their folders by their neutral names
  const { data: plan, error, loading } = useQuery(everywherePlan, []);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [failure, setFailure] = useState("");
  const [starting, setStarting] = useState(false);
  const [gone, setGone] = useState(false); // the run went down with the page's own remuda, restarting onto its release
  const [picked, setPicked] = useState<string[] | null>(null);
  const shown = useRef<Batch | null>(null);
  shown.current = batch;
  useEffect(() => {
    if (!batch || batch.done || gone) return;
    const id = batch.id;
    const lost = (e: unknown) => (hostRestarting(shown.current?.steps ?? [], host?.id) ? setGone(true) : setFailure(errMsg(e)));
    const timer = setInterval(() => fetchEverywhere(id).then(setBatch, lost), 2000);
    return () => clearInterval(timer);
  }, [batch?.id, batch?.done, gone]); // eslint-disable-line react-hooks/exhaustive-deps
  // the ticks start on what has something newer known, once the plan arrives
  useEffect(() => {
    if (!plan || picked !== null) return;
    setPicked(pendingKeys(shownSteps(plan, machineId)));
  }, [plan, picked, machineId]);
  const run = async (steps: Step[]) => {
    setStarting(true);
    setFailure("");
    try {
      setBatch(await startEverywhere(steps));
    } catch (e) {
      setFailure(errMsg(e));
    } finally {
      setStarting(false);
    }
  };
  const listed = machineId === undefined ? undefined : machines.find((mc) => mc.id === machineId);
  const machineName = redact((listed ? machineLabel(listed).split(" · ")[0] : machineId) ?? "");
  const steps = shownSteps(plan ?? [], machineId);
  const ticks = picked ?? [];
  const chosen = pickedSteps(steps, ticks);
  const toggle = (key: string) => setPicked(ticks.includes(key) ? ticks.filter((k) => k !== key) : [...ticks, key]);
  return (
    <Dialog title={machineId === undefined ? t("Update everywhere") : t("Update on {machine}", { machine: machineName })} icon="refresh-cw" size="md" onClose={onClose} className="updates everywhere">
      {(error || failure) && <Notice tone="error">{redact(failure || error || "")}</Notice>}
      {batch ? (
        <>
          {byMachine(batch.steps).map((group) => (
            <section key={group.machine} className="everywhere-machine">
              <h3>{redact(group.label)}</h3>
              <ul className="everywhere-steps">
                {group.steps.map((step) => (
                  <li key={step.what} className={`is-${step.state}`}>
                    <span className="everywhere-title">{redact(step.title)}</span>
                    <span className="everywhere-state">{redact(stateWords(step))}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {gone ? (
            <Notice tone="info">{t("remuda here is restarting onto its new version; the page offers a reload once it answers.")}</Notice>
          ) : (
            <Notice tone={batch.done ? (batch.steps.some((s) => s.state === "failed") ? "warn" : "success") : "info"}>
              {!batch.done && <span className="spinner" aria-hidden="true" />} {summaryWords(batch.steps, batch.done)}
              {batch.done && hostRestarting(batch.steps, host?.id) ? ` · ${t("remuda here restarts now; the page offers a reload once the new version answers.")}` : ""}
            </Notice>
          )}
        </>
      ) : loading && !plan ? (
        <Notice tone="hint">{t("Looking at every machine…")}</Notice>
      ) : steps.length === 0 ? (
        machineId === undefined ? (
          <Notice tone="success">{t("Everything is up to date on every connected machine.")}</Notice>
        ) : (
          <Notice tone="hint">{t("Nothing remuda can update on {machine}.", { machine: machineName })}</Notice>
        )
      ) : (
        <>
          <p className="modal-hint">{t("One step after another, each as its command says; a step that fails leaves the rest to run. The page's own remuda goes last: it restarts once its step ends.")}</p>
          {byMachine(steps).map((group) => {
            const tick = machineTick(group.steps, ticks);
            return (
              <section key={group.machine} className="everywhere-machine">
                <h3>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={tick === "all"}
                      ref={(el) => {
                        if (el) el.indeterminate = tick === "some";
                      }}
                      onChange={() => setPicked(toggledMachine(group.steps, ticks))}
                    />
                    <span>{redact(group.label)}</span>
                  </label>
                </h3>
                <ul className="everywhere-steps pick-list">
                  {group.steps.map((step) => (
                    <li key={step.what}>
                      <label className="pick-row">
                        <input type="checkbox" checked={ticks.includes(stepKey(step))} onChange={() => toggle(stepKey(step))} />
                        <span className="pick-name everywhere-title">{redact(step.title)}</span>
                        {!step.pending && <span className="pick-hint">{t("no newer version known")}</span>}
                      </label>
                      <details>
                        <summary>{t("Command")}</summary>
                        <code className="updates-cmd">{redact(step.command)}</code>
                      </details>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          {batch && !batch.done ? t("Close (it keeps running)") : t("Close")}
        </button>
        {!batch && steps.length > 0 && (
          <button type="button" className="btn primary" disabled={starting || chosen.length === 0} onClick={() => void run(chosen)}>
            {t("Run {n}", { n: chosen.length })}
          </button>
        )}
      </div>
    </Dialog>
  );
}
