// TimelineBar is the conversation's recorded events along one track: the whole loaded session with gaps over ten
// minutes squeezed, a mark per stretch of time, and one line of words naming what was hovered, picked or the whole
// conversation. The Events button opens the worth-a-look list; a press on the track opens a stretch's events. Both lists
// live in a Popover whose rows jump to their turn. No clock: the model changes only when the turns do.

import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent } from "react";
import { actions } from "@/app/store";
import { t } from "@/lib/i18n";
import { isTouch, usePref } from "@/lib/prefs";
import { Icon, Popover, Tip } from "@/ui";
import type { Turn } from "./api";
import { usePromptsShown } from "./PromptsList";
import { TimelineEvents } from "./TimelineEvents";
import { columnAt, columns, columnOf, COLUMN_PX, DEFAULT_COLUMNS, MAX_COLUMNS, MIN_COLUMNS, notable, stepColumn, timeline, type EventKind } from "./timeline";
import { columnHead, columnWords, notableHead, nothingNotable, spanWords, summaryWords, trackLabel } from "./timelineWords";

export const TIMELINE_PREF = "chat.timeline";

// useTimelineShown is the per-device switch: on with a mouse, off on touch, where the bar would cost a thumb's width
export const useTimelineShown = () => usePref<boolean>(TIMELINE_PREF, !isTouch);

const EMPHASIS: ReadonlySet<EventKind> = new Set(["failure", "retry", "question", "compaction"]);
const UNITS = 1000;

