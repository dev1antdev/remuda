// Whether the Changes lens itself is narrow — measured on its root, not the window, since the sidebar, the files rail
// and the review queue take width of their own — below NARROW_BELOW, or short — under SHORT_BELOW of its own height,
// a phone on its side: forced narrow and the lens scrolling as one, its height held while a field in it is typed in.
// A lens hidden behind another one measures nothing and keeps its last answer.

import { useCallback, useRef, useState } from "react";
import { isEditable } from "@/lib/viewport";

export const NARROW_BELOW = 720;
export const SHORT_BELOW = 340;

type Size = { width: number; height: number };

// typing says an editable field inside the lens holds the focus
const typing = (node: HTMLElement): boolean => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !node.contains(focused)) return false;
  return isEditable(focused.tagName.toLowerCase(), focused instanceof HTMLInputElement ? focused.type : "", focused.isContentEditable);
};

export function useNarrow(): { narrow: boolean; short: boolean; measure: (node: HTMLElement | null) => void } {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    const read = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) return;
      setSize((before) => {
        const next = typing(node) ? { width: rect.width, height: before.height } : { width: rect.width, height: rect.height };
        return next.width === before.width && next.height === before.height ? before : next;
      });
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(read);
    observer.current.observe(node);
  }, []);
  const short = size.height > 0 && size.height < SHORT_BELOW;
  const narrow = short || (size.width > 0 && size.width < NARROW_BELOW);
  return { narrow, short, measure };
}
