// Full screen for a lens: the header, the sidebar and the files rail go, the tab strip stays with its tools, and the
// browser's own full screen is asked for where it exists. The chord toggles it from anywhere, the terminal and the
// composer included (escape.ts), and in full screen FullTools holds the exit and the quiet count of the other agents
// that need the person — in the tab strip's tools slot where the strip is drawn, in a row of its own elsewhere.

import { useEffect, useRef } from "react";
import { DEFAULT_RADAR, type RadarPrefs } from "@/features/roster/radar";
import { AgentShape } from "@/features/roster/marks";
import { useRoster } from "@/features/roster/useRoster";
import { isMac, usePref } from "@/lib/prefs";
import { Icon, Tip } from "@/ui";
import { badgeOf, type Need } from "./badge";
import type { Located } from "./current";
import { escapeIsFree, fullKeyTakes, fullKeyWords, isFullKey, overlayOpen, type FullKeyPress } from "./escape";
import { useNextNeedingMe } from "./next";
import { actions, app } from "./store";
import { t, tn } from "@/lib/i18n";

export function enterFull(): void {
  actions.setFull(true);
  const root = document.documentElement;
  if (!document.fullscreenElement && root.requestFullscreen) root.requestFullscreen().catch(() => {});
}

export function leaveFull(): void {
  actions.setFull(false);
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
}

// useFullKeys toggles full screen on the chord — ⌘⇧↵ on a Mac, Ctrl+Shift+↵ elsewhere, caught before the terminal and
// the composer and always consumed — where nothing else holds the page, and when full screen is on it leaves on an Esc
// nothing else took (escape.ts) and when the browser's own full screen ends. canEnter is whether entering would show
// anything: the Agents mode over a pane on screen, no transcript viewer.
export function useFullKeys(canEnter: boolean): void {
  const full = app.use((s) => s.full);
  const allowed = useRef(canEnter);
  allowed.current = canEnter;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const press: FullKeyPress = { code: e.code, key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, isComposing: e.isComposing, target: e.target as Element | null };
      if (!isFullKey(press, isMac)) return;
      e.preventDefault();
      e.stopPropagation();
      const s = app.get();
      if (!fullKeyTakes(press, overlayOpen(s), isMac)) return;
      if (s.full) leaveFull();
      else if (allowed.current) enterFull();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (!escapeIsFree({ key: e.key, defaultPrevented: e.defaultPrevented, target: e.target as Element | null }, overlayOpen(app.get()))) return;
      leaveFull();
    };
    const onChange = () => {
      if (!document.fullscreenElement) actions.setFull(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, [full]);
}

const SHAPE: Record<Need, "asking" | "note" | "done"> = { question: "asking", note: "note", done: "done" };

// othersWords is the quiet count of the other agents that need the person, no names in it
const othersWords = (n: number): string => tn(n, "{n} other agent needs you", "{n} other agents need you");

// FullTools is full screen's own controls: the quiet count of the other agents that need the person — the mark of the
// most pressing need and the count, never a name; pressed, it opens the next one as Alt+N does, staying in full
// screen — and the button that leaves. current is the pane on screen, left out of the count; null counts them all.
export function FullTools({ current }: { current: Located | null }) {
  const { machines } = useRoster();
  const [radar] = usePref<RadarPrefs>("radar", DEFAULT_RADAR);
  const goNext = useNextNeedingMe();
  const badge = badgeOf(machines, radar, Date.now(), current ? { machineId: current.machine.id, paneId: current.pane.id } : null);
  const needs = badge.count > 0;
  const words = needs ? `${othersWords(badge.count)} — ${t("press, or Alt+N, opens the next")}` : "";
  const needsButton = (
    <button
      type="button"
      className={`btn sm full-needs${needs ? "" : " is-vacant"}`}
      aria-label={needs ? words : undefined}
      aria-hidden={needs ? undefined : true}
      tabIndex={needs ? undefined : -1}
      inert={needs ? undefined : true}
      onClick={goNext}
    >
      <AgentShape shape={SHAPE[badge.need ?? "done"]} step={0} compact />
      <span className="full-needs-count">{badge.count}</span>
    </button>
  );
  return (
    <div className="full-tools">
      {needs ? <Tip text={words}>{needsButton}</Tip> : needsButton}
      <span className="sr-only" role="status" aria-live="polite">
        {needs ? othersWords(badge.count) : ""}
      </span>
      <Tip text={`${t("Leave full screen")} · ${fullKeyWords(isMac)}`}>
        <button type="button" className="btn sm full-leave" aria-label={t("Leave full screen")} onClick={leaveFull}>
          <Icon name="minimize" size={14} />
          <span className="full-leave-words">{t("Leave full screen")}</span>
        </button>
      </Tip>
    </div>
  );
}
