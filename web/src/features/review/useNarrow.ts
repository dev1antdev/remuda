// Whether the Changes lens itself is narrow — measured on its root, not the window, since the sidebar, the files rail
// and the review queue take width of their own. Below NARROW_BELOW the lens shows one column and a file picker; a
// lens hidden behind another one measures nothing and keeps its last answer.

import { useCallback, useRef, useState } from "react";

export const NARROW_BELOW = 720;

export function useNarrow(): { narrow: boolean; measure: (node: HTMLElement | null) => void } {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    const read = () => {
      const next = node.getBoundingClientRect().width;
      if (next > 0) setWidth(next);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(read);
    observer.current.observe(node);
  }, []);
  return { narrow: width > 0 && width < NARROW_BELOW, measure };
}
