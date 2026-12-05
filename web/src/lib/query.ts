// useQuery is the one way a screen reads the server: a fetch that follows its inputs, polls while it is
// on screen, drops a result that arrives after the inputs changed, and reloads on demand. A fetcher that
// resolves undefined says "nothing changed" (an ETag 304) and the data stays. A screen that names a memory
// shows what it read the last time under the same key at once, and `stale` says it has not been read again yet.

import { useCallback, useEffect, useRef, useState } from "react";
import { errMsg } from "./text";
import { documentVisible, pageVisible } from "./visibility";

// Memory is the page's own, under a key: a screen's last answer, kept while the page lives and never written down.
export type Memory<T> = {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
};

// memory is an LRU of max answers: a get or a set makes the key the newest, and past max the oldest goes.
export function memory<T>(max: number): Memory<T> {
  const entries = new Map<string, T>();
  return {
    get(key) {
      const value = entries.get(key);
      if (value === undefined) return undefined;
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > max) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        entries.delete(oldest.value);
      }
    },
  };
}

// View is what a query shows: the answer, whether the first read is under way, and whether what is shown has not been
// read for the current inputs yet.
export type View<T> = { data: T | null; loading: boolean; stale: boolean };

// rememberedView is a query at its mount, from what the memory holds for its key.
export function rememberedView<T>(held: T | undefined): View<T> {
  return { data: held ?? null, loading: held === undefined, stale: held !== undefined };
}

// inputsView is a query whose inputs just changed: the remembered answer if there is one, else the old inputs' data
// while keep holds it (stale, not this read's), else nothing and a first read.
export function inputsView<T>(current: View<T>, remembered: T | undefined, keep: boolean): View<T> {
  if (remembered !== undefined) return { data: remembered, loading: false, stale: true };
  if (!keep) return { data: null, loading: true, stale: false };
  return { ...current, stale: true };
}

// answerView is the answer of the current inputs: a value is shown and confirmed, an undefined (304 / unchanged) leaves
// the data and confirms it.
export function answerView<T>(current: View<T>, result: T | undefined): View<T> {
  return { data: result !== undefined ? result : current.data, loading: false, stale: false };
}

// errorView is a failed read: what was shown stays, and whether it is confirmed does not change.
export function errorView<T>(current: View<T>): View<T> {
  return { ...current, loading: false };
}

export type Query<T> = {
  data: T | null;
  error: string;
  loading: boolean; // nothing loaded yet and a fetch under way
  fetching: boolean; // a fetch under way, the first or a later one
  stale: boolean; // what is on screen has not been read for the current inputs yet
  reload: () => void;
  mutate: (fn: (data: T | null) => T | null) => void; // the data as the screen already shows it, ahead of the server (a switch flipped, a card dropped)
};

export type QueryOptions<T> = {
  every?: number; // poll this many ms apart while enabled and the tab is visible
  enabled?: boolean; // false pauses the polling and the reloads; the data stays, and true again reads at once
  keep?: boolean; // changed inputs keep the old data on screen until the new answer comes
  hidden?: boolean; // keep polling while this document is hidden — the Mac app's menu bar draws its roster then
  remember?: { in: Memory<T>; key: string }; // what was read under this key last time, shown until the answer
};

export function useQuery<T>(fn: () => Promise<T | undefined>, deps: unknown[], { every, enabled = true, keep = false, hidden = false, remember }: QueryOptions<T> = {}): Query<T> {
  // what the memory holds for this key at the mount, read once: a lens that comes back draws its last answer at once
  const [held] = useState(() => ({ value: remember?.in.get(remember.key) }));
  const [view, setView] = useState<View<T>>(() => rememberedView(held.value));
  const [error, setError] = useState("");
  const [fetching, setFetching] = useState(false);
  const seq = useRef(0); // the inputs' generation: an answer to an older one is dropped
  const inflight = useRef(false);
  const again = useRef(false);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const keepRef = useRef(keep);
  keepRef.current = keep;
  const rememberRef = useRef(remember);
  rememberRef.current = remember;

  const run = useCallback(async () => {
    if (!enabledRef.current) return;
    if (inflight.current) {
      again.current = true;
      return;
    }
    const mine = seq.current;
    inflight.current = true;
    setFetching(true);
    try {
      const result = await fnRef.current();
      if (mine !== seq.current) return;
      setView((current) => answerView(current, result));
      if (result !== undefined) {
        const now = rememberRef.current;
        if (now) now.in.set(now.key, result);
      }
      setError("");
    } catch (e) {
      if (mine !== seq.current) return;
      setView(errorView);
      setError(errMsg(e));
    } finally {
      if (mine === seq.current) {
        inflight.current = false;
        setFetching(false);
        if (again.current) {
          again.current = false;
          void run();
        }
      }
    }
  }, []);
  const reload = useCallback(() => void run(), [run]);
  const mutate = useCallback((fn: (data: T | null) => T | null) => setView((current) => ({ ...current, data: fn(current.data) })), []);

  // On the mount the state above already holds the remembered answer; later inputs start from it the same way.
  useEffect(() => {
    seq.current++;
    inflight.current = false;
    again.current = false;
    const kept = rememberRef.current?.in.get(rememberRef.current.key);
    setView((current) => inputsView(current, kept, keepRef.current));
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  // back on screen, the screen reads at once rather than at the next tick: a question card shown again kept the choices of
  // a dialog that may have closed for up to ten seconds, and a click on one walked the cursor through whatever came next
  const wasEnabled = useRef(enabled);
  useEffect(() => {
    const resumed = resumes(wasEnabled.current, enabled, inflight.current);
    wasEnabled.current = enabled;
    if (resumed) void run();
  }, [enabled, run]);

  useEffect(() => {
    if (!every || !enabled) return;
    const tick = () => {
      // a screen nobody is looking at reads nothing: the chat, the screen and the tree polled all night in a hidden Mac
      // window, each over ssh or the core
      if (hidden ? pageVisible() : documentVisible()) void run();
    };
    const timer = setInterval(tick, every);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [every, enabled, run]);

  return { data: view.data, error, loading: view.loading, fetching, stale: view.stale, reload, mutate };
}

// resumes says whether a query coming out of a pause reads at once: it was paused, it is on again, and no read is out
// already (the one its changed inputs just sent, or one sent a moment before the pause)
export function resumes(wasEnabled: boolean, enabled: boolean, inflight: boolean): boolean {
  return enabled && !wasEnabled && !inflight;
}
