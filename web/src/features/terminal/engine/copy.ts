// Copy, from wherever the selection lives — the layer's DOM selection, the content selection, xterm's own —
// and the keys that belong to the page before xterm: the find bar's key, Shift+Enter, the copy chords, Ctrl+V off
// a Mac. xterm keeps one custom key handler (a second attach replaces the first), so every key kept from it is decided here.

import type { Terminal } from "@xterm/xterm";
import { copyText } from "@/lib/host";
import { isFindKey, MAC } from "./keys";
import type { Selection } from "./selection";

// trimRows drops each row's trailing run — a full-screen app pads its rows to the last column with real spaces,
// which a native terminal drops too — and the blank lines a selection of the screen picks up at its edges; blank
// lines inside the selection are its own.
export const trimRows = (raw: string) => {
  const rows = raw.split("\n").map((l) => l.replace(/[ \t\u00a0]+$/, ""));
  while (rows.length && !rows[0]) rows.shift();
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  return rows.join("\n");
};

export function installCopy(
  term: Terminal,
  mount: HTMLElement,
  { layer, selection, sendInput, onCopied, mac = MAC }: { layer: HTMLElement; selection: Selection; sendInput: (data: string) => void; onCopied: (chars: number) => void; mac?: boolean },
): () => void {
  const layerHolds = () => {
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed && layer.contains(sel.anchorNode);
  };
  const selected = (): boolean => layerHolds() || selection.active() || term.hasSelection();
  const selectedText = (): string => trimRows(layerHolds() ? window.getSelection()!.toString() : selection.active() ? selection.text() : term.hasSelection() ? term.getSelection() : "");
  // a selection is the person's even when nothing but blank rows is left of it: the chord copies it and never
  // falls through to the interrupt
  const copySelection = (): boolean => {
    if (!selected()) return false;
    const text = selectedText();
    if (text) void copyText(text).then((ok) => ok && onCopied(text.length));
    return true;
  };
  // the native copy (the context menu, a phone's Copy): the selection may live in the layer, so the text is set by
  // hand. Ours runs after xterm's own handler on the terminal element, and overwrites its untrimmed text — with
  // nothing at all when only blank rows were selected.
  const onCopy = (e: ClipboardEvent) => {
    if (!selected()) return;
    e.preventDefault();
    const text = selectedText();
    e.clipboardData?.setData("text/plain", text);
    if (text) onCopied(text.length);
  };
  mount.addEventListener("copy", onCopy);

  // The find bar's key is the page's. Shift+Enter is sent as Claude Code's newline chord Alt+Enter (ESC CR), every
  // phase swallowed since Enter's keypress would still emit "\r" and send the prompt; off a Mac, Ctrl+V must reach the
  // browser's paste event.
  term.attachCustomKeyEventHandler((ev) => {
    if (isFindKey(ev, mac)) return false;
    if (ev.key === "Enter" && ev.shiftKey && !ev.ctrlKey && !ev.metaKey) {
      if (ev.type === "keydown") {
        ev.preventDefault();
        sendInput("\x1b\r");
      }
      return false;
    }
    if (ev.type !== "keydown") return true;
    if (!mac && ev.key === "v" && ev.ctrlKey && !ev.altKey) return false;
    // copy: Cmd+C on a Mac, Ctrl+Shift+C elsewhere, Ctrl+C with a selection off a Mac — Ctrl+C on a Mac interrupts
    if ((ev.key === "c" || ev.key === "C") && (ev.metaKey || (!mac && ev.ctrlKey && (ev.shiftKey || selected())))) {
      if (copySelection()) {
        ev.preventDefault();
        return false;
      }
      return !ev.metaKey;
    }
    return true;
  });
  return () => mount.removeEventListener("copy", onCopy);
}
