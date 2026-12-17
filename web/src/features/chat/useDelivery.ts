// useDelivery follows a composer's sends that lost their answer: each attempt is written down on the device before its
// request leaves, its outcome is read from the server's receipt or the original session's transcript (delivery.ts),
// and it is shown until dismissed or confirmed. This tab's own in-flight sends are hidden until their answer comes;
// nothing is submitted except from send and retry, both run only at a press.

import { useCallback, useEffect, useRef } from "react";
import { serverBoot } from "@/features/roster/api";
import { t } from "@/lib/i18n";
import { readPref, usePref, writePref } from "@/lib/prefs";
import { useTimedNotice } from "@/ui";
import { checkSend, fetchChat, postTracked, type SendAnswer, type SendReceipt, type Turn } from "./api";
import {
  EMPTY,
  TAIL,
  afterAnswer,
  afterRead,
  afterReceipt,
  begin,
  deliveryKey,
  due,
  excerpt,
  newId,
  remove,
  retryAsk,
  update,
  updateIf,
  type DeliveryState,
  type Outcome,
  type ReadReply,
  type Tracked,
} from "./delivery";

// inFlight are the sends this tab's fetches are out for: their records are hidden until the answer comes, and no
// other sender in this tab takes them over for being older than RECOVER_AFTER.
const inFlight = new Set<string>();

export type Delivery = {
  tracked: Tracked[]; // the attempts to show: everything but this tab's own in-flight sends
  delivered: string; // the timed confirmation's words, "" when none
  send: (text: string, notes?: string[]) => Promise<{ id: string; outcome: "sent" | "tracking" }>; // throws Error(msg) on a direct refusal
  retry: (id: string) => Promise<void>;
  dismiss: (id: string) => void;
};

