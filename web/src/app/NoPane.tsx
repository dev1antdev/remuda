// The pane area with no pane on screen: the first roster read, an unreachable server, a server with no machine, or a
// roster whose machines have no pane picked.

import { Empty, Icon } from "@/ui";
import { NO_MACHINES, startOn } from "@/features/roster/server";
import { useRoster } from "@/features/roster/useRoster";
import { t as tr } from "@/lib/i18n";
import { actions } from "./store";

export default function NoPane() {
  const { machines, viewOnly, server, loaded, offline } = useRoster();
  if (!loaded) {
    return (
      <main className="pane-area" aria-busy={offline ? undefined : "true"}>
        {offline ? (
          <Empty icon="alert-triangle" title={tr("Can't reach remuda.")} hint={tr("The page asks again every few seconds.")} />
        ) : (
          <Empty icon="terminal" title={tr("Reading the machines…")} />
        )}
      </main>
    );
  }
  return (
    <main className="pane-area">
      {server && machines.length === 0 ? (
        <Empty icon="server" title={tr("No machine yet.")} hint={tr(NO_MACHINES)} />
      ) : (
        <Empty
          icon="terminal"
          title={tr("No pane selected.")}
          hint={tr("Pick an agent in the sidebar to see its chat, its terminal and its changes.")}
          action={
            !viewOnly &&
            machines.length > 0 && (
              <button type="button" className="btn" onClick={() => actions.openDialog({ kind: "workspace", machineId: startOn(machines) })}>
                <Icon name="plus" size={14} /> {tr("Start an agent")}
              </button>
            )
          }
        />
      )}
    </main>
  );
}
