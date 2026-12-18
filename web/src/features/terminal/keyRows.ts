// The key bar's keys and their groups: what each key sends is the terminal's own sequence (arrows and Home / End
// follow DECCKM in KeyBar), grouped so the keys a phone keyboard lacks come first, and the edge cue that tells a
// scrolling row which ends still hold keys.

import type { IconName } from "@/ui/icons";
import type { Modifier } from "./engine/types";
import { t } from "@/lib/i18n";

export type Key = { id: string; label: string | { icon: IconName }; title?: string; wide?: boolean } & ({ seq: string } | { arrow: "A" | "B" | "C" | "D" } | { cur: "H" | "F" } | { mod: Exclude<Modifier, null> } | { find: true });

export type KeyGroup = { name: string; keys: Key[] };

// KEY_ROWS is the bar's two rows: row 1 the essentials (Escape, Tab, Ctrl and the interrupt, the arrows, Enter),
// row 2 the rest of a keyboard.
export const KEY_ROWS: KeyGroup[][] = [
  [
    { name: t("Escape and Tab"), keys: [{ id: t("Esc"), label: t("Esc"), seq: "\x1b" }, { id: t("Tab"), label: t("Tab"), seq: "\t" }] },
    { name: t("Ctrl and interrupt"), keys: [{ id: t("Ctrl"), label: t("Ctrl"), mod: "ctrl", title: t("Hold Ctrl for the next key") }, { id: "^C", label: "^C", seq: "\x03", title: t("Interrupt") }] },
    {
      name: t("Arrows"),
      keys: [
        { id: t("Left"), label: { icon: "chevron-left" }, arrow: "D" },
        { id: t("Up"), label: { icon: "chevron-up" }, arrow: "A" },
        { id: t("Down"), label: { icon: "chevron-down" }, arrow: "B" },
        { id: t("Right"), label: { icon: "chevron-right" }, arrow: "C" },
      ],
    },
    { name: t("Enter"), keys: [{ id: t("Enter"), label: t("Enter"), seq: "\r", wide: true }] },
  ],
  [
    {
      name: t("Alt, Shift+Tab and new line"),
      keys: [
        { id: t("Alt"), label: t("Alt"), mod: "alt", title: t("Hold Alt for the next key") },
        { id: "Shift+Tab", label: "⇤", seq: "\x1b[Z", title: "Shift+Tab" },
        { id: t("Newline"), label: { icon: "corner-down-left" }, seq: "\x1b\r", title: "Newline without sending (Alt+Enter)" },
      ],
    },
    {
      name: t("Line and page"),
      keys: [
        { id: t("Home"), label: t("Home"), cur: "H" },
        { id: t("End"), label: t("End"), cur: "F" },
        { id: "PgUp", label: "PgUp", seq: "\x1b[5~" },
        { id: "PgDn", label: "PgDn", seq: "\x1b[6~" },
      ],
    },
    { name: t("Deleting"), keys: [{ id: t("Backspace"), label: "⌫", seq: "\x7f", title: t("Backspace") }, { id: t("Del"), label: t("Del"), seq: "\x1b[3~" }] },
    {
      name: t("Control characters"),
      keys: [
        { id: "^D", label: "^D", seq: "\x04" },
        { id: "^Z", label: "^Z", seq: "\x1a" },
        { id: "^L", label: "^L", seq: "\x0c", title: t("Clear screen") },
        { id: "^U", label: "^U", seq: "\x15", title: t("Clear line") },
        { id: "^R", label: "^R", seq: "\x12", title: t("Search history") },
        { id: "^A", label: "^A", seq: "\x01" },
        { id: "^E", label: "^E", seq: "\x05" },
      ],
    },
    { name: t("Find in the scrollback"), keys: [{ id: t("Find"), label: { icon: "search" }, find: true, title: t("Find in the scrollback") }] },
  ],
];

// edgeCue says which ends of a scrolling row hold more keys: "start", "end", both, or none when the row fits.
export function edgeCue(scrollLeft: number, scrollWidth: number, clientWidth: number): string {
  const sides: string[] = [];
  if (scrollLeft > 1) sides.push("start");
  if (scrollLeft + clientWidth < scrollWidth - 1) sides.push("end");
  return sides.join(" ");
}
