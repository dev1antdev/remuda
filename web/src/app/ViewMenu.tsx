// The View menu in the tab strip's tools slot: what the lens on screen can show or hide, in words — its own rows first
// (the chat's timeline, recap and export; the terminal's shared size and width, then this view's whole-lines fit,
// text size, selection and key bar), then the page's:
// the split, the status bar, full screen and the screen-sharing mode. The files inspector opens through the Files
// button beside it at a desk (or the palette's command); under 920 px its Files… row opens the sheet. One labelled
// button where a row of icons stood.

import { Icon, Menu, type MenuItem } from "@/ui";
import { NARROW_QUERY, useMedia } from "@/lib/media";
import { isMac, isTouch } from "@/lib/prefs";
import { toggleSharing, useSharing } from "@/features/roster/useSharing";
import { SHARING_KEY_NAME } from "./sharingKey";
import { enterFull, leaveFull } from "./full";
import { fullKeyWords } from "./escape";
import { SPLIT_QUERY, canSplit } from "./split";
import { toggleStatusBar, useStatusBarPrefs, useStatusBarScreen } from "@/features/statusbar/prefs";
import { actions, app } from "./store";
import { t } from "@/lib/i18n";

// usePageRows is the page's rows of the View menu (the compact header's tools menu takes them too): the shell's own
// rows, the status bar, full screen and the screen-sharing mode
export function usePageRows(shell: boolean): MenuItem[] {
  const full = app.use((s) => s.full);
  const split = app.use((s) => s.split);
  const may = canSplit(useMedia(SPLIT_QUERY), isTouch);
  const narrow = useMedia(NARROW_QUERY);
  const sharing = useSharing().on;
  const [statusBar] = useStatusBarPrefs();
  const desk = useStatusBarScreen();
  // under 920 px there is no Files button: a row opens the inspector's sheet; a shell has no inspector
  const filesRows: MenuItem[] = narrow && !shell ? [{ label: t("Files…"), icon: "folder", hint: t("the files the agent touched and the project's tree, in a sheet"), onSelect: () => actions.openInspector("files", true) }] : [];
  // a shell has its terminal alone: no chat to put beside it
  const agentRows: MenuItem[] = shell
    ? []
    : [{ label: t("Chat beside the terminal"), icon: "columns", hint: may ? t("the chat on the left, the terminal on the right, a draggable edge between; the lens switch picks the side the tools serve") : t("needs a screen at least 1180 px wide and a mouse"), checked: split && may, disabled: !may, onSelect: actions.toggleSplit }];
  return [
    ...filesRows,
    ...agentRows,
    { label: t("Status bar"), icon: "activity", hint: desk ? t("the plan limits, the pane's branch, its machine's load and ports along the foot of the page") : t("on a screen wider than a phone's, with a mouse"), checked: statusBar.on && desk, disabled: !desk, onSelect: toggleStatusBar },
    { label: t("Full screen"), icon: "maximize", hint: t("the lens takes the whole screen; {key} or Esc brings the page back", { key: fullKeyWords(isMac) }), shortcut: fullKeyWords(isMac), checked: full, onSelect: full ? leaveFull : enterFull },
    { label: t("Screen-sharing mode"), icon: "eye-off", hint: t("the folders and machines you marked, or everything, read as neutral names, their panes covered"), shortcut: SHARING_KEY_NAME, checked: sharing, onSelect: toggleSharing },
  ];
}

// sharingRow is the screen-sharing mode's own row, the one page row a viewer keeps
export const sharingRow = (rows: MenuItem[]): MenuItem | undefined => rows.find((r) => "shortcut" in r && r.shortcut === SHARING_KEY_NAME);

export default function ViewMenu({ items, shell = false, page = true }: { items: MenuItem[]; shell?: boolean; page?: boolean }) {
  const pageRows = usePageRows(shell);
  return (
    <Menu
      label={t("View")}
      tip={t("View options")}
      trigger={
        <button type="button" className="btn sm view-btn" aria-label={t("View options")}>
          <Icon name="sliders" size={14} />
          <span>{t("View")}</span>
          <Icon name="chevron-down" size={12} />
        </button>
      }
      items={page ? (items.length ? [...items, { sep: true }, ...pageRows] : pageRows) : items}
    />
  );
}
