// The header: [burger][title — takes the slack][usage pill][lens switch][activity][search], and on the compact
// layout (COMPACT_QUERY) two rows — [burger][agent picker][sharing][activity][⋯ tools] and [usage pill][lens switch];
// the tab strip's controls live in the picker and the tools menu there. Nothing in it moves when state changes.

import { useRef, type KeyboardEvent } from "react";
import { COMPACT_QUERY, useMedia } from "@/lib/media";
import { isTouch } from "@/lib/prefs";
import { basename, plural } from "@/lib/text";
import { machineLabel } from "@/features/roster/options";
import { useRoster } from "@/features/roster/useRoster";
import { folderOf } from "@/features/roster/workspaces";
import { paneWords } from "@/features/roster/tabs";
import { useSharing } from "@/features/roster/useSharing";
import { budgetTone, budgetWords, budgetsFor, graver, ratio, tightest, toneClass, type BudgetTone } from "@/features/usage/budgets";
import { fillClass, tokFine, usd } from "@/features/usage/format";
import { gravest, limitLine, machineWindows } from "@/features/usage/limits";
import type { LimitWindow } from "@/features/roster/api";
import { gitLensTip, isCheckout } from "@/features/git/checkout";
import { FolderIcon, Icon, Tip } from "@/ui";
import AgentPicker from "./AgentPicker";
import ToolsMenu from "./ToolsMenu";
import type { Located } from "./current";
import { LENSES, lensOn, lensPanelId, lensTabId, stepLens } from "./paneLens";
import { SharingChip } from "./SharingChip";
import { SPLIT_QUERY, shownLenses, splitOn } from "./split";
import { actions, app, type Lens } from "./store";
import { t } from "@/lib/i18n";

export default function Header({ current }: { current: Located | null }) {
  const { machines, budgets, viewOnly, unread } = useRoster();
  const news = (unread ?? 0) > 0;
  const mode = app.use((s) => s.mode);
  const lens = lensOn(app.use((s) => s.lens), current?.pane.agent ?? "");
  const drawer = app.use((s) => s.drawer);
  const share = useSharing();
  const viewer = app.use((s) => s.viewer);
  const compact = useMedia(COMPACT_QUERY);
  return (
    <header className="topbar">
      <Tip text={t("The machines and their agents")}>
        <button type="button" className="burger icon-btn" onClick={actions.toggleDrawer} aria-label={t("Machines")} aria-expanded={drawer}>
          <Icon name="menu" size={18} />
        </button>
      </Tip>
      <span className="title">
        {mode !== "herdr" ? null : viewer ? (
          <>
            {viewer.machine !== "local" && <span className="title-machine">{share.redact(machineLabel(machines, viewer.machine))} ›</span>}
            <span className="title-name">{share.redact(basename(viewer.dir))}</span>
            <span className="title-agent"> {t("· transcript")}</span>
          </>
        ) : compact && current ? (
          <AgentPicker current={current} viewOnly={viewOnly} />
        ) : current ? (
          <>
            {current.machine.id !== "local" && <span className="title-machine">{share.machineLabel(current.machine)} ›</span>}
            {share.sessionHidden(current.machine.id, current.session) ? (
              <>
                <FolderIcon name={share.folderName(current.machine.id, folderOf(current.session), current.session.name)} />
                <span className="title-name">{share.folderName(current.machine.id, folderOf(current.session), current.session.name)}</span>
              </>
            ) : (
              <>
                <FolderIcon icon={current.session.icon} name={basename(folderOf(current.session)) || current.session.name} />
                <span className="title-name">{current.session.name}</span>
              </>
            )}
            <span className="title-agent"> · {paneWords(current.session.tabs, current.tab, current.pane, share.sessionHidden(current.machine.id, current.session))}</span>
          </>
        ) : (
          "remuda"
        )}
        {viewOnly && <span className="badge quiet viewonly-badge">{t("Viewing only")}</span>}
      </span>
      <SharingChip />
      {mode === "herdr" && current && !viewer && (
        <div className="lenses">
          {current.pane.usage && current.pane.usage.window > 0 && <UsagePill usage={current.pane.usage} budget={tightest(budgetsFor(budgets, current.machine.id, current.session.dir || current.pane.cwd))} limits={machineWindows(current.machine, Date.now())} />}
          <LensSwitch lens={lens} current={current} viewOnly={viewOnly} />
        </div>
      )}
      <Tip text={t("What happened across the agents while you were away")}>
        <button type="button" className={`icon-btn bell${news ? " has-news" : ""}`} aria-label={t("Activity")} onClick={() => actions.togglePanel("activity")}>
          <Icon name="bell" size={18} />
        </button>
      </Tip>
      {!viewOnly && !compact && <Tip text={t("Search every conversation on every machine (⌘K / Ctrl+K has it too)")}>
        <button type="button" className="icon-btn bell" aria-label={t("Search")} onClick={() => actions.openSearch()}>
          <Icon name="search" size={18} />
        </button>
      </Tip>}
      {compact && <ToolsMenu current={current} />}
    </header>
  );
}

// UsagePill: the context's fill and the session's cost; the budget furthest along and the fullest plan limit lend
// their tone when that is graver, and their lines join the tooltip — the pill's width never changes with them.
function UsagePill({ usage, budget, limits }: { usage: NonNullable<Located["pane"]["usage"]>; budget: ReturnType<typeof tightest>; limits: LimitWindow[] }) {
  const fill = usage.context / usage.window;
  const percent = Math.round(100 * fill);
  const contextTone: BudgetTone = fill >= 0.9 ? "red" : fill >= 0.7 ? "amber" : "";
  const tone = graver(budget ? graver(contextTone, budgetTone(ratio(budget))) : contextTone, gravest(limits));
  const cls = budget || limits.length ? toneClass(tone) : fillClass(fill);
  const planWords = limits.map((w) => limitLine(w, Date.now())).join("; ");
  const told = t("{model}: context {used} of {window} ({pct}%) · {responses} · {cost} API-equivalent so far.", { model: usage.name, used: tokFine(usage.context), window: tokFine(usage.window), pct: percent, responses: plural(usage.turns, "response"), cost: usd(usage.cost) });
  return (
    <button
      type="button"
      className={`usage-pill${cls}`}
      title={`${told}${budget ? ` ${t("Budget: {words}.", { words: budgetWords(budget) })}` : ""}${planWords ? ` ${t("Plan: {words}.", { words: planWords })}` : ""} ${t("Click for the usage report.")}`}
      onClick={() => actions.openDialog({ kind: "settings", section: "usage" })}
    >
      <span className="usage-pill-bar">
        <span style={{ width: `${Math.min(100, 100 * fill)}%` }} />
      </span>
      {percent}%<span className="usage-pill-cost"> · {usd(usage.cost)}</span>
    </button>
  );
}

// LensSwitch is the pane's four lenses; a shell has its terminal alone, so the switch keeps its room unseen and
// going from an agent's tab to a shell's moves nothing in the header. The keys walk the enabled lenses (← → round and
// round, Home and End to the ends) and only move the focus: ↵ or Space opens a lens, since an opened lens attaches a
// terminal or reads the server. In the split both shown lenses read as selected.
function LensSwitch({ lens, current, viewOnly }: { lens: Lens; current: Located; viewOnly: boolean }) {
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
      {label}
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
