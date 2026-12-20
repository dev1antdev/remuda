// Schedules: prompts sent to an agent on a timetable, a fresh agent started in a folder, or one of the scenes. A list with the next and last run, a switch per row, "Run now", and the editor.

import { useState } from "react";
import type { Machine } from "@/features/roster/api";
import { machineLabel } from "@/features/roster/options";
import { onWindows } from "@/features/roster/system";
import { useRoster } from "@/features/roster/useRoster";
import { useQuery } from "@/lib/query";
import { basename, errMsg } from "@/lib/text";
import { ago, whenAhead } from "@/lib/time";
import { Dialog, Empty, Icon, Logo, Notice, Tip } from "@/ui";
import { agentWords, deniedWords, watchedWords } from "./agent";
import { PERIODS } from "@/features/usage/format";
import Select from "@/ui/Select";
import { agentSpendWords, promptSpendWords } from "./spend";
import { deleteSchedule, fetchScheduleSpend, fetchSchedules, putSchedule, runSchedule, type Schedule } from "./api";
import { NEVER } from "./cron";
import { cronWords } from "./cronWords";
import { kindOf } from "./kind";
import { overview, resultTone, resultWords } from "./runs";
import { ScheduleEditor } from "./ScheduleEditor";
import { sceneScheduleWords } from "./scene";
import { useScenes } from "@/features/scenes/api";
import { t } from "@/lib/i18n";

