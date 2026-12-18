// The bar at the foot of the Changes lens: how many files were marked viewed, then — when an agent can be told —
// the draft's comments with Clear and Send, and the two verdicts, which open their dialog.

import { plural } from "@/lib/text";
import { Icon, Tip } from "@/ui";
import type { Verdict } from "./api";
import { t } from "@/lib/i18n";

export function DraftBar({ progress, canComment, comments, agent, otherAgents, sending, held, onClear, onSend, onPick, onVerdict }: {
  progress: { viewed: number; total: number } | null; // the work's per-file progress, null where there are no files
  canComment: boolean; // an agent stands to be told
  comments: number;
  agent: string; // the pane's agent, "" for a shell pane
  otherAgents: boolean; // agents besides this pane's to send the comments to
  sending: boolean;
  held: string; // why no send may go now (the list is read again), "" when one may
  onClear: () => void;
  onSend: () => void; // to the pane's agent, with no verdict
  onPick: () => void; // to an agent picked in a dialog
  onVerdict: (verdict: Verdict) => void;
}) {
  if (!progress && !canComment) return null;
  return (
    <div className="review-draft-bar">
      {progress && (
        <span className="review-progress">
          <Icon name="eye" size={14} /> {t("Viewed {n} of {total}", { n: progress.viewed, total: progress.total })}
        </span>
      )}
      {canComment && (
        <>
          <span className="review-draft-count">
            {comments > 0 && (
              <>
                <Icon name="message" size={14} /> {plural(comments, "comment")}
              </>
            )}
          </span>
          {comments > 0 && (
            <>
              <button type="button" className="linkish" onClick={onClear}>
                {t("Clear")}
              </button>
              {agent ? (
                <>
                  <button type="button" className="btn" disabled={sending || !!held} title={held || t("Send the comments to {agent}, with no verdict", { agent })} onClick={onSend}>
                    <Icon name="send" size={12} /> {t("Send")}
                  </button>
                  {otherAgents && (
                    <Tip text={t("Send the comments to another agent")}>
                      <button type="button" className="icon-btn" aria-label={t("Send the comments to another agent")} disabled={sending || !!held} onClick={onPick}>
                        <Icon name="chevron-down" size={14} />
                      </button>
                    </Tip>
                  )}
                </>
              ) : (
                <button type="button" className="btn" disabled={sending || !!held} title={held || t("Send the comments to an agent, with no verdict")} onClick={onPick}>
                  <Icon name="send" size={12} /> {t("Send…")}
                </button>
              )}
            </>
          )}
          <span className="review-verdicts">
            <button type="button" className="btn" disabled={!!held} onClick={() => onVerdict("changes")} title={held || t("Tell the agent what to change: the comments and a note go to it, and the next look starts from now")}>
              <Icon name="x" size={12} /> {t("Reject…")}
            </button>
            <button type="button" className="btn primary" disabled={!!held} onClick={() => onVerdict("approved")} title={held || t("Tell the agent the changes are reviewed and it can carry on; the next look starts from now")}>
              <Icon name="check" size={12} /> {t("Approve…")}
            </button>
          </span>
        </>
      )}
    </div>
  );
}
