// The review's keys, while the lens is on screen and no field or dialog has them: j k walk the files, ↑ ↓ the
// lines of the selected one, n p its hunks, c comments on the line, o opens the file there, s flips the two columns
// on a wide lens (a narrow one is always one column). By key position, not letter, so a Cyrillic layout works the same.

import { useEffect, useRef, type RefObject } from "react";

export const KEYS = [
  ["j", "k", "files"],
  ["↑", "↓", "lines"],
  ["n", "p", "hunks"],
  ["c", "", "comment"],
  ["o", "", "open"],
  ["s", "", "split"],
] as const;

export function useReviewKeys({ active, root, files, selected, setSelected, onOpen, toggleSplit, narrow }: {
  active: boolean;
  root: RefObject<HTMLElement | null>;
  files: string[]; // in the order shown
  selected: string | null; // the key whose diff the detail shows
  setSelected: (path: string | null) => void;
  onOpen: (path: string, line?: number) => void;
  toggleSplit: () => void;
  narrow: boolean; // the lens is one column and s does nothing
}): { loaded: (path: string) => void; reveal: (path: string, line: number) => void } {
  const live = useRef({ files, selected, setSelected, onOpen, toggleSplit, narrow });
  live.current = { files, selected, setSelected, onOpen, toggleSplit, narrow };
  // a file selected by a key, or for a line: its first line, or that one, takes the focus once the diff is there
  const wanted = useRef<{ path: string; line?: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable], [role=menu], [role=menuitem], [role=listbox], [role=dialog]") || document.querySelector(".modal-scrim, .fv, .sel-pop")) return;
      const box = root.current;
      if (!box) return;
      const { files, selected, setSelected, onOpen, toggleSplit, narrow } = live.current;
      // the rows are collected only for a key that walks them: thousands of cells cost tens of milliseconds
      let collected: HTMLElement[] | null = null;
      const lines = () => (collected ??= rowsOf(box, document.activeElement));
      const at = () => lines().indexOf(document.activeElement as HTMLElement);
      const go = (line: HTMLElement | null | undefined) => {
        if (!line) return;
        line.focus({ preventScroll: true });
        line.scrollIntoView({ block: "nearest" });
      };
      switch (event.code) {
        case "KeyJ":
        case "KeyK": {
          const index = selected ? files.indexOf(selected) : -1;
          const next = event.code === "KeyJ" ? files[index + 1] : index < 0 ? files[files.length - 1] : files[index - 1];
          if (!next) return;
          wanted.current = { path: next };
          setSelected(next);
          break;
        }
        case "ArrowDown":
        case "ArrowUp": {
          const rows = lines();
          if (rows.length === 0) return;
          const index = at();
          const step = event.code === "ArrowDown" ? 1 : -1;
          go(rows[index < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, index + step))]);
          break;
        }
        case "KeyN":
        case "KeyP": {
          const hunks = [...box.querySelectorAll<HTMLElement>(".review-detail .review-hunk")];
          if (hunks.length === 0) return;
          const rows = lines();
          const index = at();
          const current = index < 0 ? -1 : hunks.findIndex((hunk) => hunk.contains(rows[index]!));
          const next = hunks[event.code === "KeyN" ? current + 1 : current < 0 ? hunks.length - 1 : current - 1];
          if (!next) return;
          go(rows.find((line) => next.contains(line)));
          break;
        }
        case "KeyC": {
          const index = at();
          if (index < 0) return;
          lines()[index]!.click();
          break;
        }
        case "KeyO": {
          if (!selected) return;
          const index = at();
          const line = index < 0 ? 0 : Number(lines()[index]!.dataset.line);
          onOpen(selected, line > 0 ? line : undefined);
          break;
        }
        case "KeyS": {
          if (narrow) return;
          // the other view is another tree: the focused line's number finds its row again once that is drawn
          const index = at();
          const line = index < 0 ? null : lines()[index]!.dataset.line;
          toggleSplit();
          if (line) requestAnimationFrame(() => go(rowsOf(box, null).find((row) => row.dataset.line === line)));
          break;
        }
        case "Escape": {
          const index = at();
          if (index < 0) return;
          lines()[index]!.blur();
          break;
        }
        default:
          return;
      }
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, root]);
  // the file a key selected, or one asked for by a line: its first line takes the focus once the diff is there; asked
  // for a line (a secret the check found), that line's row comes into the middle and takes the focus instead
  const loaded = (path: string) => {
    const asked = wanted.current;
    if (asked?.path !== path) return;
    wanted.current = null;
    const box = root.current;
    if (!box) return;
    if (asked.line) {
      requestAnimationFrame(() => {
        const row = box.querySelector<HTMLElement>(`.review-detail .fv-line.secret[data-line="${asked.line}"]`) ?? box.querySelector<HTMLElement>(`.review-detail .fv-line.walk[data-line="${asked.line}"]`);
        row?.scrollIntoView({ block: "center" });
        row?.focus({ preventScroll: true });
      });
      return;
    }
    rowsOf(box, null)[0]?.focus({ preventScroll: true });
  };
  const reveal = (path: string, line: number) => {
    wanted.current = { path, line };
    if (live.current.selected === path) loaded(path);
    else live.current.setSelected(path);
  };
  return { loaded, reveal };
}

// rowsOf is one element per line of the selected diff, in order: every line in the one-column view; in two columns
// the cell on the side the focus is on (the new one to begin with), the other side's where that one is empty
function rowsOf(box: HTMLElement, focus: Element | null): HTMLElement[] {
  const pairs = [...box.querySelectorAll<HTMLElement>(".review-detail .fv-pair")];
  if (pairs.length === 0) return [...box.querySelectorAll<HTMLElement>(".review-detail .fv-line.walk")];
  const sideOf = (cell: Element) => (cell === cell.parentElement?.firstElementChild ? "old" : "new");
  const side = focus && focus.parentElement?.classList.contains("fv-pair") ? sideOf(focus) : "new";
  const rows: HTMLElement[] = [];
  for (const pair of pairs) {
    const cells = [...pair.querySelectorAll<HTMLElement>(".fv-line.walk")];
    const cell = cells.find((candidate) => sideOf(candidate) === side) ?? cells[0];
    if (cell) rows.push(cell);
  }
  return rows;
}
