// The repository's run actions as a hook: the project's actions read through the server, the action used last kept
// per device, running one in a shell the core makes, adding or editing the actions — the same set the tab strip's
// RunButton and the compact header's tools menu offer.
import { useState, type ReactNode } from "react";
import { act } from "@/app/act";
import { actions } from "@/app/store";
import { usePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import type { MenuItem } from "@/ui";
import { t } from "@/lib/i18n";
import { fetchProject, runAction, saved, saveProject } from "./api";
import ActionDialog from "./ActionDialog";
import { actionHint, lastKey, primary, withAction, type Action } from "./project";

export type RunActions = {
  main: Action | undefined;
  rows: () => MenuItem[];
  run: (action: Action) => Promise<void>;
  addFirst: () => void;
  dialog: ReactNode;
};

export function useRunActions({ machineId, workspace, pane, root, enabled = true }: { machineId: string; workspace: string; pane: string; root: string; enabled?: boolean }): RunActions {
  const n = saved.use((s) => s.n);
  const project = useQuery(() => fetchProject(machineId, root, true), [machineId, root, n], { keep: true, enabled });
  const list = project.data?.settings?.actions ?? [];
  const [last, setLast] = usePref(lastKey(machineId, root), "");
  const [adding, setAdding] = useState(false);
  const main = primary(list, last);

  const run = async (action: Action) => {
    setLast(action.id);
    try {
      const made = await runAction({ machine: machineId, workspace, pane, root, action: action.id });
      actions.selectPane(machineId, made.pane);
      actions.notify(t("Running “{name}”", { name: action.name }), { brief: true });
    } catch (e) {
      actions.notify(errMsg(e), { error: true });
    }
  };
  const add = async (action: Action) => {
    setAdding(false);
    const settings = project.data?.settings ?? {};
    await act(saveProject(machineId, root, { ...settings, actions: withAction(settings.actions, action) }));
  };
  const rows = (): MenuItem[] => [
    ...list.map((a): MenuItem => ({ label: a.name, icon: a.icon ?? "play", hint: actionHint(a), checked: a.id === main?.id, onSelect: () => void run(a) })),
    ...(list.length ? [{ sep: true } as MenuItem] : []),
    { label: t("Add action…"), icon: "plus", onSelect: () => setAdding(true) },
    { label: t("Edit actions…"), icon: "settings", hint: t("in the project's settings"), onSelect: () => actions.openDialog({ kind: "project-settings", machineId, root }) },
  ];
  const dialog = adding ? <ActionDialog action={null} onClose={() => setAdding(false)} onSave={(a) => void add(a)} /> : null;
  return { main, rows, run, addFirst: () => setAdding(true), dialog };
}
