// The pure part of the queue of notes for a pane's agent: the legacy local key a device queued under before the
// queue moved to the server (features/chat/useQueue.ts), its entries, and the rules of a note's text, an edit that
// lost its note and an add whose answer never came.

import type { QueuedNote } from "./api";

// queueKey is the legacy local key a device kept its queue in: the new build only reads it and writes it smaller
export const queueKey = (machineId: string, dir: string, paneId: string): string => `queue:${machineId}|${dir}|${paneId}`;

// noteLine is a note's first line, for its row
export const noteLine = (note: Pick<QueuedNote, "text">): string => note.text.split("\n")[0] ?? "";

export const noteId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// MAX_NOTE_BYTES is the most a note may hold on the server (notequeue.MaxText), after trimming, in UTF-8
export const MAX_NOTE_BYTES = 64 * 1024;
export const fitsNote = (text: string): boolean => new TextEncoder().encode(text.trim()).length <= MAX_NOTE_BYTES;

const NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;

// fnv1a is a sticky 32-bit FNV-1a hash as base 36: a legacy note without a usable id gets one derived from its text
// this way, so every read of the same entry derives the same id without anything written back
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const derivedId = (text: string): string => `legacy-${fnv1a(text)}-${text.length}`;
const idOf = (entry: { id?: unknown; text: string }): string => (typeof entry.id === "string" && NOTE_ID.test(entry.id) ? entry.id : derivedId(entry.text));

export type LegacyNote = { id: string; text: string };

function noteOf(raw: unknown): LegacyNote | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { id, text } = raw as { id?: unknown; text?: unknown };
  if (typeof text !== "string" || !text.trim()) return null;
  return { id: idOf({ id, text }), text };
}

// legacyNotes is the notes a device queued before the shared queue: every entry with a non-blank text, in order,
// under its own id or one derived from the text
export function legacyNotes(value: unknown): LegacyNote[] {
  if (!Array.isArray(value)) return [];
  const out: LegacyNote[] = [];
  for (const raw of value) {
    const note = noteOf(raw);
    if (note) out.push(note);
  }
  return out;
}

// withoutNotes is the stored legacy array without the notes whose id is in ids, every other note kept as stored (and
// junk dropped): the written value is never larger than the read one
export function withoutNotes(value: unknown, ids: string[]): unknown[] {
  if (!Array.isArray(value)) return [];
  const drop = new Set(ids);
  return value.filter((raw) => {
    const note = noteOf(raw);
    return !!note && !drop.has(note.id);
  });
}

// lostEdit says what to do with an open editor once the note it edits left the queue: "keep" while it is still there,
// "close" when nothing was changed, "to-box" when the changed text should go back into the box
export function lostEdit(notes: { id: string }[], editing: { id: string; original: string; text: string }): "keep" | "close" | "to-box" {
  if (notes.some((n) => n.id === editing.id)) return "keep";
  return editing.text.trim() === editing.original.trim() ? "close" : "to-box";
}

// PendingAdd is an add whose answer never came: the id it used and the text, so the same text queued again reuses it
export type PendingAdd = { id: string; text: string };
export const MAX_PENDING = 20;

export const queuedId = (pending: PendingAdd[], text: string): string => pending.find((p) => p.text === text.trim())?.id ?? noteId();

// unresolved is the pending list after an add: "lost" keeps the entry, newest last, at most MAX_PENDING; "settled"
// drops it
export function unresolved(pending: PendingAdd[], entry: PendingAdd, outcome: "lost" | "settled"): PendingAdd[] {
  const rest = pending.filter((p) => p.id !== entry.id);
  if (outcome === "settled") return rest;
  return [...rest, { id: entry.id, text: entry.text.trim() }].slice(-MAX_PENDING);
}
