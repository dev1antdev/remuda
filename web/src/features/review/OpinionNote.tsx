// One comment of the second opinion: under its diff row, or in a list of its own when no row carries it — one line:
// its severity, the reviewer's name for a screen reader, the text (whole while opened) and the buttons to add it to
// the person's review or dismiss it from here.

import { useState } from "react";
import { Icon, Tip } from "@/ui";
import { t } from "@/lib/i18n";
import { severityWords, type OpinionComment } from "./opinion";

export function OpinionNote({ comment, reviewer, where, onAdopt, onDismiss }: {
  comment: OpinionComment;
  reviewer: string;
  where?: string; // the comment's address, for one listed apart from its row
  onAdopt: (comment: OpinionComment) => void;
  onDismiss: (id: number) => void;
}) {
  // a critical comment starts whole, so nothing of it is ever cut
  const [open, setOpen] = useState(comment.severity === "high");
  return (
    <div className={`review-opinion${comment.severity ? ` sev-${comment.severity}` : ""}`}>
      {comment.severity && <span className="review-opinion-sev">{severityWords(comment.severity)}</span>}
      {where && <span className="review-note-where">{where}</span>}
      <details className="review-opinion-text" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="sr-only">{reviewer} </span>
          {comment.text}
        </summary>
      </details>
      <span className="review-opinion-actions">
        <button type="button" className="btn sm" onClick={() => onAdopt(comment)}>
          <Icon name="plus" size={12} /> {t("Add to my review")}
        </button>
        <Tip text={t("Dismiss this comment")}>
          <button type="button" className="icon-btn sm" aria-label={t("Dismiss this comment")} onClick={() => onDismiss(comment.id)}>
            <Icon name="x" size={12} />
          </button>
        </Tip>
      </span>
    </div>
  );
}
