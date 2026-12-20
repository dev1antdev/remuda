// revealSetting scrolls Settings' pane to the row whose own label reads `label`, marks it for a moment and gives it
// the focus. A section that is still loading gets 3 s — any change in the pane tries again — and then gives up. The
// cleanup takes back the `tabindex` it lent a row that could not take the focus.

const ROW = ".settings-row, .settings-sub, label, button, h3, h4";
const MARK_MS = 1600;
const WAIT_MS = 3000;

export function revealSetting(pane: HTMLElement, label: string): () => void {
  let marked: HTMLElement | null = null;
  let lent: HTMLElement | null = null;
  let markTimer: ReturnType<typeof setTimeout> | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserver | undefined;
  let done = false;

  const rowOf = (): HTMLElement | null => {
    const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeValue?.trim() !== label) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      return parent.closest<HTMLElement>(ROW) ?? parent;
    }
    return null;
  };

  const settle = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    clearTimeout(waitTimer);
  };

  const show = (row: HTMLElement) => {
    settle();
    if (!row.isConnected) return;
    row.scrollIntoView({ block: "center" });
    if (!row.matches("button, input, select, textarea, [tabindex]")) {
      row.tabIndex = -1;
      lent = row;
    }
    row.focus({ preventScroll: true });
    row.classList.add("is-found");
    marked = row;
    markTimer = setTimeout(() => {
      row.classList.remove("is-found");
      if (marked === row) marked = null;
    }, MARK_MS);
  };

  const attempt = () => {
    const row = rowOf();
    if (row) show(row);
    return !!row;
  };

  if (!attempt()) {
    observer = new MutationObserver(() => void attempt());
    observer.observe(pane, { childList: true, subtree: true, characterData: true });
    waitTimer = setTimeout(settle, WAIT_MS);
  }

  return () => {
    settle();
    clearTimeout(markTimer);
    if (marked) marked.classList.remove("is-found");
    marked = null;
    lent?.removeAttribute("tabindex");
    lent = null;
  };
}
