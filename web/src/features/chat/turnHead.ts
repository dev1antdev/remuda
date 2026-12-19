// The pure words of a turn's head: who spoke, what the answer spent, the tooltip that explains the figures, and the
// rows of its ⋯ menu. TurnView draws them.

import type { MenuItem } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";
import { t } from "@/lib/i18n";
import { spent } from "@/lib/time";
import { tok, tokFine, usd } from "@/features/usage/format";
import type { Turn } from "./api";

// speakerName is who the answer comes from: the vendor's own name, the agent's own word when it is not one the page
// knows, or "Agent" for a transcript with no agent beside it
export function speakerName(agent?: string): string {
  return agent ? (VENDOR_NAME[agent] ?? agent) : t("Agent");
}

// turnFigures is what the answer spent, in words: how long it took, the tokens it wrote (↓, as the CLI counts them),
// the tokens it used in all, and what it cost at API prices; nothing while the turn is under way, when the progress
// line carries those figures instead
export function turnFigures(turn: Turn, live: boolean): string[] {
  if (live) return [];
  return [turn.took ? spent(turn.took) : "", turn.output ? `↓ ${tokFine(turn.output)}` : "", turn.tokens ? t("{n} tokens", { n: tok(turn.tokens) }) : "", turn.cost ? usd(turn.cost) : ""].filter(Boolean);
}

// turnTitle explains the head's figures on hover, and the red words when the turn's calls went wrong
export function turnTitle(turn: Turn, explainsCalls: boolean): string {
  return `${turn.model ? `${turn.model} · ` : ""}${t("from your prompt to the end of this answer; ↓ the tokens it wrote, as the CLI counts them; the tokens of its API responses, cache included, at API prices — on a subscription a measure, not a bill")}${explainsCalls ? t("; a repeated call is one whose tool and input match an earlier call of this answer exactly, and a failed call that passed when run again unchanged counts as fixed on retry") : ""}`;
}

export type TurnMenu = {
  turn: Turn;
  text: string; // an answer's words, what Forward to another agent… sends
  pinned: boolean;
  onForward?: (text: string) => void;
  onLink?: (turn: Turn) => void;
  onPin?: (turn: Turn) => void;
  undo?: string; // the kept turn of the folder this answer is, which Undo this turn… opens on
  onUndo?: (turn: string) => void;
};

// turnMenuItems is the rows of the turn's ⋯ menu, in words: forward an answer's text, copy a link, pin (a checkbox row
// with its state), undo an answer's kept turn — each only where the turn has it; an empty list draws no menu
export function turnMenuItems({ turn, text, pinned, onForward, onLink, onPin, undo, onUndo }: TurnMenu): MenuItem[] {
  const items: MenuItem[] = [];
  if (turn.role === "assistant" && onForward && text) items.push({ id: "forward", icon: "send", label: t("Forward to another agent…"), onSelect: () => onForward(text) });
  if (onLink && turn.ids?.length) items.push({ id: "link", icon: "link", label: t("Copy link to this turn"), onSelect: () => onLink(turn) });
  if (onPin && turn.ids?.length) items.push({ id: "pin", label: t("Pin this turn"), checked: pinned, onSelect: () => onPin(turn) });
  if (turn.role === "assistant" && undo && onUndo) {
    if (items.length) items.push({ sep: true });
    items.push({ id: "undo", icon: "undo", label: t("Undo this turn…"), onSelect: () => onUndo(undo) });
  }
  return items;
}
