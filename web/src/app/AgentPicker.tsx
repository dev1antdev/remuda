// The compact header's agent picker, where the tab strip rests on a phone: two lines — the pane on screen by its logo
// and words (with the words where the pane differs from another tab, so two similar names stay apart) over the
// workspace's folder, and the machine before it on a remote one — and a menu of every tab and split pane of this
// workspace led by that place's full words, each row of it the tab's whole name — picking one opens it — with the
// actions the strip's + and × carry for the person, never for a viewer.

import { useSharing } from "@/features/roster/useSharing";
import { folderOf } from "@/features/roster/workspaces";
import { othersNeedYou, paneWordParts, pickerRows, STATUS_WORDS, tabFaces } from "@/features/roster/tabs";
import { basename } from "@/lib/text";
import { FolderIcon, Icon, Logo, Menu, type MenuItem } from "@/ui";
import type { Located } from "./current";
import { actions } from "./store";
import { askRenameTab, closeTabFlow, newAgentTab, newTerminal } from "./tabActions";
import { t } from "@/lib/i18n";

export default function AgentPicker({ current, viewOnly }: { current: Located; viewOnly: boolean }) {
  const { machine, session, tab, pane } = current;
  const share = useSharing();
  const masked = share.sessionHidden(machine.id, session);
  const folder = folderOf(session);
  const rows = pickerRows(session.tabs, pane, masked);
  const faceLabel = tabFaces(session.tabs, masked).get(tab.id)?.label ?? String(tab.number);
  const { head, tail } = paneWordParts(session.tabs, tab, pane, masked);
  const dot = othersNeedYou(session.tabs, pane);
  const remote = machine.id !== "local" ? `${share.machineLabel(machine)} ›` : "";
  const folderName = masked ? share.folderName(machine.id, folder, session.name) : session.name;
  const place = [remote, folderName].filter(Boolean).join(" ");
  const items: MenuItem[] = [
    { heading: place },
    ...rows.map(
      (r): MenuItem => ({
        label: r.label,
        logo: r.agent || undefined,
        icon: r.agent ? undefined : "terminal",
        hint: STATUS_WORDS[r.status],
        checked: r.on,
        onSelect: () => actions.selectPane(machine.id, r.paneId),
      }),
    ),
    ...(viewOnly
      ? []
      : [
          { sep: true } as MenuItem,
          { heading: t("New tab") } as MenuItem,
          { label: t("Terminal"), icon: "terminal" as const, hint: t("a shell in the workspace's folder"), onSelect: () => newTerminal(machine.id, session) },
          { label: t("Agent…"), icon: "sparkles" as const, hint: t("an agent in a new tab, its model and first prompt"), onSelect: () => newAgentTab(machine.id, session) },
          { sep: true } as MenuItem,
          { label: t("Rename tab {tab}…", { tab: faceLabel }), icon: "edit" as const, onSelect: () => askRenameTab(machine.id, tab) },
          { label: t("Close tab {tab}", { tab: faceLabel }), icon: "x" as const, danger: true, onSelect: () => closeTabFlow(machine, session, tab, masked, share.redact(session.name)) },
        ]),
  ];
  return (
    <Menu
      label={t("Tabs in this workspace")}
      align="start"
      items={items}
      trigger={
        <button type="button" className={`btn ghost agent-picker${dot ? " has-news" : ""}`}>
          <span className="picker-target">
            {pane.agent ? <Logo agent={pane.agent} /> : <Icon name="terminal" size={14} />}
            <span className="title-agent">
              <span className="title-agent-head">{head}</span>
              {tail !== "" && <span className="title-agent-tail">{tail}</span>}
            </span>
          </span>
          <span className="picker-place">
            {remote !== "" && <span className="title-machine">{remote}</span>}
            {masked ? (
              <FolderIcon name={share.folderName(machine.id, folder, session.name)} size={12} />
            ) : (
              <FolderIcon icon={session.icon} name={basename(folder) || session.name} size={12} />
            )}
            <span className="title-name">{folderName}</span>
          </span>
          {dot && <span className="sr-only">{t("another tab needs you")}</span>}
          <Icon name="chevron-down" size={12} />
        </button>
      }
    />
  );
}
