// One worktree being made in the background, or one that failed and waits for Retry or Dismiss: a herd-shaped row that
// opens nothing. Its branch and step are said on the second line; a failure wears the icon and git's own words.

import { act } from "@/app/act";
import { t, tc } from "@/lib/i18n";
import { Icon } from "@/ui";
import type { Creation, Machine } from "./api";
import { failedWords, stepWords } from "./creating";
import { FRAMES } from "./radar";
import { shortAge } from "./workspaces";
import type { Sharing } from "./useSharing";
import { dismissCreation, retryCreation } from "./worktree/api";

export function CreatingRow({ machine, creation: c, step, now, editable, share }: {
  machine: Machine;
  creation: Creation;
  step: number; // the spinner's frame
  now: number;
  editable?: boolean; // none for a viewer: Retry and Dismiss are the person's
  share: Sharing;
}) {
  const hidden = share.folderHidden(machine.id, c.root);
  const title = hidden ? share.redact(t("new worktree")) : c.name || c.branch || t("new worktree");
  const branch = hidden || !c.branch || title === c.branch ? "" : c.branch;
  const failed = !!c.failed;
  return (
    <div className={`herd-row is-creating${failed ? " is-failed" : ""}`}>
      <span className="herd-tile" aria-hidden="true">
        {failed ? <Icon name="circle-x" size={14} /> : <span className="herd-spinner">{FRAMES[step % FRAMES.length]}</span>}
      </span>
      <span className="herd-words">
        <span className="herd-title">{title}</span>
        <span className="herd-state">
          <span className="herd-state-word">{failed ? share.redact(failedWords(c)) : stepWords(c.step)}</span>
          {branch && <span className="herd-where">· {branch}</span>}
          {failed && editable && (
            <>
              <button type="button" className="linkish" onClick={() => void act(retryCreation(machine.id, c.id))}>
                {tc("worktree-action", "Retry")}
              </button>
              <button type="button" className="linkish" onClick={() => void act(dismissCreation(machine.id, c.id))}>
                {tc("worktree-action", "Dismiss")}
              </button>
            </>
          )}
        </span>
      </span>
      <span className="herd-side">
        <span className="herd-datum">{shortAge(Date.parse(c.started), now)}</span>
      </span>
    </div>
  );
}
