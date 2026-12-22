// The herd's view: the sidebar's one list of every agent on every machine, sorted for the person's attention — Needs you,
// Working, Ready, Resting — or gathered by project. Its head says how many agents run and how many need an answer and
// holds the + menu (a workspace on a machine, a recipe, a scene, a PC, a message to several agents, the settings); under
// it the find button, the two groupings and the groups; at its foot, how the machines stand and the way to Fleet.
// Rows are HerdRow (the file is HerdView because herd.ts, the model, would share its name on a case-blind disk); nothing here asks the server for anything.

import { actions } from "@/app/store";
import { isMac, isTouch } from "@/lib/prefs";
import { t, tc } from "@/lib/i18n";
import { Empty, FolderIcon, Icon, Menu, type MenuItem } from "@/ui";
import type { Scene } from "@/features/scenes/api";
import type { Creation, LimitWindow, Machine } from "./api";
import { CreatingRow } from "./CreatingRow";
import { GROUPINGS, type Grouping, type HerdGroup } from "./herd";
import { HerdFoot } from "./HerdFoot";
import { HerdRow, type RowShared } from "./HerdRow";
import type { Asked } from "./questions";
import { NO_MACHINES } from "./server";
import { agentsWords, needWords, type Tally } from "./sidebarAgents";
import { folderMenuItems } from "./WorkspaceMenu";
import type { Folder } from "./workspaces";

const GROUPING_WORDS: Record<Grouping, () => string> = { attention: () => tc("herd", "By attention"), project: () => tc("herd", "By project") };

export type HerdProps = {
  machines: Machine[];
  viewOnly: boolean;
  hasServer: boolean; // the roster has answered: an empty fleet is then a fact, not a wait
  scenes: Scene[];
  groups: HerdGroup[];
  grouping: Grouping;
  onGrouping: (grouping: Grouping) => void;
  tally: Tally;
  creating: { machine: Machine; creation: Creation }[];
  questions: Map<string, Asked>;
  folders: Map<string, Folder>; // the project heads' menus: by "machine|folder"
  shared: RowShared;
};

