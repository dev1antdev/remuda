// The chat composer's kept draft: its text and uploaded attachment references, on this device per pane, bound to the
// conversation they were written in. Pure: the record's shape and rules; useSavedDraft.ts reads and writes it.

import type { Upload } from "@/features/files/api";

// MAX_ATTACHMENTS is how many chips one upload adds at most; a restored draft may bring more
export const MAX_ATTACHMENTS = 4;

export type SavedFile = { name: string; upload: Upload };
export type SavedDraft = { conversation: string; text: string; files: SavedFile[] };

export const NO_DRAFT: SavedDraft = { conversation: "", text: "", files: [] };

// draftKey is the pref a pane's draft lives in; the folder is in it, so a pane id given again elsewhere starts empty
export const draftKey = (machineId: string, dir: string, paneId: string) => `chat.draft:${machineId}|${dir}|${paneId}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function fileOf(v: unknown): SavedFile | null {
  if (!isRecord(v) || typeof v.name !== "string" || !isRecord(v.upload)) return null;
  const u = v.upload;
  if (typeof u.name !== "string" || typeof u.path !== "string" || typeof u.rel !== "string" || typeof u.kind !== "string" || typeof u.size !== "number") return null;
  return { name: v.name, upload: { name: u.name, path: u.path, rel: u.rel, size: u.size, kind: u.kind } };
}

// savedDraftOf keeps a stored value only in the record's shape: malformed files dropped, no count cap
export function savedDraftOf(value: unknown): SavedDraft {
  if (!isRecord(value) || typeof value.conversation !== "string" || typeof value.text !== "string") return NO_DRAFT;
  const files = Array.isArray(value.files) ? value.files.map(fileOf).filter((f): f is SavedFile => f !== null) : [];
  return { conversation: value.conversation, text: value.text, files };
}

export const isBlank = (text: string, files: SavedFile[]) => !text.trim() && files.length === 0;

// restorable is the saved draft when it holds something and was written in this conversation (a non-empty id)
export function restorable(saved: SavedDraft, conversation: string): SavedDraft | null {
  if (conversation === "" || saved.conversation !== conversation || isBlank(saved.text, saved.files)) return null;
  return saved;
}

// recordToWrite is the record after a change of the box owned by `owner`: null leaves the stored one as it is
export function recordToWrite(stored: SavedDraft, owner: string | undefined, text: string, files: SavedFile[]): SavedDraft | null {
  if (owner === undefined) return null;
  if (text.trim() || files.length > 0) return { conversation: owner, text, files };
  return stored.conversation === owner ? NO_DRAFT : null;
}

// joinRestored puts a restored draft before what was typed while it was being restored
export function joinRestored(saved: string, typed: string): string {
  return typed.trim() === "" ? saved : `${saved.replace(/\s+$/, "")}\n\n${typed}`;
}