export default function Schedules({ machines, onClose, ask, embedded = false }: {
  machines: Machine[];
  onClose: () => void;
  ask: (text: string, label: string, run: () => void) => void;
  embedded?: boolean;
}) {
  const { agents } = useRoster();
  const scenes = useScenes(true);
  const agentLabel = (id: string | undefined) => agents.find((a) => a.id === id)?.label ?? id ?? "";
  const [actionError, setActionError] = useState("");
  const [editing, setEditing] = useState<Partial<Schedule> | null>(null);
  const [days, setDays] = useState("7");
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { data: items, error: fetchError, reload, mutate } = useQuery(fetchSchedules, []);
  const { data: spend, error: spendError, reload: reloadSpend } = useQuery(() => fetchScheduleSpend(Number(days), tz), [days, tz], { keep: true });
  const error = actionError || fetchError || spendError;
  const loading = items === null && !fetchError;
  const summary = items ? overview(items) : null;
  const fail = (e: unknown) => setActionError(errMsg(e));

  // the switch flips at once; a failed save flips it back
  const toggle = (s: Schedule, enabled: boolean) => {
    const flip = (to: boolean) => mutate((list) => list?.map((x) => (x.id === s.id ? { ...x, enabled: to } : x)) ?? list);
    flip(enabled);
    putSchedule({ ...s, enabled }).then(reload, (e) => {
      fail(e);
      flip(s.enabled);
    });
  };

  const controls = (
    <>
      <Select value={days} onChange={setDays} options={PERIODS} />
      <button type="button" className="btn sm" onClick={() => setEditing({ enabled: true })}>
        <Icon name="plus" size={12} /> {t("New")}
      </button>
    </>
  );
  const content = (
    <>
      <Notice tone="hint">
        {t(
          "A prompt sent to the agent running in a folder, a fresh agent started in a folder with a prompt, or one of your scenes, on a timetable — in the remuda host's local time. A run is skipped and noted while the agent it would reach — or the one its last run started — is still working or waits for an answer, so nothing piles up; a minute with no agent there is noted and pushed.",
        )}
      </Notice>
      {error && (
        <Notice
          tone="error"
          onDismiss={() => setActionError("")}
          action={
            items === null && fetchError ? (
              <button type="button" className="btn sm" onClick={reload}>
                {t("Try again")}
              </button>
            ) : undefined
          }
        >
          {error}
        </Notice>
      )}
      {loading && (
        <div className="schedules-list" aria-busy="true" aria-label={t("Reading the automations…")}>
          <span className="bone schedule-bone" />
          <span className="bone schedule-bone" />
        </div>
      )}
      {items && items.length === 0 && !editing && (
        <Empty
          small
          icon="calendar"
          title={t("No automations yet.")}
          hint={t("An automation sends a prompt, starts an agent or runs a scene on a timetable.")}
          action={
            <button type="button" className="btn" onClick={() => setEditing({ enabled: true })}>
              {t("New automation…")}
            </button>
          }
        />
      )}
      {summary && items && items.length > 0 && (
        <p className="schedules-overview">
          {summary.next
            ? t("Next: {label} {when}", { label: summary.next.label, when: whenAhead(summary.next.at) })
            : summary.off
              ? t("Every automation is off: nothing is scheduled.")
              : t("Nothing is scheduled to run.")}
          {summary.last && (
            <>
              {" · "}
              {t("Last: {label} {ago}", { label: summary.last.label, ago: ago(summary.last.at) })}: <span className={summary.last.tone}>{summary.last.words}</span>
            </>
          )}
        </p>
      )}
      {items !== null && (
        <div className="schedules-list">
          {items.map((s) => {
            const promptSpend = kindOf(s) === "prompt" && spend ? promptSpendWords(s, spend) : undefined;
            return (
              <div key={s.id} className={`schedule${s.enabled ? "" : " off"}`}>
                <input type="checkbox" checked={s.enabled} title={s.enabled ? t("On") : t("Off")} aria-label={s.enabled ? t("On") : t("Off")} onChange={(e) => toggle(s, e.target.checked)} />
                <div className="schedule-copy">
                  <div className="schedule-label">
                    {kindOf(s) === "scene" && <Icon name="layers" size={12} className="schedule-kind-mark" aria-label={t("Runs a scene")} />}
                    {kindOf(s) === "agent" && (
                      <span className="schedule-agent-mark" aria-label={t("Starts {agent}", { agent: agentLabel(s.agent) })}>
                        <Logo agent={s.agent ?? ""} />
                      </span>
                    )}
                    {s.label}
                  </div>
                  <div className="schedule-sub">
                    {cronWords(s.cron) ?? <code>{s.cron}</code>} ·{" "}
                    {kindOf(s) === "scene"
                      ? sceneScheduleWords(s, scenes)
                      : kindOf(s) === "agent"
                        ? agentWords(s, machineLabel(machines, s.machine), basename(s.dir), agentLabel(s.agent))
                        : `${machineLabel(machines, s.machine)} · ${basename(s.dir)}`}
                    {watchedWords(s) && <span> · {watchedWords(s)}</span>}
                    {s.enabled && s.next && s.next !== NEVER && <span> · {t("next {when}", { when: whenAhead(s.next) })}</span>}
                    {s.last_run && s.last_run !== NEVER && (
                      <>
                        {" · "}
                        <span className={resultTone(s)}>
                          {t("last {ago}: {result}", { ago: ago(s.last_run), result: resultWords(s) })}
                        </span>
                      </>
                    )}
                  </div>
                  {kindOf(s) === "agent" && spend && (
                    <div className="schedule-sub">{agentSpendWords(s, spend, agentLabel(s.agent), onWindows(machines.find((m) => m.id === s.machine)))}</div>
                  )}
                  {promptSpend && <div className="schedule-sub">{promptSpend}</div>}
                  {deniedWords(s) && (
                    <div className="schedule-denied">
                      <Icon name="alert-triangle" size={12} /> {deniedWords(s)}
                    </div>
                  )}
                </div>
                <Tip text={t("Run now")}>
                  <button type="button" className="icon-btn" aria-label={t("Run now")} onClick={() => void runSchedule(s.id ?? "").then(() => { reload(); reloadSpend(); }, fail)}>
                    <Icon name="zap" size={14} />
                  </button>
                </Tip>
                <Tip text={t("Edit")}>
                  <button type="button" className="icon-btn" aria-label={t("Edit")} onClick={() => setEditing(s)}>
                    <Icon name="sliders" size={14} />
                  </button>
                </Tip>
                <Tip text={t("Delete")}>
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={t("Delete")}
                    onClick={() => ask(t("Delete the automation “{label}”?", { label: s.label }), t("Delete"), () => void deleteSchedule(s.id ?? "").then(reload, fail))}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </Tip>
              </div>
            );
          })}
        </div>
      )}
      {editing && (
        <ScheduleEditor
          key={editing.id ?? "new"} // a different schedule is a fresh form
          machines={machines}
          value={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}
    </>
  );
  if (embedded) {
    return (
      <section className="settings-section schedules-settings">
        <h3>{t("Automations")}</h3>
        <div className="settings-controls">{controls}</div>
        {content}
      </section>
    );
  }
  return (
    <Dialog
      title={t("Automations")}
      icon="calendar"
      size="md"
      className="schedules"
      onClose={onClose}
      controls={controls}
    >
      {content}
    </Dialog>
  );
}
