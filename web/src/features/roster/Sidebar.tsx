// The sidebar is the herd: this file reads what it draws — the roster, the pins, the grouping the person chose, the
// questions the asking agents hold — and hands it to Herd.tsx, which draws it.

import { useEffect, useMemo } from "react";
import { useCurrent } from "@/app/current";
import { app } from "@/app/store";
import { useScenes } from "@/features/scenes/api";
import { useMedia } from "@/lib/media";
import { usePref } from "@/lib/prefs";
import { creatingNow } from "./creating";
import HerdView from "./HerdView";
import { GROUPING_KEY, herdGroups, herdRows, type Grouping } from "./herd";
import { DEFAULT_RADAR, type RadarPrefs } from "./radar";
import { moving, useClock, useSpinner } from "./useClocks";
import { useQuestions } from "./useQuestions";
import { useRoster } from "./useRoster";
import { useSharing } from "./useSharing";
import { agentKey, fleetTally, livePins, PINS_KEY, togglePin } from "./sidebarAgents";
import { entries, type Folder } from "./workspaces";

export type Current = { machineId: string; sessionId: string; paneId: string } | null;

export default function Sidebar() {
  const { machines, viewOnly, server, jiraSite } = useRoster();
  const scenes = useScenes(!viewOnly);
  const located = useCurrent();
  const [prefs] = usePref<RadarPrefs>("radar", DEFAULT_RADAR);
  const [grouping, setGrouping] = usePref<Grouping>(GROUPING_KEY, "attention");
  const [pins, setPins] = usePref<string[]>(PINS_KEY, []);
  const share = useSharing();
  const subagentsWork = machines.some((m) => m.sessions.some((s) => s.tabs.some((tab) => tab.panes.some((p) => (p.subagents?.working ?? 0) > 0))));
  const step = useSpinner(moving(machines) || subagentsWork || creatingNow(machines));
  const now = useClock(machines);

  // a pin of an agent gone is let go, so a later pane given the same id does not inherit it
  const kept = livePins(machines, pins);
  useEffect(() => {
    if (kept.length !== pins.length) setPins(kept);
  }, [kept.length, pins.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => herdRows(machines, kept), [machines, kept.join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => herdGroups(rows, grouping === "project" ? "project" : "attention", machines), [rows, grouping, machines]);
  const folders = useMemo(() => {
    const out = new Map<string, Folder>();
    for (const m of machines) for (const entry of entries(m)) out.set(`${m.id}|${entry.folder.path || entry.folder.items[0]?.session.id}`, entry.folder);
    return out;
  }, [machines]);

  // the asks are read off the screens only while the sidebar is on screen: beside the pane at a desk, the drawer open on a phone
  const narrow = useMedia("(max-width: 920px)");
  const drawer = app.use((s) => s.drawer);
  const full = app.use((s) => s.full);
  const onScreen = !full && (!narrow || drawer);
  const askers = onScreen ? rows.filter((r) => r.pane.radar?.state === "blocked" && !share.sessionHidden(r.machine.id, r.session)).map((r) => ({ key: r.key, machine: r.machine.id, pane: r.pane.id })) : [];
  const questions = useQuestions(askers);
  const selected = located ? agentKey(located.machine.id, located.pane.id) : null;
  const creating = machines.flatMap((machine) => (machine.creating ?? []).map((creation) => ({ machine, creation })));

  return (
    <HerdView
      machines={machines}
      viewOnly={viewOnly}
      hasServer={!!server}
      scenes={scenes}
      groups={groups}
      grouping={grouping === "project" ? "project" : "attention"}
      onGrouping={setGrouping}
      tally={fleetTally(machines)}
      creating={creating}
      questions={questions}
      folders={folders}
      shared={{ prefs, share, step, now, selected, several: machines.length > 1, byProject: false, editable: !viewOnly, jiraSite, onPin: viewOnly ? undefined : (key) => setPins((list) => togglePin(list, key)) }}
    />
  );
}
