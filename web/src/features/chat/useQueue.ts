// The notes queued for the pane's agent, one queue for every device (internal/notequeue): read with useQuery, reloaded
// at once on the stream's queue event, changed one request at a time, nothing retried. A device's old local queue is
// moved in once, note by note, shrinking the legacy key as each id is acknowledged. The pure rules are in queue.ts.

import { useEffect, useRef, useState } from "react";
import { readPref, usePref, writePref } from "@/lib/prefs";
import { slowerPoll, useLive, useLiveConnected, watchPane } from "@/lib/live";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { t } from "@/lib/i18n";
import { stepped } from "@/features/roster/machineOrder";
import { addNotes, dropNote, editNote, fetchQueue, orderNotes, sendNotes, type NoteQueue, type QueueAnswer, type QueuedNote } from "./api";
import { fitsNote, legacyNotes, queuedId, queueKey, unresolved, withoutNotes, type PendingAdd } from "./queue";

export type QueueState = {
  notes: QueuedNote[];
  busy: boolean;
  transferring: boolean; // a Put back in the box is dropping its note: the box's Send and Add wait for it
  notice: string | null;
  clearNotice: () => void;
  kept: { id: string; text: string }[]; // legacy notes too long to share, still on this device
  keepToBox: () => void;
  add: (text: string) => Promise<boolean>;
  edit: (id: string, base: string, text: string) => Promise<"saved" | "edited" | "refused">;
  move: (id: string, by: -1 | 1) => Promise<void>;
  drop: (note: QueuedNote) => Promise<boolean>;
  toBox: (note: QueuedNote) => Promise<void>;
  send: (ids: string[]) => Promise<string | null>;
};

const NO_LEGACY: unknown[] = [];

