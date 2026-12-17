// What became of a chat message whose answer was lost: the record of each tracked send, the state the device keeps
// per pane, and the pure decisions that move a record on — asking the server's receipt, reading the original
// session's transcript, or settling on delivered, refused, pasted (a paste left unsubmitted) or unconfirmed.
// Nothing here sends anything; useDelivery does, and only at a press. No React, no DOM.

import { t } from "@/lib/i18n";
import type { SendAnswer, SendReceipt, Turn } from "./api";

export type Phase = "sending" | "asking" | "reading";
export type Shown = "checking" | "refused" | "pasted" | "unconfirmed";

// Tracked is one send whose answer was lost, kept per pane on the device until it is confirmed or dismissed.
export type Tracked = {
  id: string;
  text: string; // trimmed, as sent
  at: number; // when this record was written, before the request left
  boot?: string; // the server process seen before writing: only a check naming the same one can prove non-delivery
  notes?: string[]; // the queue's note ids a queue send carried
  session?: string; // the pane's own session at the send, when the chat was bound to it
  before?: number; // how many times the text already stood in that session's last turns then
  dir: string; // the folder the session is looked up in
  phase: Phase;
  shown: Shown;
  error?: string; // the words of a refusal, or of an ending unsure whether it was typed
  readFrom?: number; // when reading the transcript began
  next?: number; // when this record next wants work, ms; absent when nothing more is due
  step?: number; // checks made so far, for the backoff
  etag?: string; // the transcript's ETag from the last read
};

export type Recent = { text: string; at: number }; // normalised texts this device sent, newest last
export type DeliveryState = { tracked: Tracked[]; recent: Recent[] };

export const EMPTY: DeliveryState = { tracked: [], recent: [] };

export const TAIL = 200; // turns read for transcript evidence, both at the send and at a read
export const ASK_EVERY = [2000, 4000, 8000, 15000];
export const RECOVER_AFTER = 30_000; // a sending record no live tab holds becomes asking after this
export const READ_EVERY = 5000;
export const READ_SLOW = 30_000;
export const CHECKING_FOR = 120_000; // reading without confirmation turns to "unconfirmed" after this
export const GIVE_UP = 1_800_000; // nothing is followed past 30 minutes after the send
export const MARGIN = 5000;
export const MAX_TRACKED = 5;
export const MAX_RECENT = 20;
export const DROP_AFTER = 86_400_000; // records kept 24 hours
const RECENT_FOR = 1_800_000; // a text sent this device's last 30 minutes cannot be told apart by the transcript
const EXCERPT_MAX = 60;

// newId is a send's random id: 16 bytes as 32 lowercase hex digits. getRandomValues works on a plain-http page too.
export function newId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// deliveryKey is the pref a pane's tracked sends live in; the folder is in it, as the queue's key has it.
export const deliveryKey = (machineId: string, dir: string, paneId: string) => `delivery:${machineId}|${dir}|${paneId}`;

// normalize makes a text fit to compare with a transcript's: trimmed, every whitespace run one space.
export const normalize = (text: string) => text.trim().replace(/\s+/g, " ");

// excerpt is a message's one line cut short for the notices.
export function excerpt(text: string): string {
  const one = normalize(text);
  const chars = Array.from(one);
  return chars.length <= EXCERPT_MAX ? one : chars.slice(0, EXCERPT_MAX).join("").trimEnd() + "…";
}

export function lastTurns(turns: Turn[], n: number): Turn[] {
  return turns.length <= n ? turns : turns.slice(-n);
}

// timesSaid counts how many times text stands in the turns as the person's words: a user turn whose text parts, the
// picture placeholders left out, say exactly it, and a message sent mid-turn (queued) by the person, never another
// agent's. Both sides are compared normalised.
export function timesSaid(turns: Turn[], text: string): number {
  const want = normalize(text);
  if (!want) return 0;
  let count = 0;
  for (const turn of turns) {
    if (turn.role === "user") {
      const said = turn.parts
        .filter((p) => p.type === "text" && (p.text ?? "") !== "[image]")
        .map((p) => p.text ?? "");
      if (said.length > 0 && normalize(said.join("\n\n")) === want) count += 1;
    }
    for (const part of turn.parts) {
      if (part.type === "queued" && !part.from && normalize(part.text ?? "") === want) count += 1;
    }
  }
  return count;
}

// add puts a new record in the state (dropping the oldest past MAX_TRACKED) and notes its text as recently sent.
export function add(state: DeliveryState, record: Tracked, now: number): DeliveryState {
  const key = normalize(record.text);
  const tracked = [...state.tracked.filter((r) => r.id !== record.id), record].slice(-MAX_TRACKED);
  const recent = [...state.recent.filter((r) => r.text !== key && now - r.at <= RECENT_FOR), { text: key, at: now }].slice(-MAX_RECENT);
  return { tracked, recent };
}

