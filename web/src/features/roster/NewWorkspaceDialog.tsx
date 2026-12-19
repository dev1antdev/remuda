// The New workspace dialog: a folder on a machine, the workspace's name and an agent to start there with its options.

import { useState } from "react";
import { dirname } from "@/lib/text";
import { FormDialog, Icon, Select, Tip, useSubmit } from "@/ui";
import { t } from "@/lib/i18n";
import type { AgentKind, Machine, StartExtras } from "./api";
import FolderPicker from "./FolderPicker";
import { defaultAgent, StartOptionsFields, useStart } from "./dialogs";
import { machineOptions } from "./options";
import { modelOf } from "./startOptions";
import { StartSummary } from "./StartSummary";
import { agentLine, workspaceSummary } from "./summary";
import { useSharing } from "./useSharing";

export function NewWorkspaceDialog({ machines, agents, defaultMachine, defaultDir = "", onCreate, onClose }: {
  machines: Machine[];
  agents: AgentKind[];
  defaultMachine: string;
  defaultDir?: string; // the folder a folder's own menu opened it on
  onCreate: (machine: string, dir: string, name: string, agent: string, extras: StartExtras) => Promise<void>;
  onClose: () => void;
}) {
  const [machine, setMachine] = useState(defaultMachine);
  const [dir, setDir] = useState(defaultDir);
  const [name, setName] = useState("");
  const [folderError, setFolderError] = useState("");
  const { agent, pickAgent, draft, setDraft, options: extras, applyRecipe } = useStart(defaultAgent(agents, "claude"));
  const [picking, setPicking] = useState(false);
  const submit = useSubmit(async () => {
    if (!dir.trim()) {
      setFolderError(t("Project folder is required"));
      return;
    }
    await onCreate(machine, dir.trim(), name.trim(), agent, extras());
  });
  const target = machines.find((m) => m.id === machine);
  const share = useSharing(); // under the screen-sharing mode the machines by their neutral names, their hosts unsaid
  const options = machineOptions(machines, { onlyConnected: false, label: share.machineLabel }).map((o) => {
    const m = machines.find((x) => x.id === o.value);
    return m && m.state !== "connected" ? { ...o, hint: m.state, disabled: true } : { ...o, hint: m && share.machineHidden(m.id) ? undefined : m?.host };
  });
  const summary = workspaceSummary({
    machine: target ? share.machineLabel(target) : "",
    dir,
    agent: agentLine(agents, agent, modelOf(agent, draft), t("Plain shell")),
    name,
    args: agent === "shell" ? "" : draft.args,
  });
  return (
    <FormDialog title={t("New workspace")} icon="folder" onClose={onClose} submit={submit} submitLabel={t("Create")}>
      {machines.length > 1 && (
        <label>
          {t("Machine")}
          <Select value={machine} onChange={setMachine} options={options} />
        </label>
      )}
      <label>
        {t("Project folder")}
        {target && target.id !== "local" ? ` ${t("on {machine}", { machine: share.machineLabel(target) })}` : ""}
        <span className="field-row">
          <input
            autoFocus={!defaultDir}
            value={dir}
            placeholder="/Users/you/Projects/app"
            onChange={(e) => {
              setDir(e.target.value);
              setFolderError("");
            }}
          />
          <Tip text={t("Browse the folders on the machine")}>
            <button type="button" className="icon-btn lg" aria-label={t("Browse the folders on the machine")} disabled={!target || target.state !== "connected"} onClick={() => setPicking(true)}>
              <Icon name="folder" size={16} />
            </button>
          </Tip>
        </span>
        {folderError && (
          <span className="nw-note is-error" aria-live="polite">
            {folderError}
          </span>
        )}
      </label>
      {picking && target && (
        <FolderPicker
          machine={target}
          machines={machines}
          start={dir.trim() ? dirname(dir.trim()) || dir.trim() : ""}
          onPick={(p) => {
            setDir(p);
            setFolderError("");
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <StartOptionsFields
        kind={agent}
        draft={draft}
        agents={agents}
        machine={machine}
        onChange={setDraft}
        onRecipe={applyRecipe}
        extra={
          <label>
            {t("Name (optional)")}
            <input value={name} placeholder="checkout-api" onChange={(e) => setName(e.target.value)} />
          </label>
        }
        extraSet={name.trim() ? [t("name")] : []}
      />
      <StartSummary summary={summary} redact={share.redact} />
    </FormDialog>
  );
}