export default function HerdView({ machines, viewOnly, hasServer, scenes, groups, grouping, onGrouping, tally, creating, questions, folders, shared }: HerdProps) {
  const { share } = shared;
  const empty = groups.length === 0 && creating.length === 0;
  const connected = machines.filter((m) => m.state === "connected");
  const newMenu: MenuItem[] = [
    ...connected.map((m) => ({ label: t("New workspace on {machine}…", { machine: share.machineLabel(m) }), icon: "terminal" as const, onSelect: () => actions.openDialog({ kind: "workspace", machineId: m.id }) })),
    { label: t("Agent from recipe…"), icon: "sparkles", hint: t("a saved agent, model, arguments and first prompt"), onSelect: () => actions.openDialog({ kind: "start-recipe" }) },
    ...scenes.flatMap((scene) => (scene.id ? [{ label: t("Scene: {name}…", { name: scene.name }), icon: scene.kind === "tidy" ? ("moon" as const) : ("sun" as const), onSelect: () => actions.openDialog({ kind: "scene-run", id: scene.id ?? "" }) }] : [])),
    { label: t("Scenes…"), icon: "sun", hint: t("a morning set-up, an evening tidy"), onSelect: () => actions.openDialog({ kind: "scenes" }) },
    { sep: true },
    { label: t("Add a PC…"), icon: "monitor", hint: t("a remote machine over SSH"), onSelect: () => actions.openDialog({ kind: "machine" }) },
    { sep: true },
    { label: t("Message several agents…"), icon: "send", hint: t("one text to the ones you tick, each in turn"), onSelect: () => actions.openDialog({ kind: "broadcast" }) },
    { label: t("Sidebar settings…"), icon: "sliders", hint: t("labels, idle tiers, the prompt cache"), onSelect: () => actions.openDialog({ kind: "settings", section: "sidebar" }) },
  ];
  return (
    <>
      <div className="sidebar-head herd-head">
        <span className="herd-title-block">
          <span className="herd-name">{t("Herd")}</span>
          {tally.agents > 0 && (
            <span className="herd-summary">
              {agentsWords(tally.agents)}
              {tally.needs > 0 && (
                <>
                  {" · "}
                  <span className="herd-summary-needs">{needWords(tally.needs)}</span>
                </>
              )}
            </span>
          )}
        </span>
        {!viewOnly && (
          <span className="sidebar-head-actions">
            <Menu
              label={t("New")}
              align="end"
              tip={t("New: a workspace on a machine, a scene, or a PC")}
              trigger={
                <button type="button" className="icon-btn" aria-label={t("New")}>
                  <Icon name="plus" size={14} />
                </button>
              }
              items={newMenu}
            />
          </span>
        )}
      </div>
      <button type="button" className="btn sidebar-find" aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"} onClick={() => actions.openPanel("palette")}>
        <Icon name="search" size={14} />
        <span className="sidebar-find-words">{t("Find an agent")}</span>
        {!isTouch && <span className="sidebar-find-key" aria-hidden="true">{isMac ? "⌘K" : "Ctrl+K"}</span>}
      </button>
      <div className="fv-tabs herd-switch" role="group" aria-label={t("Group the agents")}>
        {GROUPINGS.map((g) => (
          <button key={g} type="button" className={g === grouping ? "on" : ""} aria-pressed={g === grouping} onClick={() => onGrouping(g)}>
            {GROUPING_WORDS[g]()}
          </button>
        ))}
      </div>
      <div className="herd-list">
        {hasServer && machines.length === 0 && (
          <Empty
            small
            icon="server"
            title={t("No machine yet.")}
            hint={t(NO_MACHINES)}
            action={
              !viewOnly && (
                <button type="button" className="btn" onClick={() => actions.openDialog({ kind: "machine" })}>
                  {t("Add a PC…")}
                </button>
              )
            }
          />
        )}
        {creating.map(({ machine, creation }) => (
          <CreatingRow key={creation.id} machine={machine} creation={creation} step={shared.step} now={shared.now} editable={!viewOnly} share={share} />
        ))}
        {empty && connected.length > 0 && (
          <Empty
            small
            icon="folder"
            title={t("No workspaces here yet.")}
            hint={t("A workspace is a folder on this machine where agents and terminals run.")}
            action={
              !viewOnly && (
                <button type="button" className="btn" onClick={() => actions.openDialog({ kind: "workspace", machineId: connected[0]!.id })}>
                  {t("New workspace…")}
                </button>
              )
            }
          />
        )}
        {groups.map((group) => (
          <section key={group.key} className={`herd-group is-${grouping === "attention" ? group.key : "project"}`} aria-label={groupLabel(group, shared.share)}>
            <GroupHead group={group} grouping={grouping} several={machines.length > 1} folders={folders} shared={shared} />
            {group.rows.map((row) => (
              <HerdRow key={row.key} row={row} asked={questions.get(row.key)} windows={windowsOf(row.machine)} shared={{ ...shared, byProject: grouping === "project" }} />
            ))}
          </section>
        ))}
      </div>
      <HerdFoot machines={machines} />
    </>
  );
}

// groupLabel is a group's name for a reader: a hidden project goes by its neutral name while the screen is shared
const groupLabel = (group: HerdGroup, share: RowShared["share"]): string =>
  group.folder && group.machine && share.folderHidden(group.machine.id, group.folder.path) ? share.folderName(group.machine.id, group.folder.path, group.folder.name) : group.title;

const windowsOf = (machine: Machine): LimitWindow[] => machine.limits?.windows ?? [];

// GroupHead is a group's head: by attention its name and how many rows it holds; by project the folder's icon and name,
// the machine dim at the right while the roster has several, and the project's own ⋯ menu
function GroupHead({ group, grouping, several, folders, shared }: { group: HerdGroup; grouping: Grouping; several: boolean; folders: Map<string, Folder>; shared: RowShared }) {
  if (grouping === "attention" || !group.folder || !group.machine) {
    return (
      <div className="herd-group-head">
        <span className="herd-group-name">{group.title}</span>
        <span className="badge quiet">{group.rows.length}</span>
      </div>
    );
  }
  const { share } = shared;
  const machine = group.machine;
  const hidden = share.folderHidden(machine.id, group.folder.path);
  const name = hidden ? share.folderName(machine.id, group.folder.path, group.folder.name) : group.folder.name;
  const folder = folders.get(group.key);
  return (
    <div className="herd-group-head is-project" title={hidden ? name : group.folder.path || name}>
      <FolderIcon icon={hidden ? undefined : group.folder.icon} name={name} />
      <span className="herd-group-name">{name}</span>
      {several && <span className="herd-group-machine">{share.machineLabel(machine)}</span>}
      {shared.editable && folder && folder.path && (
        <Menu
          label={t("Folder actions")}
          tip={t("Folder actions")}
          items={() => folderMenuItems(machine, folder, { name, masked: hidden }, shared.jiraSite)}
          trigger={
            <button type="button" className="icon-btn sm herd-menu" aria-label={t("Folder actions")}>
              <Icon name="more" size={14} />
            </button>
          }
        />
      )}
    </div>
  );
}
