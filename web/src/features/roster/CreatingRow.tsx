// One worktree being made in the background, or one that failed and waits for Retry or Dismiss: a card-shaped row that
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

export function CreatingRow({ machine, creation: c, step, now, editable, share, group }: {
  machine: Machine;
  creation: Creation;
  step: number; // the spinner's frame
  now: number;
  editable?: boolean; // none for a viewer: Retry and Dismiss are the person's
  share: Sharing;
  group?: string; // the folder it stands under, while in one
}) {
  const hidden = share.folderHidden(machine.id, c.root);
  const title = hidden ? share.redact(t("new worktree")) : c.name || c.branch || t("new worktree");
  const branch = hidden || !c.branch || title === c.branch ? "" : c.branch;
  const failed = !!c.failed;
  return (
    <div className={`ws-item is-creating${failed ? " is-failed" : ""}${group ? " in-repo" : ""}`}>
      <div className="ws-main">
        <span className="ws-line">
          <span className="radar-mark" aria-hidden="true">{failed ? <Icon name="circle-x" size={12} /> : FRAMES[step % FRAMES.length]}</span>
          <span className="ws-name">{title}</span>
          <span className="ws-age">{shortAge(Date.parse(c.started), now)}</span>
        </span>
        <span className="ws-sub">
          {branch && (
            <span className="ws-branch">
              <Icon name="git-branch" size={12} />
              <span>{branch}</span>
            </span>
          )}
          <span className="ws-words">{failed ? share.redact(failedWords(c)) : stepWords(c.step)}</span>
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
      </div>
    </div>
  );
}
