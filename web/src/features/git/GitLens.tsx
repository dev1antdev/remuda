// The Git lens, after git-graph: a pane's checkout as a commit graph — every branch a lane in the theme's terminal
// colours, the labels, HEAD a ring on a tinted row, the uncommitted changes on top — a commit's details under it, and
// git's writes behind the menus, each asking first. A viewer reads the graph and opens no menu.

import { useCallback, useMemo, useRef, useState } from "react";
import { actions } from "@/app/store";
import { useFlavor } from "@/app/theme";
import { useNow } from "@/lib/clock";
import { copyText } from "@/lib/host";
import { usePref } from "@/lib/prefs";
import { errMsg } from "@/lib/text";
import { ansiPalette } from "@/lib/theme";
import { MenuAt, type MenuItem } from "@/ui";
import { runOp, type OpResult, type Ref, type Scope } from "./api";
import { CommitDetails } from "./CommitDetails";
import { GitEmpty, GitLoading, GitStopped } from "./GitStates";
import { GitHeader } from "./GitHeader";
import { GraphTable, type MenuPoint, type Pressed } from "./GraphTable";
import { rowCommit } from "./history";
import { menuFor, type Action, type Context, type Target } from "./menus";
import { PushHeldDialog } from "@/features/repos/PushHeldDialog";
import { OpDialog } from "./OpDialog";
import { asksFirst, doneWords, requestOf, type Values, type Writing } from "./ops";
import { syncRows } from "./syncMenu";
import { useHistory } from "./useHistory";
import { useSync } from "./useSync";
import { commitsWords, laneColors, operationWords, stoppedWords } from "./words";
import { t, tc } from "@/lib/i18n";

const SCOPE: Scope = { all: true, remotes: true };

