// The Changes lens: a workspace folder's uncommitted work in git's groups — conflicts, staged, unstaged, untracked — with
// the files moved since the last look marked, the commits since that look and the ones not on the remote, a commit box,
// and the branch's whole work against its base as another scope. The list stands beside the selected file's diff on a
// wide lens, or behind a picker on a narrow one (one column always); the warning, the collisions and the second opinion
// stay in a strip above the diff, and comments on diff lines gather into a draft that goes to the pane's agent.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { actions, app } from "@/app/store";
import { useAgentTargets } from "@/features/agents/useAgentTargets";
import { fsText } from "@/features/files/api";
import { useRoster } from "@/features/roster/useRoster";
import { isTouch, usePref } from "@/lib/prefs";
import { memory, useQuery } from "@/lib/query";
import { basename } from "@/lib/text";
import { joinPath } from "@/lib/pathname";
import { Empty, Notice, useTimedNotice } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";
import { fetchBase, fetchReview, fetchReviewDiff, type DiffFrom, type Review as ReviewData, type ReviewFile } from "./api";
import { baseOrder } from "./BaseFiles";
import { useCollisions } from "./CollisionNotice";
import { Detail } from "./Detail";
import { FileList } from "./FileList";
import { FileRow } from "./FileRow";
import { useDraft } from "./useDraft";
import { rowFor, rowsOf, type GroupId } from "./groups";
import { useReviewKeys } from "./keys";
import { layoutGroups, visibleKeys } from "./layout";
import { OpinionDialog } from "./OpinionDialog";
import type { OpinionComment } from "./opinion";
import { fileCollisions } from "./risks";
import { selectedKey, shownOf, type At } from "./selection";
import { busyAgent, emptyWords, isSubfolder, lastLookWords, readingWords, summaryMark, whyNotWrite, type Scope, type WriteGuard } from "./scope";
import type { SecretFinding } from "./secrets";
import { useLensWrites } from "./useLensWrites";
import { useNarrow } from "./useNarrow";
import { useOpinion } from "./useOpinion";
import { useSecretCheck } from "./useSecretCheck";
import { useViewed } from "./useViewed";
import { ReviewFoot } from "./ReviewFoot";
import { ReviewHead } from "./ReviewHead";
import { RiskStrip } from "./RiskStrip";
import type { RowLook } from "./Diff";
import { t } from "@/lib/i18n";

export type { DraftComment } from "./draft";

const NO_OPINION: OpinionComment[] = [];
const NO_SECRETS: SecretFinding[] = [];
// summaries is the page's memory of the lens's last read per folder: a pane or a tab switched back to draws it at once,
// and until the fresh answer lands the lens holds its writes.
const summaries = memory<ReviewData>(16);

const toggled = <T,>(set: ReadonlySet<T>, item: T): Set<T> => {
  const next = new Set(set);
  if (!next.delete(item)) next.add(item);
  return next;
};

