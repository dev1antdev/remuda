// LensSwitch is the pane's four lenses; a shell has its terminal alone, so the switch keeps its room unseen and
// going from an agent's tab to a shell's moves nothing in the header. The keys walk the enabled lenses (← → round and
// round, Home and End to the ends) and only move the focus: ↵ or Space opens a lens, since an opened lens attaches a
// terminal or reads the server. In the split both shown lenses read as selected.
// At a desk it stands in the agent tabs row (PaneArea), under 920 px in the header: rendered in exactly one place.

import { useRef, type KeyboardEvent } from "react";
import { useMedia } from "@/lib/media";
import { isTouch } from "@/lib/prefs";
import { gitLensTip, isCheckout } from "@/features/git/checkout";
import type { Located } from "./current";
import { LENSES, lensPanelId, lensTabId, stepLens } from "./paneLens";
import { SPLIT_QUERY, shownLenses, splitOn } from "./split";
import { actions, app, type Lens } from "./store";
import { t } from "@/lib/i18n";

export default function LensSwitch({ lens, current, viewOnly }: { lens: Lens; current: Located; viewOnly: boolean }) {
  const vacant = !current.pane.agent;
  const list = useRef<HTMLElement>(null);
  const splitAsked = app.use((s) => s.split);
  const wide = useMedia(SPLIT_QUERY);
  const split = splitOn(splitAsked && !vacant, wide, isTouch, lens);
  const shown = shownLenses(lens, split);
  const changesOff = viewOnly || !(current.session.dir || current.pane.cwd);
  const gitOff = !isCheckout(current.session);
  const enabled = LENSES.filter((id) => (id === "changes" ? !changesOff : id === "git" ? !gitOff : true));
  const stop = enabled.includes(lens) ? lens : enabled[0];
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-lens]")?.dataset.lens as Lens | undefined;
    const next = stepLens(enabled, from ?? lens, e.key);
    if (!next) return;
    e.preventDefault();
    list.current?.querySelector<HTMLElement>(`#${lensTabId(next)}`)?.focus();
  };
  const tab = (id: Lens, label: string, extra?: { disabled?: boolean; title?: string; badge?: number }) => (
    <button
      type="button"
      id={lensTabId(id)}
      role="tab"
      data-lens={id}
      aria-selected={shown.includes(id)}
      aria-controls={lensPanelId(id)}
      tabIndex={id === stop ? 0 : -1}
      className={lens === id ? "on" : ""}
      disabled={extra?.disabled}
      title={extra?.title}
      onClick={() => actions.setLens(id)}
    >
      <span className="lens-word">{label}</span>
      {extra && "badge" in extra && (
        <span className={`lens-badge${extra.badge ? "" : " empty"}`} aria-hidden={extra.badge ? undefined : true}>
          {extra.badge || 0}
        </span>
      )}
    </button>
  );
  return (
    <nav
      ref={list}
      className={`lens-switch${vacant ? " is-vacant" : ""}`}
      role="tablist"
      aria-label={t("View")}
      aria-multiselectable={split || undefined}
      aria-hidden={vacant || undefined}
      inert={vacant || undefined}
      onKeyDown={onKeyDown}
    >
      {tab("chat", t("Chat"))}
      {tab("terminal", t("Terminal"))}
      {tab("changes", t("Changes"), {
        disabled: changesOff,
        title: viewOnly ? t("Viewing only") : t("What changed in this workspace's folder since you last looked"),
        badge: current.session.review?.fresh,
      })}
      {tab("git", t("Git"), { disabled: gitOff, title: gitLensTip(!gitOff) })}
    </nav>
  );
}
