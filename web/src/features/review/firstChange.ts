// The pure geometry behind useFirstChange: which box of a picked file's diff is its first changed pair, and the least
// scroll of the detail that shows it whole.

export const EDGE = 8; // px kept between the pair and the view's edges

// Box is a place in the scroller's content: px from the content's top
export type Box = { top: number; bottom: number };

// ChangedRow is a removed or added row of one hunk as drawn, in order
export type ChangedRow = Box & { kind: "del" | "add" };

// firstPair is the first changed row with the first added row after it in the same hunk: the box spanning both,
// the changed row alone when no added row follows, null for none
export function firstPair(rows: ChangedRow[]): Box | null {
  const first = rows[0];
  if (!first) return null;
  const add = first.kind === "del" ? rows.find((row) => row.kind === "add") : undefined;
  return { top: first.top, bottom: Math.max(first.bottom, add?.bottom ?? first.bottom) };
}

// scrollShowing is the scrollTop that shows the box whole with edge to spare, moving the least from where the view
// is; its top when it is taller than the view; never below 0; null when the view already shows it
export function scrollShowing(box: Box, view: { scrollTop: number; height: number }, edge = EDGE): number | null {
  const low = box.bottom + edge - view.height;
  const high = box.top - edge;
  const wanted = low > high ? high : Math.min(Math.max(view.scrollTop, low), high);
  const next = Math.max(0, Math.round(wanted));
  return Math.abs(next - view.scrollTop) < 1 ? null : next;
}
