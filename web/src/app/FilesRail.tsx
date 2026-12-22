// The inspector beside a pane's lenses, the details panel: one contextual area in tabs — Overview (what the agent's
// workspace is on), Agent (the files the agent touched this session), Project (the workspace's folder as a tree with
// git's marks) and Prompts (the conversation prompt by prompt, drawn into the inspector's slot by the chat that owns
// it). The tab is a pref of this device; a desk opens the rail by its own rule or the person's choice and a screen
// 920 px and below a sheet (ui/Dialog) at a press, never saved; only the shown tab reads anything. The header's
// panel toggle (a desk's switch for the rail) lives here too.

import { useId, useRef, useState, type KeyboardEvent } from "react";
import AgentFiles from "@/features/chat/AgentFiles";
import ProjectTree from "@/features/files/tree/ProjectTree";
import type { OpenFile } from "@/features/files/target";
import type { Machine, Pane, Session } from "@/features/roster/api";
import { t } from "@/lib/i18n";
import { basename } from "@/lib/text";
import { Dialog, Icon, PANELS, Resizer, Tip } from "@/ui";
import { inspectorTabs, sheetHolds, shownTab, stepTab, type InspectorPlace, type InspectorTab } from "./inspector";
import Overview from "./Overview";
import { actions, app } from "./store";
import { useRailOpen } from "./useRail";

// the files the inspector's Agent and Project tabs read: a pane's; absent for a transcript on its own
type RailFiles = {
  machineId: string;
  paneId: string;
  status: string;
  dir: string;
  viewOnly: boolean;
  editor: boolean; // the machine has the Code mode's editor
  onOpenFile: OpenFile;
  onOpenInCode?: (path: string) => void;
};

// the workspace the Overview reads: a pane's; absent for a transcript on its own
type RailPane = { machine: Machine; session: Session; pane: Pane };

const TAB_TITLE = { overview: "Overview", agent: "Agent", project: "Project", prompts: "Prompts" } as const;

export default function FilesRail({ place, chatShown, narrow, covered, onPromptsSlot, files, overview }: {
  place: InspectorPlace;
  chatShown: boolean; // the chat is on screen: the Prompts tab may open
  narrow: boolean; // 920 px and below: the sheet, never the desk rail
  covered: boolean; // the sharing veil is over the pane
  onPromptsSlot: (el: HTMLElement | null) => void; // the body the chat draws the prompts list into
  files?: RailFiles;
  overview?: RailPane;
}) {
  const open = useRailOpen(place === "pane");
  const sheet = app.use((s) => s.sheet);
  const asked = app.use((s) => s.inspectorTab);
  const headingId = useId();
  const panelId = useId();
  const tabList = useRef<HTMLElement>(null);
  const [summary, setSummary] = useState("…");
  const tabs = inspectorTabs(place, chatShown);
  const tab = shownTab(asked, tabs);
  if (!tab) return null;
  // the sheet never closes itself here: FilesRail is not mounted for a shell pane or with no pane, so PaneArea closes
  // a sheet that can no longer show
  const asSheet = sheet && sheetHolds(narrow, place, covered, tab);
  if (!asSheet && (narrow || !open)) return null;
  const sub = tab === "project" && files ? basename(files.dir) : tab === "agent" ? summary : "";
  const subTitle = tab === "project" && files ? files.dir : tab === "agent" ? summary : undefined;
  // the desk's cross returns the focus to the pane's persistent control outside the aside before the rail unmounts
  const closeAt = (el: HTMLElement) => {
    if (asSheet) return actions.closeInspector(true);
    document.querySelector<HTMLElement>(".panel-toggle:not(.is-vacant), .pane-area .viewer-bar .view-btn")?.focus();
    actions.closeInspector(false);
  };
  const onTabKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]")?.dataset.tab as InspectorTab | undefined;
    const next = stepTab(tabs, from ?? tab, e.key);
    if (!next) return;
    e.preventDefault();
    tabList.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };
  const head = (
    <div className="footprint-head">
      <h2 className="sr-only" id={headingId}>
        {tab === "prompts" ? t("Prompts") : tab === "overview" ? t("Details") : t("Files")}
      </h2>
      <nav ref={tabList} className="fv-tabs footprint-tabs" role="tablist" aria-label={t("Details, files and prompts")} onKeyDown={onTabKey}>
        {tabs.map((entry) => (
          <button
            key={entry.tab}
            type="button"
            role="tab"
            id={`${panelId}-${entry.tab}`}
            data-tab={entry.tab}
            className={tab === entry.tab ? "on" : ""}
            aria-selected={tab === entry.tab}
            aria-controls={panelId}
            tabIndex={tab === entry.tab ? 0 : -1}
            disabled={!entry.enabled}
            onClick={() => actions.setInspectorTab(entry.tab)}
          >
            {t(TAB_TITLE[entry.tab])}
          </button>
        ))}
      </nav>
      <Tip text={t("Close")}>
        <button type="button" className="icon-btn sm footprint-close" aria-label={t("Close")} onClick={(e) => closeAt(e.currentTarget)}>
          <Icon name="x" size={14} />
        </button>
      </Tip>
    </div>
  );
  const content =
    tab === "prompts" ? (
      <div className="inspector-prompts" ref={onPromptsSlot} />
    ) : tab === "overview" ? (
      overview && (
        <div className="footprint-overview">
          <Overview machine={overview.machine} session={overview.session} pane={overview.pane} viewOnly={files?.viewOnly ?? true} hidden={covered} />
        </div>
      )
    ) : !files ? null : tab === "agent" ? (
      <AgentFiles machineId={files.machineId} paneId={files.paneId} status={files.status} dir={files.dir} active onOpenFile={files.onOpenFile} onOpenInCode={files.onOpenInCode} onSummary={setSummary} />
    ) : (
      <ProjectTree machineId={files.machineId} paneId={files.paneId} dir={files.dir} active viewOnly={files.viewOnly} editor={files.editor} onOpenFile={files.onOpenFile} />
    );
  const body = (
    <div className="footprint-panel" id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${tab}`}>
      {sub && (
        <div className="footprint-sub" title={subTitle}>
          {sub}
        </div>
      )}
      {content}
    </div>
  );
  if (asSheet) {
    return (
      <Dialog className="inspector-sheet" labelledBy={headingId} onClose={() => actions.closeInspector(true)}>
        <div className="footprint is-sheet">
          {head}
          {body}
        </div>
      </Dialog>
    );
  }
  return (
    <>
      <Resizer spec={PANELS.rail} edge="left" label={t("Files rail width")} />
      <aside className="footprint" aria-label={tab === "prompts" ? t("Prompts") : tab === "overview" ? t("Details") : t("Files")}>
        {head}
        {body}
      </aside>
    </>
  );
}

// PanelToggle is the header's switch for the details panel at a desk; a shell's pane keeps its room unseen
export function PanelToggle({ hasAgent }: { hasAgent: boolean }) {
  const open = useRailOpen(hasAgent);
  const vacant = !hasAgent;
  return (
    <Tip text={t("What this agent is on, its files and its prompts, beside the lens")}>
      <button
        type="button"
        className={`icon-btn bell panel-toggle${open && !vacant ? " on" : ""}${vacant ? " is-vacant" : ""}`}
        aria-label={t("Details")}
        aria-pressed={open && !vacant}
        aria-hidden={vacant || undefined}
        inert={vacant || undefined}
        onClick={() => actions.toggleFootprint(open)}
      >
        <Icon name="panel-right" size={18} />
      </button>
    </Tip>
  );
}
