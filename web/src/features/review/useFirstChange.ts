// useFirstChange keeps a picked file's first change in the detail's view: once its diff is drawn the detail alone
// scrolls the least that shows the first removed and added lines whole, again as the detail or the diff change
// size, until the person touches the detail; never while the lens is short, never the page, never the focus.

import { useCallback, useRef } from "react";
import { firstPair, scrollShowing, type ChangedRow } from "./firstChange";

const TOUCHES = ["pointerdown", "wheel", "touchstart", "keydown", "focusin"] as const;

export function useFirstChange(armed: boolean, short: boolean): { ref: (node: HTMLDivElement | null) => void; drawn: () => void } {
  const live = useRef<{
    armed: boolean;
    short: boolean;
    node: HTMLDivElement | null;
    observer: ResizeObserver | null;
    diff: Element | null;
  }>({ armed, short, node: null, observer: null, diff: null });
  live.current.short = short;

  const disarm = useCallback(() => {
    const state = live.current;
    if (!state.armed) return;
    state.armed = false;
    state.observer?.disconnect();
    state.observer = null;
    const node = state.node;
    if (node) for (const type of TOUCHES) node.removeEventListener(type, disarm, true);
  }, []);

  const apply = useCallback(() => {
    const state = live.current;
    const node = state.node;
    if (!node || !state.armed || state.short) return;
    const hunk = [...node.querySelectorAll<HTMLElement>(".review-hunk")].find((candidate) => candidate.querySelector(".fv-line.del, .fv-line.add"));
    if (!hunk) return;
    const base = node.getBoundingClientRect().top + node.clientTop - node.scrollTop;
    const rows: ChangedRow[] = [...hunk.querySelectorAll<HTMLElement>(".fv-line.del, .fv-line.add")].map((row) => {
      const rect = row.getBoundingClientRect();
      return { kind: row.classList.contains("del") ? "del" : "add", top: rect.top - base, bottom: rect.bottom - base };
    });
    const pair = firstPair(rows);
    if (!pair) return;
    const next = scrollShowing(pair, { scrollTop: node.scrollTop, height: node.clientHeight });
    if (next !== null) node.scrollTop = next;
  }, []);

  const ref = useCallback(
    (node: HTMLDivElement | null) => {
      const state = live.current;
      const before = state.node;
      if (before) {
        state.observer?.disconnect();
        state.observer = null;
        for (const type of TOUCHES) before.removeEventListener(type, disarm, true);
      }
      state.node = node;
      state.diff = null;
      if (!node || !state.armed) return;
      const observer = new ResizeObserver(() => apply());
      state.observer = observer;
      observer.observe(node);
      for (const type of TOUCHES) node.addEventListener(type, disarm, { capture: true, passive: true });
    },
    [apply, disarm],
  );

  const drawn = useCallback(() => {
    const state = live.current;
    const node = state.node;
    if (!node || !state.armed) return;
    const diff = node.querySelector(".review-diff");
    if (diff && state.diff !== diff) {
      state.diff = diff;
      state.observer?.observe(diff);
    }
    apply();
  }, [apply]);

  return { ref, drawn };
}
