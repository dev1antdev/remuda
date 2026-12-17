// The pairing code's pure logic: the countdown shown beside it, and how a code ends by the server's word.

import type { CancelAnswer, PairingState } from "./api";

// countdown is the minutes and seconds left, "9:41", rounded up so "0:01" shows until the end; "0:00" at or past it
export function countdown(msLeft: number): string {
  const total = Math.max(0, Math.ceil(msLeft / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

// PairingOutcome is how a shown code ends: a device signed in with it, its time ran out, or it stopped working otherwise
export type PairingOutcome = { kind: "paired"; device: string } | { kind: "expired" } | { kind: "gone" };

// pairingOutcome is how the shown code ends by the server's word, or null while it still waits (or nothing came yet);
// the countdown never ends it
export function pairingOutcome(state: PairingState | null | undefined): PairingOutcome | null {
  if (!state) return null;
  switch (state.state) {
    case "used":
      return { kind: "paired", device: state.device ?? "" };
    case "expired":
      return { kind: "expired" };
    case "gone":
      return { kind: "gone" };
    default:
      return null;
  }
}

// afterCancel is how the shown code ends once Cancel is answered: cancelled, or — when a sign-in, the clock or
// something else came first — as pairingOutcome reads the answer, "gone" when that says nothing
export function afterCancel(answer: CancelAnswer): PairingOutcome | { kind: "cancelled" } {
  if (answer.cancelled) return { kind: "cancelled" };
  return pairingOutcome(answer) ?? { kind: "gone" };
}
