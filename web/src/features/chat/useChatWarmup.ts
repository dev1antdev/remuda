// useChatWarmup reads a pane's live conversation once into the page's chat memory before the chat lens is first shown,
// so turning from the terminal to the chat has nothing to wait for. look=0: a read behind the screen is never the
// person's look, and the terminal has already marked the pane seen. It reads once per pane while the pane stays, never
// polls, and says nothing when it fails or when the person leaves before it starts.

import { useEffect, useRef } from "react";
import { documentVisible } from "@/lib/visibility";
import { fetchChat } from "./api";
import { keepsTurns } from "./partial";
import { chatKey, conversations } from "./memory";

export const WARM_AFTER = 1000; // a pane the person stays on this long before its chat is read ahead

export function useChatWarmup({ machineId, paneId, dir, on }: { machineId: string; paneId: string; dir: string; on: boolean }) {
  const warmed = useRef(""); // the key read ahead, while these inputs stay
  const key = on ? chatKey({ machineId, paneId, sessionId: null, dir }) : "";
  useEffect(() => {
    if (!key || warmed.current === key) return;
    const timer = setTimeout(() => {
      if (!documentVisible()) return; // a page nobody sees warms nothing: the lens reads when it opens
      warmed.current = key;
      const held = conversations.get(key);
      void fetchChat(machineId, paneId, null, held?.etag ?? null, dir, undefined, undefined, false).then(
        (read) => {
          if (!read || keepsTurns(held?.body ?? null, read.body, null)) return;
          conversations.set(key, { key, body: read.body, etag: read.etag });
        },
        () => {}, // a warm-up that fails says nothing: the lens reads when it opens
      );
    }, WARM_AFTER);
    return () => clearTimeout(timer);
  }, [key, machineId, paneId, dir]);
}