export function useQueue({ machineId, dir, paneId, active, onToBox }: {
  machineId: string;
  dir: string;
  paneId: string;
  active: boolean;
  onToBox: (text: string, notice?: string) => () => boolean;
}): QueueState {
  const connected = useLiveConnected();
  const query = useQuery<NoteQueue>(() => fetchQueue(machineId, dir, paneId), [machineId, dir, paneId], {
    every: slowerPoll(10_000, connected),
    enabled: active,
    keep: true,
  });
  const { reload, mutate } = query;
  useEffect(() => {
    if (!active) return;
    return watchPane(machineId, paneId);
  }, [active, machineId, paneId]);
  useLive("queue", (event) => {
    if (active && event.machine === machineId && event.pane === paneId) reload();
  });

  const [busy, setBusy] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);
  const pending = useRef<PendingAdd[]>([]);

  const begin = (): boolean => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    return true;
  };
  const end = () => {
    inFlight.current = false;
    setBusy(false);
  };

  // the one-time move of the legacy local queue: one note per request, in order, each acknowledged id removed from
  // the current stored list by a shrinking write; a note over the server's limit is left where it is for the person
  const key = queueKey(machineId, dir, paneId);
  const [legacyValue] = usePref<unknown[]>(key, NO_LEGACY);
  const kept = legacyNotes(legacyValue).filter((note) => !fitsNote(note.text));
  const moveKey = `${machineId}|${dir}|${paneId}`;
  const movedFor = useRef("");
  useEffect(() => {
    if (movedFor.current === moveKey) return;
    movedFor.current = moveKey;
    let stopped = false;
    void (async () => {
      const start = legacyNotes(readPref(key, NO_LEGACY));
      for (const note of start) {
        if (stopped || !fitsNote(note.text)) continue;
        let answer: QueueAnswer;
        try {
          answer = await addNotes(machineId, dir, paneId, [{ id: note.id, text: note.text }], true);
        } catch {
          return; // the rest stays local; a later mount tries again
        }
        if (stopped) return;
        mutate(() => answer.queue);
        if (answer.error) {
          setNotice(answer.error);
          return;
        }
        // one synchronous expression: the write only removes ids, it never grows the stored value
        writePref(key, withoutNotes(readPref(key, NO_LEGACY), [note.id]));
      }
    })();
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveKey]);

  const keepToBox = () => {
    const list = kept;
    if (!list.length) return;
    onToBox(list.map((note) => note.text).join("\n\n"));
    writePref(key, withoutNotes(readPref(key, NO_LEGACY), list.map((note) => note.id)));
  };

  const notes = query.data?.notes ?? [];

  const add = async (text: string): Promise<boolean> => {
    if (!begin()) return false;
    const entry = { id: queuedId(pending.current, text), text: text.trim() };
    try {
      const answer = await addNotes(machineId, dir, paneId, [{ id: entry.id, text }]);
      pending.current = unresolved(pending.current, entry, "settled");
      mutate(() => answer.queue);
      if (answer.error) {
        setNotice(answer.error);
        return false;
      }
      return true;
    } catch (e) {
      pending.current = unresolved(pending.current, entry, "lost");
      setNotice(errMsg(e));
      reload();
      return false;
    } finally {
      end();
    }
  };

  const edit = async (id: string, base: string, text: string): Promise<"saved" | "edited" | "refused"> => {
    if (!begin()) return "refused";
    try {
      const answer = await editNote(machineId, dir, paneId, id, base, text);
      mutate(() => answer.queue);
      if (!answer.error) return "saved";
      const now = answer.queue.notes.find((n) => n.id === id);
      if (now && !now.state && now.text !== base.trim()) {
        setNotice(t("Save again to keep your version, or Cancel to keep theirs"));
        return "edited";
      }
      setNotice(answer.error);
      return "refused";
    } catch (e) {
      setNotice(errMsg(e));
      reload();
      return "refused";
    } finally {
      end();
    }
  };

  const move = async (id: string, by: -1 | 1): Promise<void> => {
    const version = query.data?.version;
    const ids = notes.map((n) => n.id);
    if (!version || !ids.includes(id)) return;
    const next = stepped(ids, id, by);
    if (next.every((each, i) => each === ids[i])) return;
    if (!begin()) return;
    try {
      const answer = await orderNotes(machineId, dir, paneId, version, next);
      mutate(() => answer.queue);
      if (answer.error) setNotice(answer.error);
    } catch (e) {
      setNotice(errMsg(e));
      reload();
    } finally {
      end();
    }
  };

  const drop = async (note: QueuedNote): Promise<boolean> => {
    if (!begin()) return false;
    try {
      const answer = await dropNote(machineId, dir, paneId, note.id, note.text);
      mutate(() => answer.queue);
      if (answer.error) {
        setNotice(answer.error);
        return false;
      }
      return true;
    } catch (e) {
      setNotice(errMsg(e));
      reload();
      return false;
    } finally {
      end();
    }
  };

  const toBox = async (note: QueuedNote): Promise<void> => {
    if (!begin()) return;
    const undo = onToBox(note.text);
    setTransferring(true);
    try {
      const answer = await dropNote(machineId, dir, paneId, note.id, note.text);
      mutate(() => answer.queue);
      if (!answer.error) return;
      if (!undo()) setNotice(t("The note is still queued; the copy in the box is yours to keep or delete"));
      else setNotice(answer.error);
    } catch {
      // the answer was lost: one read of the queue settles whether the drop went through
      try {
        const fresh = await fetchQueue(machineId, dir, paneId);
        mutate(() => fresh);
        if (fresh.notes.some((n) => n.id === note.id)) {
          if (!undo()) setNotice(t("The note is still queued; the copy in the box is yours to keep or delete"));
        }
      } catch {
        setNotice(t("The queue could not be reached: the note may still be queued as well"));
      }
    } finally {
      setTransferring(false);
      end();
    }
  };

  const send = async (ids: string[]): Promise<string | null> => {
    const version = query.data?.version;
    if (!version || !ids.length) return null;
    if (!begin()) return null;
    try {
      const answer = await sendNotes(machineId, dir, paneId, version, ids);
      mutate(() => answer.queue);
      if (answer.error) {
        setNotice(answer.error);
        return null;
      }
      return answer.sent ?? "";
    } catch (e) {
      setNotice(errMsg(e));
      reload();
      return null;
    } finally {
      end();
    }
  };

  return {
    notes,
    busy,
    transferring,
    notice,
    clearNotice: () => setNotice(null),
    kept,
    keepToBox,
    add,
    edit,
    move,
    drop,
    toBox,
    send,
  };
}
