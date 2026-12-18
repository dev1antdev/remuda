// The header at a desk: [title — project / branch, takes the slack][sharing][usage pill][activity][search], the lens
// switch standing in the agent tabs row; under 920 px (NARROW_QUERY) [title · pane words][usage pill + lens switch]
// [activity][search]; on the compact layout (COMPACT_QUERY) two rows — [burger][agent picker][sharing][activity]
// [⋯ tools] and [usage pill][lens switch], the tab strip's controls in the picker and the tools menu there.
// Nothing in it moves when state changes: the usage group is anchored right and the pill grows into the title's slack.

import { COMPACT_QUERY, NARROW_QUERY, useMedia } from "@/lib/media";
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
import { FolderIcon, Icon, Tip } from "@/ui";
import AgentPicker from "./AgentPicker";
import LensSwitch from "./LensSwitch";
import ToolsMenu from "./ToolsMenu";
import type { Located } from "./current";
import { lensOn } from "./paneLens";
import { SharingChip } from "./SharingChip";
import { actions, app } from "./store";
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
  const narrow = useMedia(NARROW_QUERY);
  const inHeader = narrow || compact;
  const branch = current && !share.sessionHidden(current.machine.id, current.session) ? current.session.branch : undefined;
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
            {narrow ? (
              <span className="title-agent"> · {paneWords(current.session.tabs, current.tab, current.pane, share.sessionHidden(current.machine.id, current.session))}</span>
            ) : (
              branch && (
                <span className="title-branch">
                  <span aria-hidden="true">/</span>
                  <Icon name="git-branch" size={14} />
                  <span className="sr-only">{t("branch")}</span>
                  <span className="title-branch-name">{branch}</span>
                </span>
              )
            )}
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
          {inHeader && <LensSwitch lens={lens} current={current} viewOnly={viewOnly} />}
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