// update changes the record with id through fn; the same state object when that record is gone or fn left it alone.
export function update(state: DeliveryState, id: string, fn: (r: Tracked) => Tracked): DeliveryState {
  let changed = false;
  const tracked = state.tracked.map((r) => {
    if (r.id !== id) return r;
    const next = fn(r);
    if (next !== r) changed = true;
    return next;
  });
  return changed ? { ...state, tracked } : state;
}

// updateIf is update for a record still in phase: anything else is left as it is.
export function updateIf(state: DeliveryState, id: string, phase: Phase, fn: (r: Tracked) => Tracked): DeliveryState {
  return update(state, id, (r) => (r.phase === phase ? fn(r) : r));
}

export function remove(state: DeliveryState, id: string): DeliveryState {
  if (!state.tracked.some((r) => r.id === id)) return state;
  return { ...state, tracked: state.tracked.filter((r) => r.id !== id) };
}

// trim drops records past DROP_AFTER and recent texts past RECENT_FOR, and caps both lists; the same state when
// nothing went.
export function trim(state: DeliveryState, now: number): DeliveryState {
  const tracked = state.tracked.filter((r) => now - r.at <= DROP_AFTER).slice(-MAX_TRACKED);
  const recent = state.recent.filter((r) => now - r.at <= RECENT_FOR).slice(-MAX_RECENT);
  if (tracked.length === state.tracked.length && recent.length === state.recent.length) return state;
  return { tracked, recent };
}

export type BeginInput = {
  id: string;
  text: string;
  dir: string;
  notes?: string[];
  boot?: string | null;
  live: { session: string; turns: Turn[] } | null; // the pane's own live conversation, when the chat was bound to it
};

// begin writes the attempt down before its request leaves: a sending record, and — only when the conversation is
// bound and this device sent no identical text in the last RECENT_FOR — the session and its count of the text then.
export function begin(state: DeliveryState, input: BeginInput, now: number): { state: DeliveryState; record: Tracked } {
  const text = input.text.trim();
  const key = normalize(text);
  const ambiguous = state.recent.some((r) => r.text === key && now - r.at <= RECENT_FOR);
  const live = input.live && !ambiguous ? input.live : null;
  const record: Tracked = {
    id: input.id,
    text,
    at: now,
    dir: input.dir,
    phase: "sending",
    shown: "checking",
    ...(input.boot ? { boot: input.boot } : {}),
    ...(input.notes && input.notes.length > 0 ? { notes: input.notes } : {}),
    ...(live ? { session: live.session, before: timesSaid(lastTurns(live.turns, TAIL), text) } : {}),
  };
  return { state: add(state, record, now), record };
}

// retryAsk schedules the next check of a record: the wait grows 2, 4, 8 s and stays at 15 s.
export function retryAsk(record: Tracked, now: number): Tracked {
  const step = (record.step ?? 0) + 1;
  return { ...record, step, next: now + ASK_EVERY[Math.min(step, ASK_EVERY.length - 1)]! };
}

function enterAsking(record: Tracked, now: number): Tracked {
  return { ...record, phase: "asking", step: 0, next: now + ASK_EVERY[0]! };
}

// enterReading moves a record to reading its session's transcript, starting at once when there is a bound session to
// read; with none it settles on unconfirmed at once and reads nothing.
function enterReading(record: Tracked, now: number, error?: string): Tracked {
  const base: Tracked = {
    ...record,
    phase: "reading",
    readFrom: now,
    next: undefined,
    ...(error ? { error } : {}),
  };
  if (record.session === undefined || record.before === undefined) return { ...base, shown: "unconfirmed" };
  return { ...base, shown: "checking", next: now };
}

// Answered is what the answer to a tracked POST leaves to do.
export type Answered =
  | { kind: "delivered" } // record gone; the send counts as sent
  | { kind: "refused"; error: string } // record gone; show the words as the composer's error
  | { kind: "ignore" } // the record moved on meanwhile (taken over): leave it, keep following
  | { kind: "next"; record: Tracked }; // the record goes on, asking or reading

// afterAnswer reads the answer to a tracked send's own POST: only a record still sending changes; one taken over
// meanwhile ignores a refusal or an unsure ending, and a delivery settles it whoever holds it.
export function afterAnswer(record: Tracked, answer: SendAnswer, now: number): Answered {
  const sending = record.phase === "sending";
  if (answer === "lost") return sending ? { kind: "next", record: enterAsking(record, now) } : { kind: "ignore" };
  if ("direct" in answer) return sending ? { kind: "refused", error: answer.direct } : { kind: "ignore" };
  switch (answer.state) {
    case "delivered":
      return { kind: "delivered" };
    case "refused":
    case "pasted":
      return sending ? { kind: "refused", error: answer.error ?? "" } : { kind: "ignore" };
    case "unconfirmed":
      return sending ? { kind: "next", record: enterReading(record, now, answer.error) } : { kind: "ignore" };
  }
}

export type Outcome = { kind: "delivered" } | { kind: "tracking"; record: Tracked };

