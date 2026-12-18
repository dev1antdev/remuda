// The "make something" dialogs: a workspace, a tab, a rename, a machine added or renamed — and the pieces the New
// worktree dialog (worktree/) starts its agent with.

import { useId, useState, type ReactNode } from "react";
import { fetchRecipes, type Recipe } from "@/features/recipes/api";
import { draftOf, recipeOf, recipeWords } from "@/features/recipes/recipes";
import RecipeMark from "@/features/recipes/RecipeMark";
import RecipesDialog from "@/features/recipes/RecipesDialog";
import { issueBranch } from "@/features/issues/prompt";
import { readPref, writePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { FormDialog, Icon, Logo, Select, useSubmit } from "@/ui";
import type { AgentKind, Machine, Session, StartExtras } from "./api";
import { useSharing } from "./useSharing";
import { choiceFor, CUSTOM, EMPTY_DRAFT, hasModelFlag, lastModelKey, modelChoices, modelOf, modelPlaceholder, optionNames, optionsFor, type Draft } from "./startOptions";
import RetiredNotice from "@/features/usage/RetiredNotice";
import { t } from "@/lib/i18n";

const ADJ = ["clear", "quiet", "amber", "brisk", "calm", "early", "fresh", "keen", "mild", "swift"];
const NOUN = ["forest", "river", "harbor", "meadow", "summit", "valley", "ridge", "grove", "lake", "field"];
export function suggestBranch(): string {
  const pick = (a: string[]) => a[Math.floor(Math.random() * a.length)]!;
  return `worktree/${pick(ADJ)}-${pick(NOUN)}-${1000 + Math.floor(Math.random() * 9000)}`;
}

// defaultAgent is the one a "make something" dialog offers first: claude when herdr knows it, else the first listed
export function defaultAgent(agents: AgentKind[], want: string): string {
  return agents.some((a) => a.id === want) ? want : (agents[0]?.id ?? "shell");
}

function AgentSelect({ agents, value, onChange }: { agents: AgentKind[]; value: string; onChange: (v: string) => void }) {
  return (
    <label>
      {t("Agent")}
      <Select
        value={value}
        onChange={onChange}
        options={[
          ...agents.map((a) => ({ value: a.id, label: a.label, icon: <Logo agent={a.id} /> })),
          { value: "shell", label: t("Plain shell"), icon: <Icon name="terminal" size={14} /> },
        ]}
      />
    </label>
  );
}

// useStart is the agent a dialog starts and the person's choices for it: the model last used for the kind comes back
// from this device's prefs, a pick of another kind brings that kind's; what the create route takes comes out of options()
export function useStart(initial: string, prompt = "") {
  const [agent, setAgent] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => ({ ...EMPTY_DRAFT, prompt, ...choiceFor(initial, readPref(lastModelKey(initial), "")) }));
  const pickAgent = (kind: string) => {
    setAgent(kind);
    setDraft((d) => ({ ...d, ...choiceFor(kind, readPref(lastModelKey(kind), "")) }));
  };
  // options is the request's extras, remembering the model for the kind on the way out
  const options = (): StartExtras => {
    const extras = optionsFor(agent, draft);
    if (hasModelFlag(agent)) writePref(lastModelKey(agent), extras.model ?? "");
    return extras;
  };
  // applyRecipe fills the agent and its options from a saved recipe; every field stays the person's to change
  const applyRecipe = (r: Recipe) => {
    setAgent(r.agent);
    setDraft(draftOf(r));
  };
  return { agent, pickAgent, draft, setDraft, options, applyRecipe };
}

