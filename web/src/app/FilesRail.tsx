// The inspector beside a pane's lenses: one contextual area in tabs — Agent (the files the agent touched this
// session), Project (the workspace's folder as a tree with git's marks) and Prompts (the conversation prompt by
// prompt, drawn into the inspector's slot by the chat that owns it). The tab is a pref of this device; a desk opens
// the rail and a screen 920 px and below a sheet (ui/Dialog) at a press, never saved; only the shown tab reads
// anything. The tab strip's Files button (a desk's switch for the rail) lives here too.

import { useId, useState } from "react";
import AgentFiles from "@/features/chat/AgentFiles";
import ProjectTree from "@/features/files/tree/ProjectTree";
import type { OpenFile } from "@/features/files/target";
import { t } from "@/lib/i18n";
import { basename } from "@/lib/text";
import { Dialog, Icon, PANELS, Resizer, Tip } from "@/ui";
import { inspectorTabs, sheetHolds, shownTab, type InspectorPlace } from "./inspector";
import { actions, app } from "./store";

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

const TAB_TITLE = { agent: "Agent", project: "Project", prompts: "Prompts" } as const;

export default function FilesRail({ place, chatShown, narrow, covered, onPromptsSlot, files }: {
  place: InspectorPlace;
  chatShown: boolean; // the chat is on screen: the Prompts tab may open
  narrow: boolean; // 920 px and below: the sheet, never the desk rail
  covered: boolean; // the sharing veil is over the pane
  onPromptsSlot: (el: HTMLElement | null) => void; // the body the chat draws the prompts list into
  files?: RailFiles;
}) {
  const open = app.use((s) => s.footprint);
  const sheet = app.use((s) => s.sheet);
  const asked = app.use((s) => s.inspectorTab);
  const headingId = useId();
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
    el.closest(".pane-area")?.querySelector<HTMLElement>(".files-toggle:not(.is-vacant), .viewer-bar .view-btn")?.focus();
    actions.closeInspector(false);
  };
  const head = (
    <div className="footprint-head">
      <h2 className="sr-only" id={headingId}>
        {tab === "prompts" ? t("Prompts") : t("Files")}
      </h2>
      <nav className="fv-tabs footprint-tabs" aria-label={t("Files and prompts")}>
        {tabs.map((entry) => (
          <button
            key={entry.tab}
            type="button"
            data-tab={entry.tab}
            className={tab === entry.tab ? "on" : ""}
            aria-pressed={tab === entry.tab}
            disabled={!entry.enabled}
            onClick={() => actions.setInspectorTab(entry.tab)}
          >
            {t(TAB_TITLE[entry.tab])}
          </button>
        ))}
      </nav>
      <span className="footprint-sub" title={subTitle}>
        {sub}
      </span>
      <Tip text={t("Close")}>
        <button type="button" className="icon-btn sm footprint-close" aria-label={t("Close")} onClick={(e) => closeAt(e.currentTarget)}>
          <Icon name="x" size={14} />
        </button>
      </Tip>
    </div>
  );
  const body =
    tab === "prompts" ? (
      <div className="inspector-prompts" ref={onPromptsSlot} />
    ) : !files ? null : tab === "agent" ? (
      <AgentFiles machineId={files.machineId} paneId={files.paneId} status={files.status} dir={files.dir} active onOpenFile={files.onOpenFile} onOpenInCode={files.onOpenInCode} onSummary={setSummary} />
    ) : (
      <ProjectTree machineId={files.machineId} paneId={files.paneId} dir={files.dir} active viewOnly={files.viewOnly} editor={files.editor} onOpenFile={files.onOpenFile} />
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
      <aside className="footprint" aria-label={tab === "prompts" ? t("Prompts") : t("Files")}>
        {head}
        {body}
      </aside>
    </>
  );
}

// FilesToggle is the tab strip's switch for the files rail at a desk; a shell's pane keeps its room unseen
export function FilesToggle({ vacant }: { vacant: boolean }) {
  const open = app.use((s) => s.footprint);
  return (
    <Tip text={t("The files the agent touched and the project's tree, beside the lens")}>
      <button
        type="button"
        className={`btn sm files-toggle${open ? " on" : ""}${vacant ? " is-vacant" : ""}`}
        aria-label={t("Files")}
        aria-pressed={open}
        aria-hidden={vacant || undefined}
        inert={vacant || undefined}
        onClick={actions.toggleFootprint}
      >
        <Icon name="folder" size={14} />
        <span>{t("Files")}</span>
      </button>
    </Tip>
  );
}