export default function Review({ machineId, paneId, dir, agent, onSeen, active = true, editor = true }: {
  machineId: string;
  paneId: string;
  dir: string;
  agent: string; // "" for a shell pane
  onSeen?: () => void;
  active?: boolean; // the lens on screen: its keys listen
  editor?: boolean; // the machine has code-server for the per-file button (a Windows PC has none)
}) {
  const agents = useAgentTargets();
  const roster = useRoster();
  const onOpenFile = (path: string, line?: number) => actions.openFile(machineId, paneId, { path, line });
  const [split, setSplit] = usePref("review.split", !isTouch);
  const [tree, setTree] = usePref("review.tree", false);
  const [pinned, setPinned] = usePref(`review.base:${machineId}|${dir}`, "");
  const [scope, setScope] = useState<Scope>("uncommitted");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [unfolded, setUnfolded] = useState<ReadonlySet<GroupId>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const [actionError, setActionError] = useState("");
  const [chosen, setChosen] = useState<string | null>(null); // the file the person picked, by its list key
  const [picked, setPicked] = useState<{ key: string; look: number } | null>(null); // the row the person picked in the list, at which look
  const [picking, setPicking] = useState(false); // the narrow lens's file picker is open
  const [look, setLook] = useState(0); // a new look re-reads the summaries and the selected diff
  const { narrow, short, measure } = useNarrow();
  const root = useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      measure(node);
    },
    [measure],
  );
  const undone = app.use((s) => s.undone); // an undo from the page changed a folder: this one is looked at again
  const [undoneSeen, setUndoneSeen] = useState(undone);
  if (undone !== undoneSeen) {
    setUndoneSeen(undone);
    setLook((count) => count + 1);
  }
  const [notice, showNotice] = useTimedNotice(5000);

  const { data: review, error: fetchError, stale } = useQuery<ReviewData>(() => fetchReview(machineId, dir), [machineId, dir, look], {
    remember: { in: summaries, key: `${machineId}|${dir}` },
  });
  const { data: base, error: baseError } = useQuery(() => (scope === "base" ? fetchBase(machineId, dir, pinned) : Promise.resolve(undefined)), [scope, machineId, dir, pinned, look], { enabled: scope === "base", keep: true });
  const error = actionError || fetchError || review?.error || "";
  const lookAgain = () => setLook((count) => count + 1);
  const loadDiff = useCallback((path: string, from: DiffFrom) => fetchReviewDiff(machineId, dir, path, from), [machineId, dir]); // stable: the detail's query keys on it
  const loadSource = useCallback((path: string) => fsText(machineId, `${dir}/${path}`), [machineId, dir]); // the file itself, for the lines around a hunk

  const files = useMemo(() => review?.files ?? [], [review]);
  const commits = review?.commits ?? [];
  const lastLook = review?.baseline ? new Date(review.baseline.at) : null;
  const looked = !!review?.baseline;
  const groups = useMemo(() => rowsOf(files), [files]);
  const layouts = useMemo(() => layoutGroups(groups, { tree, closed, looked, unfolded }), [groups, tree, closed, looked, unfolded]);
  const candidates = useMemo(() => (scope === "base" ? baseOrder(base, tree, closed) : visibleKeys(layouts)), [scope, base, tree, closed, layouts]);
  const listed = useMemo(() => files.map((file) => file.path), [files]);
  const machine = roster.machines.find((candidate) => candidate.id === machineId);
  const busy = busyAgent(machine, review?.repo, dir, (kind) => VENDOR_NAME[kind] ?? kind) || review?.busy || "";
  const reading = stale && review !== null; // on screen, not read again yet
  const held = reading ? readingWords() : "";
  const whyNot = whyNotWrite(busy, reading);
  const holdRef = useRef(held);
  holdRef.current = held;
  const markRef = useRef(summaryMark(review ?? null));
  markRef.current = summaryMark(review ?? null);
  const guard = useMemo<WriteGuard>(() => ({ hold: () => holdRef.current, mark: () => markRef.current }), []);
  const draft = useDraft({ machineId, dir, agent, review: review ?? null, files: listed, guard, onError: setActionError, onDone: showNotice });
  const second = useOpinion({ machineId, dir, look, active, files: listed, addComment: draft.addComment, onError: setActionError });
  const check = useSecretCheck(machineId, dir);
  const commitCheck = useSecretCheck(machineId, dir);
  const marks = check.scan ? check.marks : commitCheck.marks;
  const writes = useLensWrites({ machineId, dir, guard, onDone: () => (lookAgain(), onSeen?.()), onError: setActionError });
  const collisions = useCollisions(machineId, dir);
  const view = useViewed(machineId, dir, review ?? null);

  const at: At = { groups, base, outgoing: review?.outgoing };
  const selected = selectedKey(chosen, scope, at, candidates);
  const keys = useReviewKeys({
    active,
    root: rootRef,
    files: candidates,
    selected,
    setSelected: (key) => {
      setChosen(key);
      setPicked(null);
    },
    onOpen: (key, line) => onOpenFile(joinPath(dir, key.slice(key.indexOf(":") + 1)), line),
    toggleSplit: () => setSplit((on) => !on),
    narrow,
  });
  // a key or a finding moves the selection: on a wide lens the list follows it
  useEffect(() => {
    if (narrow || !selected) return;
    rootRef.current?.querySelector<HTMLElement>(".review-nav .review-file.on")?.scrollIntoView({ block: "nearest" });
  }, [narrow, selected]);
  // a finding clicked in a secret check: the dialog gives way to its row, selected, in view and focused
  const showFinding = (finding: SecretFinding) => {
    draft.closeVerdict();
    const row = rowFor(groups, finding.file);
    if (!row) return;
    setScope("uncommitted");
    setPicking(false);
    if (looked && !row.file.fresh) setUnfolded((shown) => new Set([...shown, row.group]));
    keys.reveal(row.key, finding.line);
  };

  if (review === null && !error) return <div className="empty">{t("Looking at the folder…")}</div>;
  if (review && !review.repo) return <Empty icon="folder" title={t("{folder} is not a git checkout — nothing to review.", { folder: basename(dir) })} />;

  const shown = shownOf(selected, at);
  const columns = split && !narrow; // a narrow lens is always one column
  const path = shown ? (shown.kind === "work" ? shown.row.file.path : shown.kind === "base" ? shown.file.path : shown.path) : "";
  const lastLookText = lastLookWords(review ?? null, lastLook);
  const emptyText = emptyWords(scope, files.length, commits.length, looked, base?.files.length ?? 0);
  const progress = files.length > 0 ? { viewed: view.viewed, total: view.total } : null;
  const select = (key: string) => {
    setChosen(key);
    setPicked({ key, look });
    setPicking(false);
  };
  const fileRow = (file: ReviewFile, rowLook: RowLook) => {
    const key = rowLook.key ?? file.path;
    const opinion = second.perFile.get(file.path) ?? NO_OPINION;
    const work = shownOf(key, at)?.kind === "work";
    const viewed = work && ["baseline", "marked"].includes(view.stateOf(file));
    return (
      <FileRow
        key={`${key}|${look}`}
        file={file}
        look={rowLook}
        selected={selected === key}
        onSelect={() => select(key)}
        viewed={viewed}
        comments={draft.forFile(file.path).length}
        secrets={(marks.get(file.path) ?? NO_SECRETS).length}
        opinions={opinion.length}
        reviewer={second.reviewer}
      />
    );
  };
  const list = (
    <FileList
      machineId={machineId}
      dir={dir}
      scope={scope}
      review={review ?? null}
      files={files}
      lastLookText={lastLookText}
      groups={groups}
      layouts={layouts}
      tree={tree}
      closed={closed}
      base={base ?? null}
      baseError={baseError ?? ""}
      pinned={pinned}
      onPin={setPinned}
      whyNot={whyNot}
      writing={writes.writing}
      busy={busy}
      reading={reading}
      guard={guard}
      commitCheck={commitCheck}
      look={look}
      listed={listed}
      onFolder={(key) => setClosed((shut) => toggled(shut, key))}
      onUnfold={(group) => setUnfolded((shown) => toggled(shown, group))}
      onBulk={writes.onBulk}
      onAction={writes.onAction}
      fileRow={fileRow}
      onCommitted={() => (lookAgain(), onSeen?.())}
      onJump={showFinding}
      orphans={draft.orphans}
      onRemove={draft.removeComment}
    />
  );

  return (
    <div className={`review${narrow ? " is-narrow" : ""}${short ? " is-short" : ""}`} ref={root}>
      <ReviewHead
        review={review}
        base={base ?? null}
        scope={scope}
        onScope={(next) => (setScope(next), setChosen(null), setPicked(null))}
        narrow={narrow}
        picking={picking}
        onPicking={setPicking}
        list={list}
        split={split}
        onSplit={() => setSplit((on) => !on)}
        tree={tree}
        onTree={() => setTree((on) => !on)}
        onLookAgain={lookAgain}
        opinionRunning={second.running}
        onAskOpinion={() => second.setAsking(true)}
        onUndo={() => actions.openDialog({ kind: "undo-turn", machineId, dir })}
        marking={draft.marking}
        held={held}
        onMark={() => void draft.markSilently(() => (lookAgain(), onSeen?.()))}
      />
      {error && (
        <Notice tone="error" onDismiss={() => setActionError("")}>
          {error}
        </Notice>
      )}
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="review-split">
        {!narrow && <div className="review-nav">{list}</div>}
        <div className="review-main">
          <RiskStrip
            machineId={machineId}
            settings={review?.settings}
            collisions={collisions}
            opinion={second.opinion}
            reviewer={second.reviewer}
            asking={second.askingPerson}
            apart={second.apart}
            moved={second.moved}
            onAdopt={second.adopt}
            onAdoptAll={second.adoptAll}
            onDismiss={second.dismissOne}
            onDismissAll={second.dismissAll}
          />
          <Detail
            key={`${selected ?? ""}|${look}`}
            shown={shown}
            empty={emptyText}
            machineId={machineId}
            dir={dir}
            split={columns}
            settle={picked !== null && picked.key === selected && picked.look === look}
            short={short}
            editor={editor}
            load={loadDiff}
            loadSource={loadSource}
            onLoaded={keys.loaded}
            canComment={draft.canComment}
            draft={draft.forFile(path)}
            onComment={draft.addComment}
            onRemove={draft.removeComment}
            opinion={second.perFile.get(path) ?? NO_OPINION}
            reviewer={second.reviewer}
            onAdopt={second.adopt}
            onDismissOpinion={second.dismissOne}
            secrets={marks.get(path) ?? NO_SECRETS}
            collisions={fileCollisions(collisions, path)}
            viewed={shown?.kind === "work" ? view.stateOf(shown.row.file) : null}
            onViewed={() => {
              if (shown?.kind === "work") view.toggle(shown.row.file);
            }}
            onOpen={(line) => onOpenFile(joinPath(dir, path), line)}
            onCode={editor ? () => actions.openInCode(machineId, dir, joinPath(dir, path)) : undefined}
          />
        </div>
      </div>
      <ReviewFoot draft={draft} held={held} review={review ?? null} agent={agent} agents={agents} machineId={machineId} paneId={paneId} dir={dir} check={check} listed={listed} progress={progress} onJump={showFinding} onError={setActionError} onSent={() => (check.clear(), lookAgain(), onSeen?.())} />
      {second.asking && (
        <OpinionDialog
          machineId={machineId}
          paneId={paneId}
          dir={dir}
          paneAgent={agent}
          onClose={() => second.setAsking(false)}
          onAsked={(asked, label) => {
            second.setAsking(false);
            second.mutate(() => asked.opinion);
            if (asked.agent_error) setActionError(t("{agent} did not start: {error}", { agent: label, error: asked.agent_error }));
            else showNotice(t("{agent} is reviewing in a new tab; its comments appear here when it answers.", { agent: label }));
          }}
        />
      )}
    </div>
  );
}
