// The lens's other scope, after gitview: the branch's whole work against the branch it was cut from — its commits and
// what the working tree holds beyond them — read only, flat or as a tree; comments still go to the agent.

import type { CSSProperties, ReactNode } from "react";
import { t } from "@/lib/i18n";
import { Icon, Menu } from "@/ui";
import type { BaseView, ReviewFile } from "./api";
import type { RowLook } from "./Diff";
import { baseChoices, baseWords } from "./scope";
import { treeRows } from "./tree";

export const baseKey = (path: string) => `base:${path}`;
const FOLDER = "base:"; // the closed folders of this scope, among the lens's own

// baseOrder is the base scope's rows as the keys walk them, a closed folder's files left out
export function baseOrder(view: BaseView | null | undefined, tree: boolean, closed: ReadonlySet<string>): string[] {
  if (!view) return [];
  if (!tree) return view.files.map((file) => baseKey(file.path));
  return treeRows(view.files, (file) => file.path, closedHere(closed)).flatMap((row) => (row.kind === "file" ? [baseKey(row.item.path)] : []));
}

const closedHere = (closed: ReadonlySet<string>) => new Set([...closed].filter((key) => key.startsWith(FOLDER)).map((key) => key.slice(FOLDER.length)));

export function BaseFiles({ view, error, tree, closed, pinned, onPin, onFolder, fileRow }: {
  view: BaseView | null;
  error: string;
  tree: boolean;
  closed: ReadonlySet<string>;
  pinned: string; // the base the person pinned, "" for the one found
  onPin: (base: string) => void;
  onFolder: (key: string) => void;
  fileRow: (file: ReviewFile, look: RowLook) => ReactNode;
}) {
  if (error) return <div className="empty">{error}</div>;
  if (!view) return <div className="empty">{t("Finding the branch it was cut from…")}</div>;
  if (!view.base) return <div className="empty">{t("No branch to compare with: this branch has no remote and was cut from no main branch here.")}</div>;
  if (view.files.length === 0) return <div className="empty">{t("Nothing here differs from {base}.", { base: view.base })}</div>;
  const files = view.files.map((file) => ({ ...file, fresh: false }));
  const look = (file: ReviewFile, depth?: number, name?: string): RowLook => ({ key: baseKey(file.path), depth, name });
  const shut = closedHere(closed);
  return (
    <section className="review-group is-base">
      <span className="review-sub review-base-line">
        {baseWords(view)}
        {view.refs.length > 0 && (
          <Menu
            label={t("The branch to compare with")}
            tip={t("Pin the branch to compare with")}
            trigger={
              <button type="button" className="linkish review-base-pick">
                {pinned ? t("pinned") : t("change")} <Icon name="chevron-down" size={12} />
              </button>
            }
            items={() => baseChoices(view).map((choice) => ({ label: choice.label, hint: choice.hint, checked: choice.value === pinned, onSelect: () => onPin(choice.value) }))}
          />
        )}
      </span>
      <div className="review-group-head">
        <span className="review-group-title">{t("Changed against {base}", { base: view.base })}</span>
        <span className="badge quiet">{files.length}</span>
      </div>
      {!tree
        ? files.map((file) => fileRow(file, look(file)))
        : treeRows(files, (file) => file.path, shut).map((row) =>
            row.kind === "folder" ? (
              <button key={`folder:${row.path}`} type="button" className="review-folder" aria-expanded={!shut.has(row.path)} style={{ "--depth": row.depth } as CSSProperties} onClick={() => onFolder(FOLDER + row.path)}>
                <span className={`chevron${shut.has(row.path) ? "" : " open"}`}>
                  <Icon name="chevron-right" size={12} />
                </span>
                <Icon name="folder" size={12} />
                <span className="review-folder-name">{row.name}</span>
                <span className="badge quiet">{row.count}</span>
              </button>
            ) : (
              fileRow(row.item, look(row.item, row.depth, row.name))
            ),
          )}
    </section>
  );
}
