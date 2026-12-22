// Whether a key press asks to focus the state band: Alt+A by key code, whatever the layout. The terminal keeps its own keys
// — it passes only while the band has option buttons (the dialog is open, so no text is being typed into the pane) — and
// on a Mac a field keeps Option+A (å). The pure part of Band.tsx.

import { FIELDS, type KeyPress } from "./nextKey";

export function bandKeyAsked(press: KeyPress, dialogOpen: boolean, mac: boolean, bandAsking: boolean): boolean {
  if (press.code !== "KeyA" || !press.altKey || press.metaKey || press.ctrlKey || press.shiftKey) return false;
  if (dialogOpen) return false;
  if (press.target?.closest?.(".xterm")) return bandAsking;
  return !(mac && press.target?.closest?.(FIELDS));
}

// digitOption is the option number a digit key presses inside the focused band: 1–9, the row or the number pad
export function digitOption(code: string): number {
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return match ? Number(match[1]) : 0;
}
