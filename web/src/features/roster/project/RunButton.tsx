// The run button, after T3 Code's: "▶ Dev | ▾" in the tab strip — the main part runs the action used last in a shell
// the core makes for it, the menu lists every action of the repository, Add action… and Edit actions…; "▶ Add action" while
// there is none. On a phone the words go and the two icons keep their room.

import { Icon, Menu, Tip } from "@/ui";
import { t } from "@/lib/i18n";
import { actionHint } from "./project";
import { useRunActions } from "./useRunActions";

export default function RunButton({ machineId, workspace, pane, root, masked = false }: { machineId: string; workspace: string; pane: string; root: string; masked?: boolean }) {
  const { main, rows, run, addFirst, dialog } = useRunActions({ machineId, workspace, pane, root });
  const label = main ? t("Run {name}", { name: main.name }) : t("Add a run action");
  return (
    <div className="run-split">
      <Tip text={main ? `${label} · ${actionHint(main)}` : label}>
        <button type="button" className="btn sm run-main" aria-label={label} onClick={() => (main ? void run(main) : addFirst())}>
          <Icon name={main?.icon ?? "play"} size={14} />
          <span className="run-name">{main ? (masked ? t("Run") : main.name) : t("Add action")}</span>
        </button>
      </Tip>
      <Menu
        label={t("Run actions")}
        tip={t("Run actions")}
        items={rows}
        trigger={
          <button type="button" className="btn sm run-more" aria-label={t("Run actions")}>
            <Icon name="chevron-down" size={12} />
          </button>
        }
      />
      {dialog}
    </div>
  );
}