// StartOptionsFields is the recipe pick and the folded "Options" under the agent — a dialog's own folded fields
// (`extra`, named by `extraSet` while folded), the model, extra arguments, a first prompt (unless the dialog shows its
// own: prompt false), and at the fold's end the ways to save them as a recipe and to manage the recipes; a shell
// keeps the pick alone, or the pick and the dialog's own fields. A model or mode being retired is said above the
// fold, folded or not.
export function StartOptionsFields({ kind, draft, agents, machine = "", onChange, onRecipe, prompt = true, extra, extraSet }: {
  kind: string;
  draft: Draft;
  agents: AgentKind[];
  machine?: string;
  onChange: (d: Draft) => void;
  onRecipe: (r: Recipe) => void;
  prompt?: boolean;
  extra?: ReactNode; // the dialog's own fields that fold with the options, first inside the fold
  extraSet?: string[]; // the names of those fields that hold a value, for the folded line
}) {
  const foldId = useId();
  const [open, setOpen] = useState(() => draft.prompt !== ""); // a first prompt given to the dialog is shown, not folded away
  const [picked, setPicked] = useState("");
  const [managing, setManaging] = useState<{ initial?: Recipe } | null>(null);
  const recipes = useQuery(fetchRecipes, []);
  const list = recipes.data ?? [];
  const shell = kind === "" || kind === "shell";
  const choices = modelChoices(kind);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const typedModel = hasModelFlag(kind) && (choices.length === 0 || draft.choice === CUSTOM);
  const named = [...(extraSet ?? []), ...optionNames(kind, draft, prompt)];
  const foldedNames = !open && named.length > 0 ? t(" · {names}", { names: named.join(", ") }) : "";
  const pick = (id: string) => {
    setPicked(id);
    const r = list.find((x) => x.id === id);
    if (r) onRecipe(r);
  };
  const recipePick = list.length > 0 && (
    <label>
      {t("Recipe")}
      <Select value={picked} onChange={pick} options={[{ value: "", label: t("None"), hint: t("the fields as they are") }, ...list.map((r) => ({ value: r.id ?? "", label: r.name, hint: recipeWords(r, agents), icon: <RecipeMark agent={r.agent} /> }))]} />
    </label>
  );
  const manager = managing && <RecipesDialog initial={managing.initial} onClose={() => setManaging(null)} onSaved={() => recipes.reload()} />;
  const toggle = (
    <button type="button" className="linkish start-options-toggle" aria-expanded={open} aria-controls={foldId} onClick={() => setOpen(!open)}>
      <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
      {t("Options")}
      {foldedNames}
    </button>
  );
  if (shell) {
    if (!extra && list.length === 0) return null;
    return (
      <div className="start-options">
        {recipePick}
        {extra && (
          <>
            {toggle}
            <div id={foldId} className="start-options-fold">
              {open && extra}
            </div>
          </>
        )}
        {manager}
      </div>
    );
  }
  return (
    <div className="start-options">
      {recipePick}
      {toggle}
      <RetiredNotice agent={kind} model={modelOf(kind, draft)} args={draft.args} machine={machine} onUse={(model) => set({ choice: CUSTOM, custom: model })} />
      <div id={foldId} className="start-options-fold">
        {open && (
          <>
            {extra}
            {hasModelFlag(kind) && choices.length > 0 && (
              <label>
                {t("Model")}
                <Select value={draft.choice} onChange={(choice) => set({ choice })} options={choices} />
              </label>
            )}
            {typedModel && (
              <label>
                {choices.length > 0 ? t("Model id") : t("Model")}
                <input value={draft.custom} placeholder={modelPlaceholder(kind)} spellCheck={false} onChange={(e) => set({ custom: e.target.value })} />
              </label>
            )}
            {kind === "opencode" && <p className="modal-hint">{t("opencode picks its model in its own window: /models, or its config; remuda starts it with the default.")}</p>}
            <label>
              {t("Extra arguments")}
              <input value={draft.args} placeholder={t("--permission-mode plan")} spellCheck={false} onChange={(e) => set({ args: e.target.value })} />
            </label>
            {prompt && (
              <label>
                {t("First prompt")} <small>{t("sent once the agent is up")}</small>
                <textarea value={draft.prompt} rows={3} placeholder={t("What the agent should start on")} onChange={(e) => set({ prompt: e.target.value })} />
              </label>
            )}
            <div className="start-options-recipes">
              <button type="button" className="linkish" onClick={() => setManaging({ initial: recipeOf("", kind, draft) })}>
                <Icon name="sparkles" size={12} /> {t("Save as recipe…")}
              </button>
              <button type="button" className="linkish" onClick={() => setManaging({})}>
                <Icon name="sliders" size={12} /> {t("Manage recipes…")}
              </button>
            </div>
          </>
        )}
      </div>
      {manager}
    </div>
  );
}