export function useDelivery({ machineId, paneId, dir, liveAtSend, onDelivered }: {
  machineId: string;
  paneId: string;
  dir: string;
  liveAtSend: () => { session: string; turns: Turn[] } | null;
  onDelivered: (record: Tracked) => void; // a delivery confirmed after the send's own answer was lost
}): Delivery {
  const key = deliveryKey(machineId, dir, paneId);
  const [state] = usePref<DeliveryState>(key, EMPTY);
  const [delivered, showDelivered] = useTimedNotice(4000);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const checking = useRef(new Set<string>());
  const fetching = useRef(new Set<string>());
  const onDeliveredRef = useRef(onDelivered);
  onDeliveredRef.current = onDelivered;
  const liveAtSendRef = useRef(liveAtSend);
  liveAtSendRef.current = liveAtSend;
  const pumpRef = useRef<() => void>(() => {});

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [key],
  );

  // mutate is a synchronous read-modify-write of the pref, so another tab's write is never overwritten by a stale copy.
  const mutate = useCallback(
    (fn: (s: DeliveryState) => DeliveryState): DeliveryState => {
      const prev = readPref<DeliveryState>(key, EMPTY);
      const next = fn(prev);
      if (next !== prev) writePref(key, next);
      return next;
    },
    [key],
  );

  const finishDelivered = useCallback(
    (record: Tracked) => {
      mutate((s) => remove(s, record.id));
      onDeliveredRef.current(record);
      showDelivered(t("The agent got «{text}».", { text: excerpt(record.text) }));
    },
    [mutate, showDelivered],
  );

  // apply stores what a check or a transcript read decided: a delivery is finished, a tracking record replaced as it
  // stands if still in the same phase, anything else left alone.
  const apply = useCallback(
    (cur: Tracked, out: Outcome) => {
      if (out.kind === "delivered") {
        finishDelivered(cur);
        return;
      }
      mutate((s) => update(s, cur.id, (r) => (r.phase === cur.phase ? out.record : r)));
    },
    [finishDelivered, mutate],
  );

  const check = useCallback(
    async (record: Tracked) => {
      const id = record.id;
      if (checking.current.has(id)) return;
      checking.current.add(id);
      let receipt: SendReceipt | null = null;
      try {
        receipt = await checkSend(id);
      } catch {
        receipt = null; // a check that failed is no evidence: it is tried again on the backoff
      } finally {
        checking.current.delete(id);
      }
      if (!mounted.current) return;
      const now = Date.now();
      const cur = readPref<DeliveryState>(key, EMPTY).tracked.find((r) => r.id === id);
      if (cur && cur.phase === "asking" && cur.next !== undefined) {
        if (receipt === null) mutate((s) => updateIf(s, id, "asking", (r) => retryAsk(r, now)));
        else apply(cur, afterReceipt(cur, receipt, now));
      }
      pumpRef.current();
    },
    [apply, key, mutate],
  );

  const readOne = useCallback(
    async (record: Tracked) => {
      const id = record.id;
      if (fetching.current.has(id)) return;
      if (record.session === undefined || record.before === undefined) return;
      const session = record.session;
      const before = record.before;
      fetching.current.add(id);
      let reply: ReadReply = null;
      try {
        const res = await fetchChat(machineId, "", session, record.etag ?? null, record.dir, TAIL, undefined, false);
        if (res) reply = { session_id: res.body.session_id, turns: res.body.turns, etag: res.etag };
      } catch {
        reply = null;
      } finally {
        fetching.current.delete(id);
      }
      if (!mounted.current) return;
      const now = Date.now();
      const cur = readPref<DeliveryState>(key, EMPTY).tracked.find((r) => r.id === id);
      if (cur && cur.phase === "reading" && cur.next !== undefined && cur.session === session && cur.before === before) {
        apply(cur, afterRead(cur, reply, now));
      }
      pumpRef.current();
    },
    [apply, key, machineId],
  );

  const pump = useCallback(() => {
    if (!mounted.current) return;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    const now = Date.now();
    const current = readPref<DeliveryState>(key, EMPTY);
    const plan = due(current, now, inFlight);
    if (plan.state !== current) writePref(key, plan.state);
    for (const r of plan.asks) if (!checking.current.has(r.id)) void check(r);
    for (const r of plan.reads) if (!fetching.current.has(r.id)) void readOne(r);
    if (plan.wake !== null) {
      timer.current = setTimeout(
        () => {
          timer.current = undefined;
          pumpRef.current();
        },
        Math.max(0, plan.wake - Date.now()),
      );
    }
  }, [check, key, readOne]);
  pumpRef.current = pump;

  useEffect(() => {
    pump();
  }, [pump, state]);

  const send = useCallback(
    async (text: string, notes?: string[]): Promise<{ id: string; outcome: "sent" | "tracking" }> => {
      const id = newId();
      inFlight.add(id);
      const slot: { record?: Tracked } = {};
      let answer: SendAnswer;
      try {
        const now = Date.now();
        mutate((s) => {
          const began = begin(s, { id, text, dir, notes, boot: serverBoot(), live: liveAtSendRef.current() }, now);
          slot.record = began.record;
          return began.state;
        });
        answer = await postTracked(machineId, paneId, slot.record!.text, id);
      } finally {
        inFlight.delete(id);
      }
      if (!mounted.current) return { id, outcome: "tracking" };
      const now = Date.now();
      const cur = readPref<DeliveryState>(key, EMPTY).tracked.find((r) => r.id === id);
      if (!cur) {
        // the record is gone meanwhile (dismissed or trimmed somewhere else): a delivery still counts as sent
        if (answer !== "lost" && !("direct" in answer) && answer.state === "delivered") return { id, outcome: "sent" };
        return { id, outcome: "tracking" };
      }
      const out = afterAnswer(cur, answer, now);
      if (out.kind === "delivered") {
        mutate((s) => remove(s, id));
        pumpRef.current();
        return { id, outcome: "sent" };
      }
      if (out.kind === "refused") {
        mutate((s) => remove(s, id));
        pumpRef.current();
        throw new Error(out.error);
      }
      if (out.kind === "next") mutate((s) => updateIf(s, id, "sending", () => out.record));
      pumpRef.current();
      return { id, outcome: "tracking" };
    },
    [dir, key, machineId, mutate, paneId],
  );

  const retry = useCallback(
    async (id: string) => {
      const rec = readPref<DeliveryState>(key, EMPTY).tracked.find((r) => r.id === id);
      if (!rec || rec.shown !== "refused") return;
      mutate((s) => remove(s, id));
      await send(rec.text, rec.notes);
    },
    [key, mutate, send],
  );

  const dismiss = useCallback((id: string) => mutate((s) => remove(s, id)), [mutate]);

  return {
    tracked: state.tracked.filter((r) => !inFlight.has(r.id)),
    delivered,
    send,
    retry,
    dismiss,
  };
}