// useTrackWidth measures the track so the column count follows its real width, not the window's
function useTrackWidth(): { width: number; measure: (node: HTMLDivElement | null) => void } {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback((node: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    const read = () => {
      const next = node.getBoundingClientRect().width;
      if (next > 0) setWidth(next);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(read);
    observer.current.observe(node);
  }, []);
  return { width, measure };
}

const pathOf = (segments: { x: number; w: number }[]): string =>
  segments
    .map((s) => {
      const x = s.x * UNITS;
      const w = Math.max(s.w * UNITS, 2);
      return `M${x.toFixed(2)} 4h${w.toFixed(2)}v4h-${w.toFixed(2)}z`;
    })
    .join("");

export const TimelineBar = memo(function TimelineBar({ turns, machineId, paneId, session, dir, live }: {
  turns: Turn[];
  machineId: string;
  paneId: string;
  session?: string;
  dir: string;
  live: boolean; // the agent is at work on the pane's live session
}) {
  const [shown] = useTimelineShown();
  const [prompts, setPrompts] = usePromptsShown();
  const line = useMemo(() => (shown ? timeline(turns, { live }) : null), [shown, turns, live]);
  const { width, measure } = useTrackWidth();
  const count = width > 0 ? Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.floor(width / COLUMN_PX))) : DEFAULT_COLUMNS;
  const cols = useMemo(() => (line ? columns(line, count) : []), [line, count]);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const picked = useMemo(() => columnOf(cols, pickedKey), [cols, pickedKey]);
  const [hover, setHover] = useState<number | null>(null);
  const [spoken, setSpoken] = useState("");
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"notable" | "column">("notable");
  const track = useRef<HTMLDivElement | null>(null);
  const bindTrack = useCallback(
    (node: HTMLDivElement | null) => {
      track.current = node;
      measure(node);
    },
    [measure],
  );
  useEffect(() => {
    if (open && scope === "column" && !picked) setOpen(false);
  }, [open, scope, picked]);
  if (!shown || !session || !line || line.events.length === 0) return null;

  const at = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    return box && box.width > 0 ? columnAt(cols, (clientX - box.left) / box.width, box.width) : null;
  };
  const pick = (col: ReturnType<typeof columnAt>) => {
    if (!col) return;
    setPickedKey(col.events[0]!.key);
    setSpoken(columnWords(col, dir));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next = stepColumn(cols, picked?.index ?? null, e.key);
      setPickedKey(next?.events[0]?.key ?? null);
      setSpoken(next ? columnWords(next, dir) : "");
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setScope(picked ? "column" : "notable");
      setOpen(true);
      return;
    }
    if (e.key === "Escape" && picked && !open) {
      e.stopPropagation();
      setPickedKey(null);
      setSpoken("");
    }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse") return;
    setHover(at(e.clientX)?.index ?? null);
  };
  const onClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const col = at(e.clientX);
    if (!col) return;
    pick(col);
    setScope("column");
    setOpen(true);
  };
  const go = (e: { turn: string }) => {
    if (!e.turn || !session) return;
    setOpen(false);
    actions.jumpTo(machineId, paneId, session, e.turn);
  };
  const listed = scope === "column" ? (picked?.events ?? []) : notable(line);
  const head = scope === "column" && picked ? columnHead(picked) : notableHead(listed.length);
  const hovered = hover !== null ? cols.find((c) => c.index === hover) ?? null : null;
  const named = hovered ?? picked;
  return (
    <div className="timeline">
      <div className="timeline-row">
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) setScope("notable");
          }}
          onInteractOutside={(e) => {
            // a press or focus on the track itself picks a stretch: the open list stays for the pick rather than closing
            if (e.target instanceof Node && track.current?.contains(e.target)) e.preventDefault();
          }}
          label={scope === "notable" ? t("Events worth a look") : t("Events in this stretch")}
          className="timeline-popover"
          align="start"
          side="bottom"
          onOpenAutoFocus={(e) => {
            // the list takes the focus on its first row that can jump, so ↑ ↓ walk the rows as soon as it opens
            e.preventDefault();
            const content = e.currentTarget;
            if (content instanceof HTMLElement) (content.querySelector<HTMLButtonElement>(".timeline-event:not(:disabled)") ?? content).focus();
          }}
          onCloseAutoFocus={(e) => {
            if (scope === "column") {
              e.preventDefault();
              track.current?.focus();
            }
          }}
          tip={t("Worth a look: failures, retries, questions and compactions")}
          trigger={
            <button type="button" className="icon-btn sm timeline-events-btn" aria-label={t("Events worth a look")}>
              <Icon name="activity" size={14} />
            </button>
          }
        >
          <TimelineEvents heading={head} events={listed} empty={scope === "column" ? "" : nothingNotable()} dir={dir} onGo={go} />
        </Popover>
        <div
          className="timeline-track"
          ref={bindTrack}
          tabIndex={0}
          role="group"
          aria-label={trackLabel(line)}
          onKeyDown={onKeyDown}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(null)}
          onClick={onClick}
          onBlur={() => setHover(null)}
        >
          <svg viewBox={`0 0 ${UNITS} 12`} preserveAspectRatio="none" aria-hidden="true">
            {line.segments.length > 0 && <path className="timeline-segs" d={pathOf(line.segments)} />}
            {cols.map((c) => (
              <line
                key={c.index}
                className={`timeline-mark is-${c.mark}${picked?.index === c.index ? " is-picked" : ""}${hover === c.index ? " is-hover" : ""}`}
                x1={c.x * UNITS}
                x2={c.x * UNITS}
                y1={EMPHASIS.has(c.mark) ? 0 : 3}
                y2={EMPHASIS.has(c.mark) ? 12 : 9}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
        </div>
        <Tip text={prompts ? t("Close the prompts list") : t("Prompts: the conversation prompt by prompt, newest first")}>
          <button type="button" className={`icon-btn sm timeline-prompts${prompts ? " on" : ""}`} aria-label={t("Prompts list")} aria-pressed={prompts} onClick={() => setPrompts(!prompts)}>
            <Icon name="list" size={14} />
          </button>
        </Tip>
      </div>
      <div className="timeline-line">
        <span className="timeline-words">{named ? columnWords(named, dir) : summaryWords(line)}</span>
        <span className="timeline-span">{spanWords(line)}</span>
      </div>
      <span className="sr-only" aria-live="polite">
        {spoken}
      </span>
    </div>
  );
});
