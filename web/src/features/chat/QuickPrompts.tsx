// Quick prompts: the saved texts offered under ⚡ in the composer, and the dialog that edits them as one list. A text may
// carry {dir}, {branch} and {file}: the pane's folder, its branch (asked of the machine on the pick) and the file last
// opened in the viewer.

import { useState } from "react";
import { useQuery } from "@/lib/query";
import { basename, errMsg } from "@/lib/text";
import { Dialog, Icon, Menu, Notice, Tip, type MenuItem } from "@/ui";
import { fetchReview } from "@/features/review/api";
import { app } from "@/app/store";
import { fetchQuick, saveQuick, type QuickPrompt } from "./api";
import { expand, needs } from "./quickvars";
import { t } from "@/lib/i18n";

// expandPrompt fills a picked text's placeholders; the branch is one shell on the machine, run only when the text wants it
export async function expandPrompt(text: string, machineId: string, dir: string): Promise<string> {
  const wanted = needs(text);
  if (wanted.size === 0) return text;
  const last = app.get().lastFile;
  const file = last && last.machineId === machineId ? last.path : "";
  const branch = wanted.has("branch") && dir ? await fetchReview(machineId, dir).then((r) => r.branch, () => "") : "";
  return expand(text, { dir, branch, file });
}

// useQuickPromptRows is the saved prompts this folder offers as menu rows, then the list's own state heading: ⚡ and the
// phone's ⋯ menu both draw them, and the hook is called at the top of the component that opens either
export function useQuickPromptRows(dir: string, onPick: (text: string) => void): MenuItem[] {
  const { data: prompts, error } = useQuery(fetchQuick, []);
  const visible = (prompts ?? []).filter((q) => !q.dir || q.dir === dir);
  const state: MenuItem[] = error ? [{ heading: String(error) }] : !prompts ? [{ heading: t("Loading…") }] : visible.length === 0 ? [{ heading: t("No quick prompts yet.") }] : [];
  return [...visible.map((q): MenuItem => ({ label: q.label, icon: "zap", hint: q.dir ? t("this folder") : undefined, onSelect: () => onPick(q.text) })), ...state];
}

// QuickPromptsButton is ⚡ in the composer: the saved texts for this folder in a menu that stays inside the window, and
// Manage… at its foot
export function QuickPromptsButton({ dir, onPick, onManage }: { dir: string; onPick: (text: string) => void; onManage: () => void }) {
  const rows = useQuickPromptRows(dir, onPick);
  const items = (): MenuItem[] => [...rows, { sep: true }, { label: t("Manage…"), icon: "sliders", onSelect: onManage }];
  return (
    <Menu
      label={t("Quick prompts")}
      tip={t("Quick prompts: saved texts, with {dir}, {branch} and {file} filled in")}
      side="top"
      align="start"
      items={items}
      trigger={
        <button type="button" className="icon-btn lg composer-attach" aria-label={t("Quick prompts")}>
          <Icon name="zap" size={16} />
        </button>
      }
    />
  );
}

// QuickPromptsDialog edits the saved prompts as one list: a label, the text, every folder or this one
export function QuickPromptsDialog({ dir, onClose }: { dir: string; onClose: () => void }) {
  // the save replaces the list whole, so nothing is saved until the current one has loaded
  const [list, setList] = useState<QuickPrompt[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const loaded = useQuery(fetchQuick, []);
  if (loaded.data && list === null) setList(loaded.data);
  const edit = (i: number, patch: Partial<QuickPrompt>) => setList((l) => (l ?? []).map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const folder = basename(dir);
  return (
    <Dialog
      title={t("Quick prompts")}
      icon="zap"
      size="md"
      as="form"
      className="quick-dialog"
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        if (!list || busy) return;
        setBusy(true);
        setErr("");
        saveQuick(list.filter((q) => q.text.trim()))
          .then(onClose, (er) => setErr(errMsg(er)))
          .finally(() => setBusy(false));
      }}
    >
      <p className="modal-hint">
        {t("Offered under")} <Icon name="zap" size={12} /> {t("in the composer; one tap puts the text in. Shared by every device that uses this remuda.")} <code>{"{dir}"}</code>, <code>{"{branch}"}</code> {t("and")} <code>{"{file}"}</code> {t("become the pane's folder, its branch and the file you last opened.")}
      </p>
      {!list && !loaded.error && <Notice tone="hint">{t("Loading…")}</Notice>}
      <div className="quick-list">
        {(list ?? []).map((q, i) => (
          <div key={i} className="quick-row">
            <input value={q.label} placeholder={t("Label")} onChange={(e) => edit(i, { label: e.target.value })} />
            <textarea rows={2} value={q.text} placeholder={t("The prompt")} onChange={(e) => edit(i, { text: e.target.value })} />
            <label className="quick-scope">
              <input type="checkbox" checked={!!q.dir} onChange={(e) => edit(i, { dir: e.target.checked ? dir : "" })} /> {t("only {folder}", { folder })}
            </label>
            <Tip text={t("Remove")}>
              <button type="button" className="icon-btn danger" aria-label={t("Remove")} onClick={() => setList((l) => (l ?? []).filter((_, j) => j !== i))}>
                <Icon name="trash" size={14} />
              </button>
            </Tip>
          </div>
        ))}
      </div>
      <button type="button" className="btn sm" disabled={!list} onClick={() => setList((l) => [...(l ?? []), { label: "", text: "" }])}>
        <Icon name="plus" size={12} /> {t("Add")}
      </button>
      {(err || loaded.error) && <Notice tone="error">{err || loaded.error}</Notice>}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          {t("Cancel")}
        </button>
        <button type="submit" className="btn primary" disabled={busy || !list}>
          {t("Save")}
        </button>
      </div>
    </Dialog>
  );
}
