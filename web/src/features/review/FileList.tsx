// The Changes lens's list, in the column beside the detail on a wide lens and inside the head's picker on a narrow
// one: the uncommitted work in git's groups under the look's summary, the commits since it, the commit box and the
// commits not on the remote — or the branch's work against its base — and the draft's comments on files no longer
// listed.

import type { ReactNode } from "react";
import { t } from "@/lib/i18n";
import { plural } from "@/lib/text";
import { Empty, Notice } from "@/ui";
import type { BaseView, Review, ReviewFile } from "./api";
import { BaseFiles } from "./BaseFiles";
import { ChangeGroups } from "./ChangeGroups";
import { CommitBox } from "./CommitBox";
import type { RowLook } from "./Diff";
import type { DraftComment } from "./draft";
import { Note } from "./Hunk";
import type { BulkAction, ChangeRow, GroupId, RowAction } from "./groups";
import type { GroupLayout } from "./layout";
import { OutgoingCommits } from "./OutgoingCommits";
import { pullWords, isSubfolder, type Scope, type WriteGuard } from "./scope";
import type { SecretFinding } from "./secrets";
import { SinceCommits } from "./SinceCommits";
import type { SecretCheck } from "./useSecretCheck";

export function FileList({
  machineId, dir, scope, review, files, lastLookText, groups, layouts, tree, closed, base, baseError, pinned, onPin, whyNot, writing, busy, reading, guard, commitCheck, look, listed,
  onFolder, onUnfold, onBulk, onAction, fileRow, onCommitted, onJump, orphans, onRemove,
}: {
  machineId: string;
  dir: string;
  scope: Scope;
  review: Review | null;
  files: ReviewFile[];
  lastLookText: string;
  groups: Record<GroupId, ChangeRow[]>;
  layouts: GroupLayout[];
  tree: boolean;
  closed: ReadonlySet<string>;
  base: BaseView | null;
  baseError: string;
  pinned: string;
  onPin: (base: string) => void;
  whyNot: string; // why no write can run now, "" when they can
  writing: string | null; // the row or group a write is running for
  busy: string;
  reading: boolean; // the list on screen is read again
  guard: WriteGuard;
  commitCheck: SecretCheck;
  look: number;
  listed: string[];
  onFolder: (key: string) => void;
  onUnfold: (group: GroupId) => void;
  onBulk: (group: GroupId, action: BulkAction, paths: string[]) => void;
  onAction: (row: ChangeRow, action: RowAction) => void;
  fileRow: (file: ReviewFile, look: RowLook) => ReactNode;
  onCommitted: () => void;
  onJump: (finding: SecretFinding) => void;
  orphans: DraftComment[]; // the draft's comments on files no longer listed
  onRemove: (id: number) => void;
}) {
  const commits = review?.commits ?? [];
  const lastLook = review?.baseline ? new Date(review.baseline.at) : null;
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);
  const toPull = pullWords(review?.outgoing);
  return (
    <>
      {scope === "base" ? (
        <BaseFiles view={base} error={baseError} tree={tree} closed={closed} pinned={pinned} onPin={onPin} onFolder={onFolder} fileRow={fileRow} />
      ) : (
        <>
          <span className="review-sub">
            {lastLookText}
            {commits.length > 0 && ` · ${review?.commits_total ? t("the newest {n} of {total} commits", { n: commits.length, total: review.commits_total }) : plural(commits.length, "commit")}`}
            {files.length > 0 && ` · ${t("{files} uncommitted +{added} −{removed}", { files: plural(files.length, "file"), added, removed })}`}
            {toPull && ` · ${toPull}`}
          </span>
          <SinceCommits commits={commits} total={review?.commits_total} />
          <ChangeGroups
            layouts={layouts}
            tree={tree}
            whyNot={whyNot}
            writing={writing}
            closed={closed}
            onFolder={onFolder}
            onUnfold={onUnfold}
            onBulk={onBulk}
            onAction={onAction}
            fileRow={(row, rowLook) => fileRow(row.file, rowLook)}
          />
          {files.length === 0 && <Empty small icon="circle-check" title={commits.length > 0 ? t("Everything here is committed.") : lastLook ? t("Nothing has changed here since you looked.") : t("Nothing is uncommitted here.")} />}
          {review && (files.length > 0 || (review.outgoing?.total ?? 0) > 0) && (
            <CommitBox
              machineId={machineId}
              dir={dir}
              groups={groups}
              busy={busy}
              reading={reading}
              guard={guard}
              outgoing={review.outgoing}
              subfolder={isSubfolder(review.repo, dir)}
              look={look}
              check={commitCheck}
              listed={listed}
              onJump={onJump}
              onCommitted={onCommitted}
            />
          )}
          {review?.outgoing && <OutgoingCommits machineId={machineId} dir={dir} outgoing={review.outgoing} fileRow={fileRow} />}
        </>
      )}
      {review && orphans.length > 0 && (
        <div className="review-orphans">
          <Notice tone="hint">{t("Comments on files no longer in this list — still in the draft:")}</Notice>
          {orphans.map((comment) => (
            <Note key={comment.id} comment={comment} where={comment.line > 0 ? `${comment.file}:${comment.line}` : comment.file} onRemove={onRemove} />
          ))}
        </div>
      )}
    </>
  );
}
