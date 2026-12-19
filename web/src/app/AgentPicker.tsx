// The compact header's agent picker, where the tab strip rests on a phone: the workspace's name and the words of the
// pane on screen, and a menu of every tab and split pane of this workspace — picking one opens it — with the actions
// the strip's + and × carry for the person, never for a viewer.

import { useSharing } from "@/features/roster/useSharing";
import { folderOf } from "@/features/roster/workspaces";
import { othersNeedYou, paneWords, pickerRows, STATUS_WORDS, tabFaces } from "@/features/roster/tabs";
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
  const dot = othersNeedYou(session.tabs, pane);
  const items: MenuItem[] = [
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
          {machine.id !== "local" && <span className="title-machine">{share.machineLabel(machine)} ›</span>}
          {masked ? (
            <>
              <FolderIcon name={share.folderName(machine.id, folder, session.name)} />
              <span className="title-name">{share.folderName(machine.id, folder, session.name)}</span>
            </>
          ) : (
            <>
              <FolderIcon icon={session.icon} name={basename(folder) || session.name} />
              <span className="title-name">{session.name}</span>
            </>
          )}
          <span className="title-sep" aria-hidden="true">/</span>
          {pane.agent ? <Logo agent={pane.agent} /> : <Icon name="terminal" size={14} />}
          <span className="title-agent">{paneWords(session.tabs, tab, pane, masked)}</span>
          {dot && <span className="sr-only">{t("another tab needs you")}</span>}
          <Icon name="chevron-down" size={12} />
        </button>
      }
    />
  );
}
