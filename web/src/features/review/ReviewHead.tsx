// The Changes lens's head: one row of controls — what the lens compares (a menu, or on a narrow lens the file
// picker's count), the counts, the branch, the keys on a wide lens — and a ··· menu of words for the view's switches
// and the buttons that act on the whole folder.

import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import { Icon, Menu, Popover, type MenuItem } from "@/ui";
import { plural } from "@/lib/text";
import type { BaseView, Review } from "./api";
import { KEYS } from "./keys";
import type { Scope } from "./scope";

export function ReviewHead({
  review, base, scope, onScope, narrow, picking, onPicking, list, split, onSplit, tree, onTree, onLookAgain, opinionRunning, onAskOpinion, onUndo, marking, held, onMark,
}: {
  review: Review | null;
  base: BaseView | null; // the base scope's read, null while it comes
  scope: Scope;
  onScope: (scope: Scope) => void;
  narrow: boolean;
  picking: boolean;
  onPicking: (open: boolean) => void;
  list: ReactNode; // the file list the narrow lens's picker shows
  split: boolean;
  onSplit: () => void;
  tree: boolean;
  onTree: () => void;
  onLookAgain: () => void;
  opinionRunning: boolean;
  onAskOpinion: () => void;
  onUndo?: () => void; // an agent's turn here taken back; none without a person's agent to undo
  marking: boolean;
  held: string; // why Mark reviewed is off now (the list is read again), "" when it is not
  onMark: () => void;
}) {
  const files = review?.files ?? [];
  const commits = review?.commits ?? [];
  const nothing = !files.length && !commits.length;
  const listed = scope === "base" ? (base?.files ?? []) : files;
  const added = listed.reduce((sum, file) => sum + file.added, 0);
  const removed = listed.reduce((sum, file) => sum + file.removed, 0);
  const branch = review?.branch || t("detached");
  const scopes: MenuItem[] = [
    { id: "scope-uncommitted", label: t("Uncommitted"), checked: scope === "uncommitted", onSelect: () => onScope("uncommitted") },
    { id: "scope-base", label: t("vs base"), checked: scope === "base", onSelect: () => onScope("base") },
  ];
  const more: MenuItem[] = [
    ...(narrow ? [...scopes, { sep: true } as const] : [{ id: "columns", label: t("Two columns"), checked: split, onSelect: onSplit }]),
    { id: "tree", label: t("Files as a tree of folders"), checked: tree, onSelect: onTree },
    { sep: true },
    { id: "look-again", icon: "refresh-cw", label: t("Look again"), onSelect: onLookAgain },
    ...(onUndo ? [{ id: "undo", icon: "undo" as const, label: t("Undo a turn…"), onSelect: onUndo }] : []),
    {
      id: "second-opinion",
      icon: "message",
      label: t("Second opinion…"),
      disabled: nothing || opinionRunning,
      hint: opinionRunning ? t("A second opinion is on its way: wait for its answer, or close its tab") : undefined,
      onSelect: onAskOpinion,
    },
    { id: "mark-reviewed", icon: "check", label: t("Mark reviewed"), disabled: marking || nothing || !!held, hint: held || undefined, onSelect: onMark },
  ];
  return (
    <div className="review-head">
      {narrow ? (
        <Popover
          trigger={
            <button type="button" className="btn review-picker-pick">
              <Icon name="folder" size={14} /> {plural(listed.length, "file")} <Icon name="chevron-down" size={12} />
            </button>
          }
          open={picking}
          onOpenChange={onPicking}
          label={t("Files")}
          className="review-picker"
          align="start"
        >
          {list}
        </Popover>
      ) : (
        <Menu label={t("What the lens compares")} align="start" items={scopes} trigger={<button type="button" className="btn review-scope-pick">{scope === "base" ? t("vs base") : t("Uncommitted")} <Icon name="chevron-down" size={12} /></button>} />
      )}
      {listed.length > 0 && (
        <span className="review-counts">
          +{added} −{removed}
        </span>
      )}
      <span className="review-branch" title={branch}>
        <Icon name="git-branch" size={12} />
        <span className="review-branch-name">{branch}</span>
      </span>
      <span className="review-keys" aria-hidden="true">
        {KEYS.map(([first, second, what]) => (
          <span key={what}>
            <kbd>{first}</kbd>
            {second && <kbd>{second}</kbd>} {t(what)}
          </span>
        ))}
      </span>
      <Menu
        label={t("More")}
        tip={t("More")}
        trigger={
          <button type="button" className="icon-btn review-more" aria-label={t("More")}>
            <Icon name="more" size={16} />
          </button>
        }
        items={more}
      />
    </div>
  );
}
