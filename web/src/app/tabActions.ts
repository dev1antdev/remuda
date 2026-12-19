// The workspace's tab actions, shared by the strip and the compact header's agent picker: a new terminal or agent
// tab, a rename through the dialog, and closing a tab with the confirm, the last tab of a made worktree taking it too.
import { closeTab, createTab } from "@/features/roster/api";
import type { Machine, Session, Tab } from "@/features/roster/api";
import { closeTabAsk } from "@/features/roster/tabs";
import { madeWorktree } from "@/features/roster/tidy";
import { offerReopen } from "@/features/reopen/offer";
import { act } from "./act";
import { actions } from "./store";
import { t } from "@/lib/i18n";

export function newTerminal(machineId: string, session: Session): void {
  void act(createTab({ machine: machineId, workspace: session.id, name: "", agent: "" }).then((made) => actions.selectPane(machineId, made.pane)));
}

export function newAgentTab(machineId: string, session: Session): void {
  actions.openDialog({ kind: "tab", machineId, session });
}

export function askRenameTab(machineId: string, tab: Tab): void {
  actions.openDialog({ kind: "rename", machineId, what: "tab", id: tab.id, label: tab.named ? tab.label : "" });
}

export function closeTabFlow(machine: Machine, session: Session, tab: Tab, masked: boolean, workspaceWords: string): void {
  // a made worktree's last tab takes its workspace with it: the remove dialog says what of the worktree goes too
  if (session.tabs.length === 1 && madeWorktree(session.worktree) && machine.state === "connected") return actions.openDialog({ kind: "remove-worktree", machineId: machine.id, session });
  const msg = closeTabAsk(session.tabs, tab, masked, workspaceWords);
  const agents = tab.panes.filter((p) => p.agent).map((p) => p.id);
  actions.ask(msg, t("Close tab"), () => void act(closeTab(machine.id, tab.id)).then(() => offerReopen(machine.id, agents)));
}
