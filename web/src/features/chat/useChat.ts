// useChat reads a pane's conversation at a pace: the lens polls fast while the agent works, the files rail and Code's
// follow slower, the latter for the last few turns only. While the event socket is up the pane is watched there and a "chat" event reloads at
// once, so the poll slows to a safety net. An unchanged file is a 304 and the turns stay; a change of pane, folder or
// session keeps the turns on screen until the next answer comes, rather than blanking the lens meanwhile.
// The last read of each conversation is kept in the page's memory with its ETag (chatKey), so a lens that comes back
// draws its turns at once and asks with If-None-Match; a read sends the ETag of the body this hook displays and no
// other, so a 304 always confirms what is on screen.

import { useEffect, useRef } from "react";
import { slowerPoll, useLive, useLiveConnected, watchPane } from "@/lib/live";
import { useQuery, type Query } from "@/lib/query";
import { fetchChat, type ChatResponse } from "./api";
import { chatKey, conversations, validatorFor, type ChatRead } from "./memory";
import { keepsTurns } from "./partial";

export function useChat({ machineId, paneId, sessionId, dir, every, active, last, subagent }: {
  machineId: string;
  paneId: string; // "" with a dir: a transcript on its own
  sessionId: string | null;
  dir: string;
  every: number; // the poll interval, by the pane's status
  active: boolean; // on screen: a hidden chat keeps its turns and waits
  last?: number; // only the last N turns
  subagent?: string; // one subagent's own conversation
}): Query<ChatResponse> & { fresh: boolean } {
  const key = chatKey({ machineId, paneId, sessionId, dir, last, subagent });
  const shown = useRef<ChatRead | null>(null); // the read this hook displays, and the only one its ETag may name
  const connected = useLiveConnected();
  const query = useQuery<ChatRead>(
    async () => {
      const res = await fetchChat(machineId, paneId, sessionId, validatorFor(shown.current, key), dir, last, subagent);
      if (!res) return undefined;
      // the live file read for a moment as if it held nothing: keep the turns on screen and ask again, rather than
      // emptying the lens until the file is written whole
      const held = shown.current && shown.current.key === key ? shown.current.body : null;
      if (keepsTurns(held, res.body, sessionId, subagent)) return undefined;
      return { key, body: res.body, etag: res.etag };
    },
    [machineId, paneId, sessionId, dir, last, subagent],
    { every: slowerPoll(every, connected), enabled: active, keep: true, remember: { in: conversations, key } },
  );
  shown.current = query.data;
  const { reload } = query;
  useEffect(() => {
    if (!active || !paneId) return;
    return watchPane(machineId, paneId);
  }, [active, machineId, paneId]);
  useLive("chat", (event) => {
    if (active && paneId && event.machine === machineId && event.pane === paneId) reload();
  });
  // a change of pace (the status flipped) is a look at once; not on mount, the query has just gone out, and coming on screen is useQuery's own
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (active) reload();
  }, [every, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    ...query,
    data: query.data?.body ?? null,
    fresh: query.data?.key === key, // the body on screen is this key's answer, not one kept across a change of pane or session
    mutate: (fn) =>
      query.mutate((current) => {
        const body = fn(current?.body ?? null);
        if (body === null) return null;
        return { key: current?.key ?? key, body, etag: current?.etag ?? null };
      }),
  };
}
