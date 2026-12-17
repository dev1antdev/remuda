// The chat composer's kept draft: the identity of the pane's conversation (GET /api/chat/conversation), the one-time
// restore of the stored draft when the identity is known, and a write of the box on every change, owned by the
// conversation its contents appeared in. All storage goes through readPref / writePref (this device only).

import { useCallback, useEffect, useRef, useState } from "react";
import { readPref, writePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import type { Attachment } from "./attachments";
import { fetchConversation } from "./api";
import { draftKey, joinRestored, recordToWrite, restorable, savedDraftOf, type SavedFile } from "./draft";
import { leftAfterSend } from "./history";

const POLL_MS = 15_000;

export function useSavedDraft({ machineId, dir, paneId, shownSession, text, items, onRestore }: {
  machineId: string;
  dir: string;
  paneId: string;
  shownSession: string | undefined; // the lens's session_id: a change asks the pane's conversation again
  text: string;
  items: Attachment[];
  onRestore: (text: string, files: SavedFile[]) => void;
}): { sending: (pending: { sent: string; ids: string[] }) => void; settled: (ok: boolean) => void } {
  const key = draftKey(machineId, dir, paneId);
  const query = useQuery(() => fetchConversation(machineId, paneId), [machineId, paneId, shownSession], { every: POLL_MS });
  // known only when the latest read of these inputs succeeded with a non-empty answer; otherwise unknown, never a match
  const conversation = !query.error && query.data ? query.data : undefined;

  const phase = useRef<"waiting" | "decided">("waiting");
  const owner = useRef<string | undefined>(undefined);
  const pending = useRef<{ sent: string; ids: string[] } | null>(null);
  const restoring = useRef<{ text: string; items: Attachment[] } | null>(null);
  const alive = useRef(true);
  const box = useRef({ text, items });
  box.current = { text, items };
  const conversationRef = useRef<string | undefined>(conversation);
  conversationRef.current = conversation;
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const [sendingNow, setSendingNow] = useState(false);

  const writeNow = useCallback(() => {
    if (!alive.current || phase.current !== "decided") return;
    // the restored state has not rendered yet: never write the box as it was before the restore
    if (restoring.current && box.current.text === restoring.current.text && box.current.items === restoring.current.items) return;
    restoring.current = null;
    const b = box.current;
    const blank = !b.text.trim() && !b.items.some((a) => a.upload);
    if (!blank && owner.current === undefined && conversationRef.current !== undefined) owner.current = conversationRef.current;
    const files: SavedFile[] = b.items.filter((a) => a.upload && !(pending.current?.ids.includes(a.id) ?? false)).map((a) => ({ name: a.name, upload: a.upload! }));
    const effectiveText = pending.current ? leftAfterSend(b.text, pending.current.sent) : b.text;
    const next = recordToWrite(savedDraftOf(readPref<unknown>(key, null)), owner.current, effectiveText, files);
    if (next !== null) writePref(key, next);
    if (blank) owner.current = undefined;
  }, [key]);

  const writeRef = useRef(writeNow);
  writeRef.current = writeNow;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // one effect for the decision and the writes, so neither runs ahead of the other in a commit
  useEffect(() => {
    const b = box.current;
    if (phase.current === "waiting") {
      if (conversation === undefined || sendingNow) return;
      const saved = savedDraftOf(readPref<unknown>(key, null));
      const blank = !b.text.trim() && !b.items.some((a) => a.upload);
      const kept = restorable(saved, conversation);
      if (kept) {
        restoring.current = { text: b.text, items: b.items };
        onRestoreRef.current(blank ? kept.text : joinRestored(kept.text, b.text), kept.files);
        owner.current = conversation;
        phase.current = "decided";
        return;
      }
      owner.current = blank ? undefined : conversation;
      phase.current = "decided";
    }
    writeNow();
  }, [conversation, sendingNow, text, items, key, writeNow]);

  const sending = useCallback((p: { sent: string; ids: string[] }) => {
    if (!alive.current) return;
    pending.current = p;
    setSendingNow(true);
    writeRef.current();
  }, []);

  const settled = useCallback((ok: boolean) => {
    if (!alive.current) return; // an unmounted composer never writes, so a late failure cannot overwrite a newer draft
    pending.current = null;
    setSendingNow(false);
    if (!ok) writeRef.current();
  }, []);

  return { sending, settled };
}
