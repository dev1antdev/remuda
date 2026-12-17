// The activity panel: what happened across the agents, as the server's feed keeps it.

import { getJSON, sendJSON } from "@/lib/http";

export type Entry = {
  id: number;
  at: string;
  kind: string;
  machine: string;
  pane?: string;
  title: string;
  body?: string;
  quiet?: boolean;
  worked?: number; // a finish's seconds
  unread?: boolean; // not read yet on any device; absent = read
  pending?: "asking" | "unseen"; // the server's hint for a request that may still wait on the person: its pane asks now, or its machine cannot be seen
};

// FEED_MAX is feed.Max + feed.MaxRequests on the server: the whole activity, history and requests.
export const FEED_MAX = 400;

// Ref is an entry as the page saw it: a number given again never reaches another entry.
export type Ref = Pick<Entry, "id" | "at">;

export const fetchFeed = (limit = 100): Promise<Entry[]> => getJSON<{ entries: Entry[] }>(`/api/feed?limit=${limit}`).then((r) => r.entries);

// refsOf names entries back to the server with the moment they were given at, untouched.
export const refsOf = (entries: Entry[]): Ref[] => entries.map(({ id, at }) => ({ id, at }));

export const markFeed = (entries: Ref[], read: boolean): Promise<{ changed: number; unread: number }> => sendJSON("POST", "/api/feed/read", { entries, read });

export const clearFeed = (entries: Ref[]): Promise<{ cleared: number; unread: number }> => sendJSON("POST", "/api/feed/clear", { entries });
