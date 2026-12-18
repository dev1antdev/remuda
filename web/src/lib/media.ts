import { useCallback, useSyncExternalStore } from "react";

// NARROW_QUERY is the stylesheet's rail width: the rail lies along the bottom, the files rail is not drawn under it
export const NARROW_QUERY = "(max-width: 920px)";

// COMPACT_QUERY is the phone's layout — a narrow screen, or a phone's touch screen on its side: the two-row header,
// the agent picker in place of the tab strip, the sidebar as a drawer. styles.css carries the same query.
export const COMPACT_QUERY = "(max-width: 768px), (pointer: coarse) and (max-height: 500px) and (max-width: 960px)";
// useMedia follows a media query, for a piece the stylesheet hides that would otherwise go on polling unseen.
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches, () => false);
}
