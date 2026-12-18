// The compact header's tools menu (⋯): what the tab strip's tools slot held on a phone — searching every
// conversation, this lens's find, the repository's run actions, the lens's own View rows and the page's — in one menu.
// A viewer keeps only the page rows, and the sharing mode's.

import { useRoster } from "@/features/roster/useRoster";
import { useRunActions } from "@/features/roster/project/useRunActions";
import { Icon, Menu, type MenuItem } from "@/ui";
import { actions, app } from "./store";
import { lensOn } from "./paneLens";
import { toolKeys } from "./paneTools";
import { useLensMenuItems } from "./lensItems";
import { usePageRows, sharingRow } from "./ViewMenu";
import type { Located } from "./current";
import { t } from "@/lib/i18n";

export default function ToolsMenu({ current }: { current: Located | null }) {
  const mode = app.use((s) => s.mode);
  const asked = app.use((s) => s.lens);
  const viewer = app.use((s) => s.viewer);
  const { viewOnly } = useRoster();
  const lens = lensOn(asked, current?.pane.agent ?? "");
  const pane = mode === "herdr" && !!current && !viewer;
  const runOn = pane && !viewOnly && !!(current?.session.worktree || current?.session.branch) && !!current?.session.folder;
  const run = useRunActions({
    machineId: current?.machine.id ?? "",
    workspace: current?.session.id ?? "",
    pane: current?.pane.id ?? "",
    root: current?.session.folder ?? "",
    enabled: runOn,
  });
  const lensRows = useLensMenuItems(current);
  const pageRows = usePageRows(!current?.pane.agent);
  const keys = toolKeys({ pane, viewOnly, lens, run: runOn });
  const groups: MenuItem[][] = [];
  const push = (rows: MenuItem[]) => {
    if (rows.length) groups.push(rows);
  };
  if (keys.includes("search") || keys.includes("find")) {
    const top: MenuItem[] = [];
    if (keys.includes("search")) top.push({ label: t("Search every conversation…"), icon: "search", onSelect: () => actions.openSearch() });
    if (keys.includes("find")) top.push({ label: t("Find {what}", { what: lens === "chat" ? t("in this conversation") : t("in the scrollback") }), icon: "search", onSelect: actions.openFind });
    push(top);
  }
  if (keys.includes("run")) push([{ heading: t("Run actions") }, ...run.rows()]);
  if (keys.includes("lens")) push(lens === "chat" ? lensRows.chat : lensRows.terminal);
  if (keys.includes("page")) push(pageRows);
  else if (keys.includes("sharing")) {
    const row = sharingRow(pageRows);
    if (row) push([row]);
  }
  const items: MenuItem[] = groups.flatMap((rows, i) => (i ? [{ sep: true } as MenuItem, ...rows] : rows));
  return (
    <>
      <Menu
        label={t("Tools and view")}
        tip={t("Search, find, run actions and what this pane shows")}
        align="end"
        items={items}
        trigger={
          <button type="button" className="icon-btn tools-btn" aria-label={t("Tools and view")}>
            <Icon name="more" size={18} />
          </button>
        }
      />
      {run.dialog}
    </>
  );
}
