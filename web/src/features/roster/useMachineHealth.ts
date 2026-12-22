// A machine's vitals as a screen reads them: the last reading (or a manual one that stands until the collector's next),
// what wants a look in the person's words, a read-again that survives its own failure, and what each update button does.
// The ⓘ popover of a machine's head and the Fleet place's card both stand on it.

import { useEffect, useState } from "react";
import { actions } from "@/app/store";
import { errMsg } from "@/lib/text";
import { refreshHealth, type Health, type Latest, type Machine } from "./api";
import { concerns, type Concern } from "./concerns";
import { useRoster } from "./useRoster";
import { useSharing } from "./useSharing";

export type MachineHealth = {
  health: Health | undefined;
  latest: Latest | undefined;
  list: Concern[]; // what wants a look, the words through the screen-sharing mode
  worst: "bad" | "warn" | "";
  busy: boolean; // a manual read is under way
  refresh: () => Promise<void>;
  updateWhat: string | null; // the update the Updates dialog stands open on ("" its whole list), null while none
  closeUpdates: () => void;
  run: (what: string) => void; // an update button: a dialog or a shell, as the update says
};

// useMachineHealth reads one machine's vitals; viewOnly: a viewer link's page, which reads and never runs anything
export function useMachineHealth(machine: Machine, latest: Latest | undefined, serverVersion: string | undefined, viewOnly: boolean): MachineHealth {
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ health: Health | null; latest: Latest } | null>(null);
  const [updateWhat, setUpdateWhat] = useState<string | null>(null);
  const share = useSharing();
  const { retirements } = useRoster();
  useEffect(() => setFresh(null), [machine.health?.at]);
  const health = fresh?.health ?? machine.health;
  const known = fresh?.latest ?? latest;
  // while sharing, a stopped chat goes by its pane rather than its title, and the rest by the neutral names
  const stopped = share.on ? machine.stopped?.map((chat) => ({ ...chat, title: "" })) : machine.stopped;
  const list = concerns(health, known, serverVersion, machine.id !== "local", stopped, viewOnly, { machine: share.machineLabel(machine), retiring: machine.retiring, retirements }).map((c) => ({ ...c, text: share.redact(c.text) }));
  const refresh = async () => {
    setBusy(true);
    try {
      setFresh(await refreshHealth(machine.id));
    } catch (e) {
      setFresh({ health: { ...(health ?? { at: "", disk_free_gb: 0, disk_used_pct: 0, load1: 0 }), error: errMsg(e) }, latest: known ?? { at: "" } });
    } finally {
      setBusy(false);
    }
  };
  const run = (what: string) => {
    if (what === "recover") return actions.openDialog({ kind: "resume-after-restart", machineId: machine.id }); // the chats a reboot stopped, each with a tick
    if (what === "signin") return actions.openFloat(machine.id); // a shell there for `claude auth login`: remuda never signs in for the person
    if (what === "pick") return actions.openDialog({ kind: "update-everywhere", machineId: machine.id }); // the agents' bumps, picked by tick
    setUpdateWhat(what);
  };
  return { health: health ?? undefined, latest: known, list, worst: list.some((c) => c.bad) ? "bad" : list.length ? "warn" : "", busy, refresh, updateWhat, closeUpdates: () => setUpdateWhat(null), run };
}
