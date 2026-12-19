// The selected file beside the list: its head — the side it shows, its counts, the Viewed toggle and the buttons that
// open it — a note per collision on its lines, and its diff: a conflict's blocks, or the hunks read for the side
// compared. A file picked from the list settles its first change into view. An empty state when nothing is selected.

import { useEffect, useId, useState, type ReactNode } from "react";
import { usePeerName } from "@/features/roster/CollisionMark";
import { orderWords } from "@/features/roster/collide";
import { t } from "@/lib/i18n";
import { basename, dirname } from "@/lib/text";
import { Empty, FileIcon, Icon, Notice, Tip } from "@/ui";
import type { DiffFrom, DiffRead, ReviewFile } from "./api";
import { ConflictView } from "./ConflictView";
import { FileDiff, type SourceRead } from "./Diff";
import type { DraftComment } from "./draft";
import { groupTitle } from "./groups";
import type { DiffRow } from "./hunks";
import type { NewComment } from "./Hunk";
import type { OpinionComment } from "./opinion";
import { fileCollisionLine, type FileCollision } from "./risks";
import type { SecretFinding } from "./secrets";
import type { Shown } from "./selection";
import { useFirstChange } from "./useFirstChange";
import type { ViewedState } from "./viewed";

// fileOf is the file a shown item stands for, its own one for a commit's path
const fileOf = (shown: Shown): ReviewFile => (shown.kind === "work" ? shown.row.file : shown.kind === "base" ? shown.file : { path: shown.path, added: 0, removed: 0, fresh: false });

// countsOf is what the head says of the file's lines: its side's counts, new, binary, or nothing for a conflict or a commit
function countsOf(shown: Shown): ReactNode {
  if (shown.kind === "commit" || (shown.kind === "work" && shown.row.group === "conflict")) return null;
  const file = fileOf(shown);
  const stat = shown.kind === "work" ? shown.row.stat : { added: file.added, removed: file.removed };
  if (file.untracked) return <span className="review-tag">{t("new")}</span>;
  if (stat?.binary) return <span className="review-counts">{t("binary")}</span>;
  return stat ? (
    <span className="review-counts">
      +{stat.added} −{stat.removed}
    </span>
  ) : null;
}

// FileCollisionNote is one collision on the selected file, above its diff: one line naming the base's lines and the
// peer, and a disclosure that reads which workspace lands first
function FileCollisionNote({ item, peer }: { item: FileCollision; peer: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Notice tone={item.overlap.lines ? "warn" : "info"} icon="zap" className="review-file-collision">
      <span className="review-file-collision-row">
        <span className="review-file-collision-line">{fileCollisionLine(item, peer)}</span>
        <button type="button" className="linkish review-file-collision-why" aria-expanded={open} aria-controls={id} onClick={() => setOpen((was) => !was)}>
          {t("Who lands first")}
        </button>
      </span>
      <span id={id} className="review-file-collision-order" hidden={!open}>
        {orderWords(item.collision, peer)}
      </span>
    </Notice>
  );
}

export function Detail({ shown, empty, machineId, dir, split, settle, short, editor, load, loadSource, onLoaded, canComment, draft, onComment, onRemove, opinion, reviewer, onAdopt, onDismissOpinion, secrets, collisions, viewed, onViewed, onOpen, onCode }: {
  shown: Shown | null;
  empty: string; // what to say when nothing is selected, "" for nothing
  machineId: string;
  dir: string;
  split: boolean; // one column or two
  settle: boolean; // picked from the list: its first change is brought into view
  short: boolean; // the lens scrolls as one: nothing is brought into view
  editor: boolean; // the machine has code-server for the per-file button
  load: (path: string, from: DiffFrom) => Promise<DiffRead>;
  loadSource: (path: string) => Promise<SourceRead>;
  onLoaded: (key: string) => void; // the diff, or the conflict's blocks, are on screen
  canComment: boolean;
  draft: DraftComment[];
  onComment: (file: string, comment: NewComment) => void;
  onRemove: (id: number) => void;
  opinion: OpinionComment[]; // the second opinion's open comments on this file
  reviewer: string;
  onAdopt: (comment: OpinionComment, row?: DiffRow) => void;
  onDismissOpinion: (id: number) => void;
  secrets: SecretFinding[]; // what the secret check found on this file's lines, their rows marked
  collisions: FileCollision[]; // other checkouts changing this file, the same lines first
  viewed: ViewedState | null; // null outside the uncommitted work
  onViewed: () => void;
  onOpen: (line?: number) => void;
  onCode?: () => void;
}) {
  const peerName = usePeerName();
  const first = useFirstChange(settle, short);
  const conflict = shown?.kind === "work" && shown.row.group === "conflict";
  const key = shown?.key;
  useEffect(() => {
    if (conflict && key) onLoaded(key);
  }, [conflict, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return <div className="review-detail">{empty ? <Empty small icon="circle-check" title={empty} /> : null}</div>;
  const path = shown.kind === "work" ? shown.row.file.path : shown.kind === "base" ? shown.file.path : shown.path;
  const from: DiffFrom = shown.kind === "work" ? shown.row.from : shown.from;
  const kind = shown.kind === "work" ? groupTitle(shown.row.group) : shown.kind === "base" ? t("vs base") : shown.sha.slice(0, 7);
  const marked = viewed === "baseline" || viewed === "marked";
  return (
    <div className="review-detail" ref={first.ref}>
      <div className="review-detail-head">
        <FileIcon path={path} size={14} />
        <span className="review-detail-path" title={path}>
          <span className="review-dir">{dirname(path)}</span>
          {basename(path)}
        </span>
        <span className="badge quiet review-detail-kind">{kind}</span>
        {countsOf(shown)}
        {viewed && (
          <Tip text={viewed === "baseline" ? t("Unchanged since you looked: counted as viewed") : t("Mark it viewed on this device; an edit to the file clears it")}>
            <button type="button" className={`btn sm review-viewed${marked ? " on" : ""}`} aria-pressed={marked} aria-disabled={viewed === "baseline" || undefined} onClick={viewed === "baseline" ? undefined : onViewed}>
              <Icon name="eye" size={12} /> {t("Viewed")}
            </button>
          </Tip>
        )}
        <Tip text={t("Open the file in the viewer")}>
          <button type="button" className="icon-btn sm review-open" aria-label={t("Open the file")} onClick={() => onOpen()}>
            <Icon name="external-link" size={12} />
          </button>
        </Tip>
        {onCode && (
          <Tip text={t("Open the file in Code (VS Code on this machine)")}>
            <button type="button" className="icon-btn sm" aria-label={t("Open in Code")} onClick={onCode}>
              <Icon name="code" size={12} />
            </button>
          </Tip>
        )}
      </div>
      {collisions.map((item) => (
        <FileCollisionNote key={`${item.collision.with.machine}|${item.collision.with.workspace}|${item.overlap.path}`} item={item} peer={peerName(item.collision, machineId).full} />
      ))}
      {conflict ? (
        <ConflictView machineId={machineId} dir={dir} path={path} split={split} />
      ) : (
        <FileDiff
          path={path}
          from={from}
          onLoaded={() => {
            onLoaded(shown.key);
            first.drawn();
          }}
          load={load}
          loadSource={loadSource}
          split={split}
          canComment={canComment}
          draft={draft}
          onComment={onComment}
          onRemove={onRemove}
          opinion={opinion}
          reviewer={reviewer}
          onAdopt={onAdopt}
          onDismissOpinion={onDismissOpinion}
          secrets={secrets}
        />
      )}
    </div>
  );
}
