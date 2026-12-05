// The chat lens's page memory: the last read of each conversation, with its ETag, so a lens that comes back draws its
// turns at once and asks with If-None-Match. Pure: no React and no DOM, tested in memory.test.ts.

import { memory } from "@/lib/query";
import type { ChatResponse } from "./api";

// ChatRead is one conversation as it was read: the key it belongs to, its turns and the ETag that confirms them.
export type ChatRead = { key: string; body: ChatResponse; etag: string | null };

// conversations is the page's memory of the last few conversations read: at most four, since a long one is megabytes.
export const conversations = memory<ChatRead>(4);

// chatKey names the conversation a read is about: the lens, the files rail and the warm-up of one pane share it.
export function chatKey(read: { machineId: string; paneId: string; sessionId: string | null; dir: string; last?: number; subagent?: string }): string {
  return [read.machineId, read.paneId, read.sessionId ?? "", read.dir, read.last ?? "", read.subagent ?? ""].join("|");
}

// validatorFor is the ETag a read may send: the one of the body this hook displays, and only while that body is the
// current conversation's — a 304 then confirms what is on screen, never a newer body another consumer read.
export function validatorFor(shown: ChatRead | null, key: string): string | null {
  return shown && shown.key === key ? shown.etag : null;
}