export function GitLens({ machineId, dir, active, viewOnly, onChanges }: { machineId: string; dir: string; active: boolean; viewOnly: boolean; onChanges: () => void }) {
  const [scope, setScope] = usePref<Scope>("git.scope", SCOPE);
  const { history, state, error, loading, fetching, stale, more, loadMore, refresh } = useHistory(machineId, dir, scope, active);
  // the checkout on screen is a remembered one the server has not confirmed: no write lands on it until it is read again
  const hold = stale ? t("Reading the checkout again: a moment.") : "";
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: MenuPoint; items: MenuItem[]; key: number } | null>(null);
  const [dialog, setDialog] = useState<{ action: Writing; ctx: Context } | null>(null);
  const flavor = useFlavor();
  const colors = useMemo(() => laneColors(ansiPalette(flavor).colors), [flavor]);
  const now = useNow(60_000);
  const sync = useSync(machineId, dir, refresh, () => holdRef.current);
  const ctx: Context = { branch: state?.branch ?? "", head: state?.head ?? "", branches: history?.log.branches ?? [], dirty: state?.dirty ?? 0, tracked: state?.tracked ?? 0, tree: state?.tree ?? "" };

  const finished = useCallback(
    (action: Writing, values: Values, result: OpResult) => {
      setDialog(null);
      if (result.ok) actions.notify(doneWords(action, values), { brief: true });
      else if (result.operation) actions.notify(`${stoppedWords(result.operation, result.conflicts ?? 0)} ${t("Resolve them in Changes, or abort it.")}`, { error: true });
      else actions.notify(result.output || t("git refused."), { error: true });
      refresh();
    },
    [refresh],
  );

  // ctx is the context the menu was opened with, never the latest: a HEAD that moved meanwhile is refused by the server
  const act = (action: Action, opened: Context = ctx) => {
    if (action.type === "copy") return void copyText(action.text).then((ok) => actions.notify(ok ? t("Copied {text}", { text: action.text }) : t("Could not copy"), { brief: true, error: !ok }));
    if (action.type === "changes") return onChanges();
    if (holdRef.current) return actions.notify(holdRef.current, { error: true });
    if (asksFirst(action, opened)) return setDialog({ action, ctx: opened });
    runOp(machineId, dir, requestOf(action, {}, opened)).then(
      (result) => finished(action, {}, result),
      (e) => actions.notify(errMsg(e), { error: true }),
    );
  };

  const targetOf = (pressed: Pressed): Target | null => {
    if (!history) return null;
    const commit = rowCommit(history, pressed.index);
    if (!commit) return { kind: "uncommitted" };
    if (pressed.ref && pressed.ref.kind !== "head") return { kind: pressed.ref.kind, name: pressed.ref.name, hash: commit.hash };
    return { kind: "commit", hash: commit.hash, subject: commit.subject, parents: commit.parents };
  };

  const showMenu = (target: Target | null, at: MenuPoint) => {
    if (!target || holdRef.current) return; // the checkout is read again: no menu opens
    const captured = ctx;
    const items: MenuItem[] = menuFor(target, ctx).map((row) => ("sep" in row ? { sep: true } : { label: row.label, icon: row.icon, danger: row.danger, onSelect: () => act(row.action, captured) }));
    setMenu({ at, items, key: Date.now() });
  };

  const openMenu = (pressed: Pressed, at: MenuPoint) => showMenu(targetOf(pressed), at);

  const pick = (index: number) => {
    if (!history) return;
    const commit = rowCommit(history, index);
    if (!commit) return viewOnly ? undefined : onChanges();
    setSelected((was) => (was === commit.hash ? null : commit.hash));
  };

  // a key moving the selection: the commit is picked, never toggled off
  const selectAt = (index: number) => {
    const commit = history && rowCommit(history, index);
    if (commit) setSelected(commit.hash);
  };

  const checkout = (ref: { kind: Ref["kind"]; name: string }) => {
    if (ref.kind === "branch") return ref.name !== ctx.branch && act({ type: "checkout", name: ref.name });
    const branch = ref.name.slice(ref.name.indexOf("/") + 1);
    if (branch === ctx.branch) return;
    act(ctx.branches.includes(branch) ? { type: "checkout", name: branch } : { type: "checkout-remote", name: ref.name, branch });
  };

  const abort = () => {
    const operation = state?.operation;
    if (!operation) return;
    if (holdRef.current) return actions.notify(holdRef.current, { error: true });
    actions.ask(t("Abort {what}? The checkout goes back to where it stood before it began, and the conflicts you resolved are lost.", { what: operationWords(operation).toLowerCase() }), tc("git", "Abort"), () =>
      runOp(machineId, dir, { op: "abort", operation, operation_id: state.operation_id, head: ctx.head, branch: ctx.branch }).then(
        (result) => {
          actions.notify(result.ok ? t("Aborted") : result.output || t("git refused."), { brief: result.ok, error: !result.ok });
          refresh();
        },
        (e) => actions.notify(errMsg(e), { error: true }),
      ),
    );
  };

  const picked = selected && history ? history.commits.find((c) => c.hash === selected) : undefined;
  // a ref in the commit's details opens the same menu as its label in the row
  const openRefMenu = (ref: { kind: Ref["kind"]; name: string }, at: MenuPoint) => {
    if (picked && ref.kind !== "head") showMenu({ kind: ref.kind, name: ref.name, hash: picked.hash }, at);
  };
  const body = !dir ? (
    <GitEmpty icon="folder" title={t("No folder")} body={t("This pane has no folder, so there is no history to show.")} />
  ) : error && !history ? (
    <GitEmpty icon="alert-triangle" title={t("Can't read the history")} body={error} />
  ) : loading && !history ? (
    <GitLoading />
  ) : !history?.log.repo ? (
    <GitEmpty icon="folder" title={t("Not a git repository")} body={t("{dir} is not inside a git repository.", { dir })} />
  ) : history.log.error ? (
    <GitEmpty icon="alert-triangle" title={t("Can't read the history")} body={history.log.error} />
  ) : !history.rows.length ? (
    <GitEmpty icon="git-commit" title={t("No commits yet")} body={t("Make the first commit and it shows up here.")} />
  ) : (
    <GraphTable
      history={history}
      colors={colors}
      remotes={scope.remotes}
      selected={selected}
      now={now}
      dirty={state?.dirty ?? 0}
      menus={!viewOnly}
      more={more}
      onPick={pick}
      onSelect={selectAt}
      onMenu={openMenu}
      onCheckout={checkout}
      onMore={() => void loadMore()}
    />
  );
  return (
    <div className="git-lens" onKeyDown={(e) => e.key === "Escape" && selected && !e.defaultPrevented && setSelected(null)}>
      <GitHeader branch={state?.branch} head={state?.head} scope={scope} onScope={setScope} count={history?.log.repo ? commitsWords(history.commits.length, history.log.more) : "…"} fetching={fetching || !!sync.running} sync={viewOnly || !dir ? undefined : syncRows(state?.branch ?? "", sync.running, (action, noVerify) => void sync.run(action, undefined, noVerify))} onRefresh={refresh} />
      {state?.operation && <GitStopped operation={state.operation} conflicts={state.conflicts} readOnly={viewOnly} onAbort={abort} onChanges={onChanges} />}
      {body}
      {picked && <CommitDetails key={picked.hash} machineId={machineId} dir={dir} commit={picked} remotes={scope.remotes} now={now} onRef={viewOnly ? undefined : openRefMenu} onClose={() => setSelected(null)} />}
      {menu && <MenuAt key={menu.key} at={menu.at} items={menu.items} label={t("Git")} onClose={() => setMenu(null)} />}
      {sync.held && <PushHeldDialog held={{ outcome: sync.held }} name={sync.name} onClose={sync.dropHeld} onPush={() => void sync.run("push", sync.held ?? undefined)} />}
      {dialog && <OpDialog machineId={machineId} dir={dir} action={dialog.action} ctx={dialog.ctx} changes={state?.changes} onDone={(result, values) => finished(dialog.action, values, result)} onClose={() => setDialog(null)} />}
    </div>
  );
}