export function RenameDialog({ what, label, onClose, onRename }: { what: "tab" | "workspace"; label: string; onClose: () => void; onRename: (label: string) => Promise<void> }) {
  const [value, setValue] = useState(label);
  const submit = useSubmit(() => onRename(value.trim()));
  return (
    <FormDialog title={what === "tab" ? t("Rename tab") : t("Rename workspace")} icon="edit" onClose={onClose} submit={submit} submitLabel={t("Rename")}>
      <label>
        {t("Name")}
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
      </label>
    </FormDialog>
  );
}

export function NewTabDialog({ session, machine, agents, onCreate, onClose }: {
  session: Session;
  machine: string; // the workspace's machine, where the agent starts
  agents: AgentKind[];
  onCreate: (name: string, agent: string, extras: StartExtras) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const { agent, pickAgent, draft, setDraft, options, applyRecipe } = useStart("shell");
  const submit = useSubmit(() => onCreate(name.trim(), agent, options()));
  const { redact } = useSharing(); // under the screen-sharing mode the workspace by its neutral name
  return (
    <FormDialog title={t("New tab in {workspace}", { workspace: redact(session.name) })} icon="plus" hint={t("Opens in the workspace's folder.")} onClose={onClose} submit={submit} submitLabel={t("Create tab")}>
      <label>
        {t("Name (optional)")}
        <input autoFocus value={name} placeholder="tests" onChange={(e) => setName(e.target.value)} />
      </label>
      <AgentSelect agents={agents} value={agent} onChange={pickAgent} />
      <StartOptionsFields kind={agent} draft={draft} agents={agents} machine={machine} onChange={setDraft} onRecipe={applyRecipe} />
    </FormDialog>
  );
}

export function RenameMachineDialog({ machine, onRename, onClose }: { machine: Machine; onRename: (label: string) => Promise<void>; onClose: () => void }) {
  const [label, setLabel] = useState(machine.label);
  const submit = useSubmit(() => onRename(label.trim()));
  const registered = machine.id === "local" ? t("this host's name") : t("the name it was added with");
  return (
    <FormDialog title={t("Rename machine")} icon="edit" hint={t("Shown everywhere in remuda. Leave it empty to go back to {name}.", { name: registered })} onClose={onClose} submit={submit} submitLabel={t("Rename")}>
      <label>
        {t("Name")}
        <input autoFocus value={label} maxLength={60} placeholder={machine.host || machine.label} onChange={(e) => setLabel(e.target.value)} />
      </label>
    </FormDialog>
  );
}

export function AddMachineDialog({ onAdd, onClose }: { onAdd: (label: string, host: string) => Promise<void>; onClose: () => void }) {
  const [host, setHost] = useState("");
  const [label, setLabel] = useState("");
  const submit = useSubmit(async () => {
    if (!host.trim()) throw new Error(t("SSH host is required"));
    await onAdd(label.trim(), host.trim());
  });
  return (
    <FormDialog
      title={t("Add a remote PC")}
      icon="monitor"
      hint={
        <>
          {t("This adds a machine: any host your")} <code>ssh</code>{" "}
          {t("reaches with keys, running remuda-core there.")}
        </>
      }
      onClose={onClose}
      submit={submit}
      submitLabel={t("Add & connect")}
    >
      <label>
        {t("SSH host")}
        <input autoFocus value={host} placeholder="build-box" onChange={(e) => setHost(e.target.value)} />
      </label>
      <label>
        {t("Label (optional)")}
        <input value={label} placeholder={t("Build box")} onChange={(e) => setLabel(e.target.value)} />
      </label>
    </FormDialog>
  );
}
