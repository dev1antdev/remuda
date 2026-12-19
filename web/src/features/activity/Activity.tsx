// The activity panel behind the bell: what happened across the agents while nobody was looking — every alert the
// pushes carry — as an inbox shared across devices. It groups by day or by agent, newest first; a row opens its pane
// and marks that entry read, its own button marks it read or unread, and the head offers "Mark all as read" beside
// the ⋯ menu's "Clear read…". What a device sent through remuda is a quiet row among them: no news, drawn quiet.

import { useMemo } from "react";
import { useAllPanes } from "@/app/current";
import { actions } from "@/app/store";
import { useRoster } from "@/features/roster/useRoster";
import { useSharing } from "@/features/roster/useSharing";
import { paneWords } from "@/features/roster/tabs";
import { folderOf } from "@/features/roster/workspaces";
import { usePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { Dialog, Empty, Icon, Notice } from "@/ui";
import { clearFeed, FEED_MAX, fetchFeed, markFeed, refsOf, type Entry } from "./api";
import AgentGroupHead from "./AgentGroupHead";
import FilterBar from "./FilterBar";
import { DEFAULT_FILTER, counts, filterEntries, isFiltering, unreadCount, type Filter } from "./filter";
import { groupByAgent, groupByDay, type AgentGroup, type Grouping } from "./group";
import { toMarkRead, waitingBadges } from "./inbox";
import InboxMenu from "./InboxMenu";
import Row, { type Place } from "./Row";
import { t, tn } from "@/lib/i18n";

export default function Activity({ onClose }: { onClose: () => void }) {
  const { machines, feedRev, viewOnly } = useRoster();
  const panes = useAllPanes();
  const share = useSharing();
  const { data: entries, error, mutate, reload } = useQuery<Entry[]>(() => fetchFeed(FEED_MAX), [feedRev], { every: 10_000, keep: true });
  const [filter, setFilter] = usePref<Filter>("activity.filter", DEFAULT_FILTER);
  const [storedGrouping, setStoredGrouping] = usePref<string>("activity.group", "time");
  const grouping: Grouping = storedGrouping === "agent" ? "agent" : "time";
  const shown = useMemo(() => (entries ? filterEntries(entries, filter) : []), [entries, filter]);
  const agentGroups = useMemo(() => (grouping === "agent" ? groupByAgent(shown) : []), [shown, grouping]);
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
  const where = (entry: Entry): Place => {
    const found = panes.find((candidate) => candidate.machine.id === entry.machine && candidate.pane.id === entry.pane);
    const machine = machines.find((candidate) => candidate.id === entry.machine);
    // a row of a hidden folder, or of a pane gone from a hidden machine, keeps its kind and neutral names, not its words
    const hidden = found ? share.sessionHidden(found.machine.id, found.session) : share.machineHidden(entry.machine) || (share.on && share.pref.all);
    const label = machine ? share.machineLabel(machine) : share.redact(entry.machine);
    return { agent: found?.pane.agent ?? "", gone: !!entry.pane && !found, machine: entry.machine !== "local" ? label : "", hidden };
  };
  const headOf = (group: AgentGroup) => {
    const place = where(group.entries[0]!);
    const found = group.pane ? panes.find((candidate) => candidate.machine.id === group.machine && candidate.pane.id === group.pane) : undefined;
    const base = !group.pane
      ? t("Not tied to an agent")
      : found
        ? `${place.hidden ? share.folderName(found.machine.id, folderOf(found.session), found.session.name) : found.session.name} · ${paneWords(found.session.tabs, found.tab, found.pane, place.hidden)}`
        : t("Closed pane");
    const machine = machines.find((candidate) => candidate.id === group.machine);
    const machineWord = group.machine && group.machine !== "local" ? (machine ? share.machineLabel(machine) : share.redact(group.machine)) : "";
    return { label: machineWord ? `${base} · ${machineWord}` : base, agent: place.agent, openable: !!found };
  };
  return (
    <Dialog
      title={t("Activity")}
      icon="bell"
      size="md"
      className="activity-dialog"
      onClose={onClose}
      controls={
        !viewOnly && entries && entries.length > 0 ? (
          <>
            <button type="button" className="btn sm" disabled={toMarkRead(shown).length === 0} onClick={() => mark(toMarkRead(shown), true)}>
              <Icon name="check" size={12} /> {t("Mark all as read")}
            </button>
            <InboxMenu shown={shown} onClear={clear} />
          </>
        ) : undefined
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {entries && entries.length === 0 && <Empty icon="inbox" title={t("Nothing here yet")} hint={t("Nothing yet: a finish, a question, a watchdog note or a task's move lands here as it happens.")} />}
      {entries && entries.length > 0 && (
        <FilterBar
          filter={filter}
          counts={counts(entries, filter)}
          machines={machines}
          unread={unreadCount(entries, filter.machine)}
          grouping={grouping}
          onGrouping={setStoredGrouping}
          onChange={setFilter}
        />
      )}
      {entries && entries.length > 0 && shown.length === 0 && isFiltering(filter) && (
        <Empty
          small
          icon="filter"
          title={t("Nothing here with these filters.")}
          action={
            <button type="button" className="btn sm" onClick={() => setFilter(DEFAULT_FILTER)}>
              {t("Show everything")}
            </button>
          }
        />
      )}
      {entries &&
        entries.length > 0 &&
        grouping === "time" &&
        groupByDay(shown).map((day) => (
          <section key={day.label} className="activity-day">
            <h3 className="activity-day-head">{day.label}</h3>
            <ul className="activity-list">
              {day.entries.map((entry) => (
                <Row key={entry.id} entry={entry} place={where(entry)} waiting={badges.has(entry.id)} viewOnly={viewOnly} onOpen={open} onMark={mark} />
              ))}
            </ul>
          </section>
        ))}
      {entries &&
        entries.length > 0 &&
        grouping === "agent" &&
        agentGroups.map((group) => {
          const head = headOf(group);
          const unread = group.entries.filter((entry) => entry.unread).length;
          return (
            <section key={group.key} className="activity-group">
              <AgentGroupHead
                label={head.label}
                agent={head.agent}
                openable={head.openable}
                unread={unread}
                viewOnly={viewOnly}
                onOpen={() => {
                  if (!group.pane) return;
                  actions.openPane(group.machine, group.pane);
                  onClose();
                }}
                onMarkRead={() => mark(toMarkRead(group.entries), true)}
              />
              <ul className="activity-list">
                {group.entries.map((entry) => (
                  <Row key={entry.id} entry={entry} place={where(entry)} waiting={badges.has(entry.id)} viewOnly={viewOnly} onOpen={open} onMark={mark} />
                ))}
              </ul>
            </section>
          );
        })}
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
