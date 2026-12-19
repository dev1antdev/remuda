// The inbox's pure rules: what "Mark all as read" and "Clear read…" act on, and which requests wear the waiting badge.

import type { Entry } from "./api";

// toMarkRead is the shown entries not read yet.
export function toMarkRead(shown: Entry[]): Entry[] {
  return shown.filter((entry) => entry.unread);
}

// toClear is the shown entries read — every one, pinned too: the server keeps a request its core says still waits.
export function toClear(shown: Entry[]): Entry[] {
  return shown.filter((entry) => !entry.unread);
}

// waitingBadges are the ids that wear "waiting for an answer" — the newest asking request of each pane, so an older,
// answered question of a pane asking again does not look waiting.
export function waitingBadges(entries: Entry[]): Set<number> {
  const newest = new Map<string, Entry>();
  for (const entry of entries) {
    if (entry.pending !== "asking" || !entry.pane) continue;
    const key = `${entry.machine}|${entry.pane}`;
    const held = newest.get(key);
    if (!held || entry.id > held.id) newest.set(key, entry);
  }
  return new Set([...newest.values()].map((entry) => entry.id));
}
