// One file of the Changes lens's list: its row in a group — the fresh mark, its path, what stands on it (comments, a
// possible secret, the second opinion, a conflict), its counts and buttons, git's letter and the mark that it was
// viewed. Choosing it shows its diff in the detail beside the list.

import type { CSSProperties } from "react";
import { t, tn } from "@/lib/i18n";
import { basename, dirname, plural } from "@/lib/text";
import { FileIcon, Icon } from "@/ui";
import type { ReviewFile } from "./api";
import type { RowLook } from "./Diff";

export function FileRow({ file, look = {}, selected, onSelect, viewed, comments, secrets, opinions, reviewer }: {
  file: ReviewFile;
  look?: RowLook;
  selected: boolean;
  onSelect: () => void;
  viewed: boolean;
  comments: number; // the draft's comments on this file
  secrets: number; // what the secret check found on this file's lines
  opinions: number; // the second opinion's open comments on this file
  reviewer: string;
}) {
  const key = look.key ?? file.path;
  const stat = look.stat === undefined ? { added: file.added, removed: file.removed } : look.stat;
  return (
    <div className={`review-file${file.fresh ? " fresh" : ""}${selected ? " on" : ""}${look.conflict ? " conflict" : ""}`} data-key={key} style={look.depth ? ({ "--depth": look.depth } as CSSProperties) : undefined}>
      <div className="review-file-row">
        <button type="button" className="review-file-head" aria-current={selected ? "true" : undefined} onClick={onSelect}>
          {file.fresh && <span className="review-dot" title={t("Changed since you looked")} />}
          <FileIcon path={file.path} size={14} />
          <span className="review-path" title={look.name ? file.path : undefined}>
            {!look.name && <span className="review-dir">{dirname(file.path)}</span>}
            {look.name ?? basename(file.path)}
          </span>
          {viewed && (
            <span className="review-viewed-mark">
              <Icon name="eye" size={12} />
              <span className="sr-only">{t("Viewed")}</span>
            </span>
          )}
          {comments > 0 && (
            <span className="review-tag review-tag-comments" title={t("{comments} in the draft", { comments: plural(comments, "comment") })}>
              {comments}
            </span>
          )}
          {secrets > 0 && (
            <span className="review-tag review-tag-secret" title={tn(secrets, "{n} line looks like it holds a secret", "{n} lines look like they hold secrets")}>
              <Icon name="alert-triangle" size={12} /> {secrets}
            </span>
          )}
          {opinions > 0 && (
            <span className="review-tag review-tag-opinion" title={t("{comments} from {agent}'s second opinion", { comments: plural(opinions, "comment"), agent: reviewer })}>
              <Icon name="message" size={12} /> {opinions}
            </span>
          )}
          {look.conflict && (
            <span className="review-conflict-kind" title={look.conflict}>
              {look.conflict}
            </span>
          )}
        </button>
        <span className={`review-slot${look.actions ? " has-actions" : ""}`}>
          <span className="review-slot-quiet">
            {look.conflict ? null : file.untracked ? (
              <span className="review-tag">{t("new")}</span>
            ) : stat?.binary ? (
              <span className="review-counts">{t("binary")}</span>
            ) : stat ? (
              <span className="review-counts">
                +{stat.added} −{stat.removed}
              </span>
            ) : null}
          </span>
          {look.actions && <span className="review-row-actions">{look.actions}</span>}
        </span>
        <span className={`review-letter${look.letter ? ` is-${look.letter}` : ""}`} aria-hidden={!look.letter || undefined}>
          {look.letter}
        </span>
      </div>
    </div>
  );
}
