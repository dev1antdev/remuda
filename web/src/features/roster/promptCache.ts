// An idle Claude agent's estimated prompt cache time left: how long the newest cache entry its last response wrote still
// lives, and the chip's words.

import type { Pane, PaneUsage } from "./api";
import { t } from "@/lib/i18n";
import { spent, whenShort } from "@/lib/time";

export const CACHE_WARN_MS = 5 * 60_000;

// cacheLeft is how long an idle agent's prompt cache still lives by the estimate, in ms; null when nothing is shown
export function cacheLeft(pane: Pane, now: number): number | null {
  const state = pane.radar?.state;
  if (state !== "done" && state !== "idle") return null;
  const usage = pane.usage;
  if (!usage || !(usage.cache_at && usage.cache_at > 0) || !(usage.cache_ttl && usage.cache_ttl > 0)) return null;
  const left = usage.cache_at + usage.cache_ttl * 1000 - now;
  return left > 0 ? left : null;
}

// cacheWords is the chip's text: "~48m", or "<1m" under a minute
export function cacheWords(left: number): string {
  return left < 60_000 ? t("<1m") : t("~{n}m", { n: Math.floor(left / 60_000) });
}

// cacheTone is the chip's tone class: amber in its last five minutes
export function cacheTone(left: number): "" | " is-amber" {
  return left <= CACHE_WARN_MS ? " is-amber" : "";
}

// cacheTip is the chip's tooltip, three lines: that it is an estimate, what it rests on, that a prompt after it may cost more
export function cacheTip(usage: PaneUsage, left: number): string {
  return [
    left < 60_000
      ? t("Prompt cache: less than a minute left — an estimate")
      : t("Prompt cache: about {left} left — an estimate", { left: t("{n} min", { n: Math.floor(left / 60_000) }) }),
    t("Its newest entry lives {ttl} from the last request, sent at {time}", { ttl: spent(usage.cache_ttl ?? 0), time: whenShort(usage.cache_at ?? 0) }),
    t("A prompt after that may have to write part or all of the conversation to the cache again, which costs more"),
  ].join("\n");
}
