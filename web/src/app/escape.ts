// Whose Escape a press is. A menu takes the Esc that closes it first (Radix marks it with preventDefault), a dialog, the
// confirm, the file viewer or a panel take theirs, a field and the terminal keep their own; only what is left is the
// page's, to leave full screen. And the full-screen chord itself (⌘⇧↵ on a Mac, Ctrl+Shift+↵ elsewhere): the page's
// wherever the focus is — the terminal and the composer included — never over an overlay or a menu. The pure part of
// app/full.tsx.

export type EscapePress = { key: string; defaultPrevented: boolean; target: { closest?: (selector: string) => unknown } | null };

export const KEEPS_ESCAPE = "input, textarea, select, [contenteditable], .xterm, [role=menu], .modal-scrim, .fv-scrim, .sel-pop";

// escapeIsFree says whether the page may act on this press: an Escape nothing else took, with no overlay open
export function escapeIsFree(press: EscapePress, overlayOpen: boolean): boolean {
  if (press.key !== "Escape" || press.defaultPrevented || overlayOpen) return false;
  return !press.target?.closest?.(KEEPS_ESCAPE);
}

// OverlayState is what the page's store says is open over it
export type OverlayState = { dialog: unknown; panel: unknown; confirm: unknown; file: unknown };

export const overlayOpen = (s: OverlayState): boolean => !!(s.dialog || s.panel || s.confirm || s.file);

// FullKeyPress is what the full-screen chord reads of a keydown
export type FullKeyPress = {
  code: string;
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  target: { closest?: (selector: string) => unknown } | null;
};

// isFullKey: ⌘⇧↵ on a Mac, Ctrl+Shift+↵ elsewhere, by key code (the main Enter or the keypad's), never while an IME composes
export function isFullKey(press: FullKeyPress, mac: boolean): boolean {
  if (press.code !== "Enter" && press.code !== "NumpadEnter") return false;
  if (!press.shiftKey || press.altKey || press.isComposing) return false;
  if (mac ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey) return true;
  return false;
}

// fullKeyTakes: the chord acts — not while an overlay is open over the page, nor while a menu holds the focus
export function fullKeyTakes(press: FullKeyPress, overlayOpen: boolean, mac: boolean): boolean {
  if (!isFullKey(press, mac) || overlayOpen) return false;
  return !press.target?.closest?.("[role=menu], .sel-pop");
}

// fullKeyWords is how the View menu, the palette and the sheet's tips write the chord
export const fullKeyWords = (mac: boolean): string => (mac ? "⌘⇧↵" : "Ctrl+Shift+↵");
