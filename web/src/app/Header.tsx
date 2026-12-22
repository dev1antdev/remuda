// The header at a desk: [tile][title over "Agent · project / branch · machine", takes the slack][sharing][usage pill]
// [activity][details toggle], the lens switch standing in the agent tabs row; under 920 px (NARROW_QUERY) [title · pane words][usage pill + lens switch]
// [activity][search]; on the compact layout (COMPACT_QUERY) two rows — [burger][agent picker][sharing][activity]
// [⋯ tools] and [usage pill][lens switch], the tab strip's controls in the picker and the tools menu there.
// The usage pill is there for every agent pane: its number and bar wear the context's own tone, a separate marker
// carries a limit or budget at 80 % or more, and a press opens the usage summary (features/usage/UsagePill).
// Nothing in it moves when state changes: the usage group is anchored right and the pill grows into the title's slack.

import { COMPACT_QUERY, NARROW_QUERY, useMedia } from "@/lib/media";
import { usePref } from "@/lib/prefs";
import { basename } from "@/lib/text";
import { speakerName } from "@/features/chat/turnHead";
import { DEFAULT_RADAR, rowLabel, type RadarPrefs } from "@/features/roster/radar";
import { machineLabel } from "@/features/roster/options";
import { useRoster } from "@/features/roster/useRoster";
import { folderOf } from "@/features/roster/workspaces";
import { paneWords } from "@/features/roster/tabs";
import { useSharing } from "@/features/roster/useSharing";
import UsagePill from "@/features/usage/UsagePill";
import { FolderIcon, Icon, Logo, Tip } from "@/ui";
import AgentPicker from "./AgentPicker";
import { PanelToggle } from "./FilesRail";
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
  const [radar] = usePref<RadarPrefs>("radar", DEFAULT_RADAR);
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
        ) : current && !narrow ? (
          <DeskTitle current={current} several={machines.length > 1} branch={branch} masked={share.sessionHidden(current.machine.id, current.session)} prefs={radar} />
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
          {current.pane.agent && <UsagePill current={current} budgets={budgets} viewOnly={viewOnly} />}
          {inHeader && <LensSwitch lens={lens} current={current} viewOnly={viewOnly} />}
        </div>
      )}
      <Tip text={t("What happened across the agents while you were away")}>
        <button type="button" className={`icon-btn bell${news ? " has-news" : ""}`} aria-label={t("Activity")} onClick={() => actions.togglePanel("activity")}>
          <Icon name="bell" size={18} />
        </button>
      </Tip>
      {mode === "herdr" && !inHeader && !viewer && current && <PanelToggle hasAgent={!!current.pane.agent} />}
      {compact && <ToolsMenu current={current} />}
    </header>
  );
}

// DeskTitle is the header's title at a desk: the agent's tile, the pane's own words over one dim line — the agent, the
// project and its branch, the machine while the roster has several
function DeskTitle({ current, several, branch, masked, prefs }: { current: Located; several: boolean; branch?: string; masked: boolean; prefs: RadarPrefs }) {
  const share = useSharing();
  const { machine, session, tab, pane } = current;
  const vendor = pane.agent ? speakerName(pane.agent) : "";
  const words = masked ? vendor || t("terminal") : pane.agent ? rowLabel(pane, tab, session.name, prefs) : session.name;
  const project = masked ? share.folderName(machine.id, folderOf(session), session.name) : session.name;
  return (
    <>
      <span className="herd-tile title-tile" aria-hidden="true">
        {pane.agent ? <Logo agent={pane.agent} /> : <Icon name="terminal" size={14} />}
      </span>
      <span className="title-text">
        <span className="title-pane">{words}</span>
        <span className="title-sub">
          {vendor && <span className="title-agent-name">{vendor}</span>}
          <FolderIcon icon={masked ? undefined : session.icon} name={masked ? project : basename(folderOf(session)) || session.name} />
          <span className="title-name">{project}</span>
          {branch && (
            <span className="title-branch">
              <span aria-hidden="true">/</span>
              <Icon name="git-branch" size={14} />
              <span className="sr-only">{t("branch")}</span>
              <span className="title-branch-name">{branch}</span>
            </span>
          )}
          {several && <span className="title-machine">{share.machineLabel(machine)}</span>}
        </span>
      </span>
    </>
  );
}