// afterReceipt reads the check route's answer: a refusal or a paste left unsubmitted settles the record; unconfirmed,
// or an unknown id that is not proven unsent, reads the transcript; pending asks again on the backoff. An unknown id
// is proven unsent only when this process served the send (the same boot id) and the receipt's lifetime still holds
// from the record's creation: the check then claimed the id, so no request arriving later can be typed.
export function afterReceipt(record: Tracked, receipt: SendReceipt, now: number): Outcome {
  switch (receipt.state) {
    case "delivered":
      return { kind: "delivered" };
    case "refused":
    case "pasted":
      return { kind: "tracking", record: { ...record, shown: receipt.state, error: receipt.error ?? "", next: undefined } };
    case "unconfirmed":
      return { kind: "tracking", record: enterReading(record, now, receipt.error) };
    case "unknown":
      if (record.boot !== undefined && receipt.boot === record.boot && now - record.at + MARGIN < receipt.kept * 1000) {
        return { kind: "tracking", record: { ...record, shown: "refused", error: t("Your message did not reach remuda: nothing was sent."), next: undefined } };
      }
      return { kind: "tracking", record: enterReading(record, now) };
    case "pending":
      return { kind: "tracking", record: retryAsk(record, now) };
  }
}

// ReadReply is a transcript read's answer: the session it names, its turns, and the ETag it came with; null for a
// 304, a failure or nothing read.
export type ReadReply = { session_id?: string; turns: Turn[]; etag?: string | null } | null;

// afterRead reads a transcript read of the original session: the count of the text rising in the very session at the
// send is a delivery; anything else — a 304, a failure, another session — is no evidence, and reading goes on.
export function afterRead(record: Tracked, read: ReadReply, now: number): Outcome {
  if (read && record.session !== undefined && record.before !== undefined && read.session_id === record.session) {
    if (timesSaid(lastTurns(read.turns, TAIL), record.text) > record.before) return { kind: "delivered" };
  }
  if (record.session === undefined || record.before === undefined) {
    return { kind: "tracking", record: { ...record, shown: "unconfirmed", next: undefined } };
  }
  const wait = record.shown === "unconfirmed" ? READ_SLOW : READ_EVERY;
  const etag = read && typeof read.etag === "string" ? read.etag : record.etag;
  return { kind: "tracking", record: { ...record, ...(etag !== undefined ? { etag } : {}), next: now + wait } };
}

// tick moves a record's clocks on without any answer: reading without confirmation shows unconfirmed after
// CHECKING_FOR, and past GIVE_UP nothing is due any more (an unconfirmed record then shows unconfirmed, never one
// already refused or pasted).
export function tick(record: Tracked, now: number): Tracked {
  let r = record;
  if (r.phase === "reading" && r.shown === "checking" && r.readFrom !== undefined && now - r.readFrom > CHECKING_FOR) {
    r = { ...r, shown: "unconfirmed" };
  }
  if (now - r.at > GIVE_UP) {
    if (r.shown !== "refused" && r.shown !== "pasted") r = { ...r, shown: "unconfirmed" };
    if (r.next !== undefined) r = { ...r, next: undefined };
  }
  return r;
}

export type Due = {
  state: DeliveryState; // after trim, tick, and the takeover of sending records no tab holds
  asks: Tracked[]; // records whose check is due now
  reads: Tracked[]; // records whose transcript read is due now
  wake: number | null; // when the loop next wants to wake, null when nothing is pending
};

// due is one wake of the follow-up loop: trims, ticks every record, takes over sending records outside inFlight past
// RECOVER_AFTER, and answers what to do now and when to wake next. The state is the same object when nothing moved.
export function due(state: DeliveryState, now: number, inFlight: ReadonlySet<string> = new Set()): Due {
  const trimmed = trim(state, now);
  const asks: Tracked[] = [];
  const reads: Tracked[] = [];
  let wake: number | null = null;
  const at = (when: number | undefined) => {
    if (when !== undefined && (wake === null || when < wake)) wake = when;
  };
  const step = (raw: Tracked): Tracked => {
    let r = tick(raw, now);
    if (now - r.at > GIVE_UP) return r;
    if (r.phase === "sending") {
      if (inFlight.has(r.id)) return r;
      if (now - r.at <= RECOVER_AFTER) {
        at(r.at + RECOVER_AFTER);
        return r;
      }
      r = enterAsking(r, now);
      at(r.next);
      return r;
    }
    if (r.next === undefined) return r;
    if (r.next > now) {
      at(r.next);
      return r;
    }
    if (r.phase === "asking") asks.push(r);
    else if (r.phase === "reading" && r.session !== undefined && r.before !== undefined) reads.push(r);
    return r;
  };
  let changed = trimmed !== state;
  const tracked = trimmed.tracked.map((raw) => {
    const out = step(raw);
    if (out !== raw) changed = true;
    return out;
  });
  const next: DeliveryState = changed ? { ...trimmed, tracked } : trimmed;
  return { state: next, asks, reads, wake };
}
