// The activity panel behind the bell: what happened across the agents while nobody was looking — every alert the
// pushes carry, by day, newest first — as an inbox shared across devices. A row opens its pane and marks that entry
// read; its own button marks it read or unread. What a device sent through remuda is a quiet row among them: no
// news, drawn in the quiet colour.

import { useMemo } from "react";
import { useAllPanes } from "@/app/current";
import { actions } from "@/app/store";
import { useRoster } from "@/features/roster/useRoster";
import { hiddenWords } from "@/features/roster/sharing";
import { useSharing } from "@/features/roster/useSharing";
import { usePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { whenShort } from "@/lib/time";
import { Dialog, Icon, Logo, Notice, Tip, type IconName } from "@/ui";
import { clearFeed, FEED_MAX, fetchFeed, markFeed, refsOf, type Entry } from "./api";
import { groupByDay } from "./group";
import FilterBar from "./FilterBar";
import { DEFAULT_FILTER, counts, filterEntries, isFiltering, unreadCount, type Filter } from "./filter";
import { waitingBadges } from "./inbox";
import InboxMenu from "./InboxMenu";
import { t, tn } from "@/lib/i18n";

const KIND_ICONS: Record<string, IconName> = { input: "alert-triangle", done: "circle-check", stuck: "alert-triangle", waiting: "alert-triangle", loop: "refresh-cw", schedule: "calendar", task: "list", test: "bell", budget: "chart", limits: "chart", review: "eye", handover: "arrow-right", recover: "play", machine: "monitor", sent: "send" };

export default function Activity({ onClose }: { onClose: () => void }) {
  const { machines, feedRev, viewOnly } = useRoster();
  const panes = useAllPanes();
  const share = useSharing();
  const { data: entries, error, mutate, reload } = useQuery<Entry[]>(() => fetchFeed(FEED_MAX), [feedRev], { every: 10_000, keep: true });
  const [filter, setFilter] = usePref<Filter>("activity.filter", DEFAULT_FILTER);
  const shown = entries ? filterEntries(entries, filter) : [];
  const badges = useMemo(() => waitingBadges(entries ?? []), [entries]);
  const fail = (e: unknown) => {
    actions.notify(errMsg(e), { error: true });
    reload();
  };
  const mark = (targets: Entry[], read: boolean) => {
    if (targets.length === 0) return;
    const names = refsOf(targets);
    mutate((current) => current?.map((entry) => (names.some((ref) => ref.id === entry.id && ref.at === entry.at) ? { ...entry, unread: !read } : entry)) ?? current);
    markFeed(names, read).catch(fail);
  };
  const clear = (targets: Entry[]) => {
    // the rows go once the server has answered: it may keep a request its core says an agent still waits on
    clearFeed(refsOf(targets))
      .then((done) => {
        const kept = targets.length - done.cleared;
        if (kept > 0) actions.notify(tn(kept, "{n} kept: an agent still waits on it", "{n} kept: agents still wait on them"), { brief: true });
        reload();
      })
      .catch(fail);
  };
  const open = (entry: Entry) => {
    if (!entry.pane) return;
    if (!viewOnly && entry.unread) mark([entry], true);
    actions.openPane(entry.machine, entry.pane);
    onClose();
  };
  const where = (entry: Entry) => {
    const found = panes.find((candidate) => candidate.machine.id === entry.machine && candidate.pane.id === entry.pane);
    const machine = machines.find((candidate) => candidate.id === entry.machine);
    // a row of a hidden folder, or of a pane gone from a hidden machine, keeps its kind and neutral names, not its words
    const hidden = found ? share.sessionHidden(found.machine.id, found.session) : share.machineHidden(entry.machine) || (share.on && share.pref.all);
    const label = machine ? share.machineLabel(machine) : share.redact(entry.machine);
    return { agent: found?.pane.agent ?? "", gone: !!entry.pane && !found, machine: entry.machine !== "local" ? label : "", hidden };
  };
  return (
    <Dialog
      title={t("Activity")}
      icon="bell"
      size="md"
      className="activity-dialog"
      onClose={onClose}
      controls={!viewOnly && entries && entries.length > 0 ? <InboxMenu shown={shown} onMark={mark} onClear={clear} /> : undefined}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {entries && entries.length === 0 && <Notice tone="hint">{t("Nothing yet: a finish, a question, a watchdog note or a task's move lands here as it happens.")}</Notice>}
      {entries && entries.length > 0 && <FilterBar filter={filter} counts={counts(entries, filter)} machines={machines} unread={unreadCount(entries, filter.machine)} onChange={setFilter} />}
      {entries && entries.length > 0 && shown.length === 0 && isFiltering(filter) && <Notice tone="hint">{t("Nothing here with these filters.")}</Notice>}
      {entries &&
        groupByDay(shown).map((day) => (
          <section key={day.label} className="activity-day">
            <h3 className="activity-day-head">{day.label}</h3>
            <ul className="activity-list">
              {day.entries.map((entry) => {
                const at = where(entry);
                return (
                  <li key={entry.id} className="activity-item">
                    <button type="button" className={`activity-row${at.gone ? " gone" : ""}${entry.quiet ? " quiet" : ""}${entry.unread ? " unread" : ""}`} disabled={!entry.pane} onClick={() => open(entry)} title={at.gone ? t("That pane is gone") : entry.pane ? t("Open the pane") : undefined}>
                      <span className="activity-when">{whenShort(entry.at)}</span>
                      {at.agent ? <Logo agent={at.agent} /> : <Icon name={KIND_ICONS[entry.kind] ?? "bell"} size={14} />}
                      <span className="activity-text">
                        <span className="activity-title">
                          {share.redact(entry.title)}
                          {at.machine && <span className="activity-machine"> · {at.machine}</span>}
                          {badges.has(entry.id) && <span className="badge">{t("waiting for an answer")}</span>}
                        </span>
                        {entry.body && <span className="activity-body">{at.hidden ? hiddenWords() : share.redact(entry.body)}</span>}
                      </span>
                    </button>
                    {!viewOnly && (
                      <Tip text={entry.unread ? t("Mark as read") : t("Mark as unread")}>
                        <button type="button" className="icon-btn sm activity-mark" aria-label={entry.unread ? t("Mark as read") : t("Mark as unread")} onClick={() => mark([entry], !!entry.unread)}>
                          <Icon name={entry.unread ? "check" : "circle-dot"} size={14} />
                        </button>
                      </Tip>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      {!viewOnly && (
        <div className="modal-actions activity-foot">
          <button type="button" className="btn" onClick={() => actions.openPanel("alerts")}>
            <Icon name="settings" size={14} /> {t("Alerts on this device")}
          </button>
        </div>
      )}
    </Dialog>
  );
}
