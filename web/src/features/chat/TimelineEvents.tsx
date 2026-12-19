// The timeline's textual event list, read in the popover: a heading, then a row per event with its kind's icon and
// word, what it was, its time and a failure's first output line; ↑ ↓ Home End walk the rows, a row jumps to its turn.

import { useRef, type KeyboardEvent } from "react";
import { whenShort } from "@/lib/time";
import { Icon, type IconName } from "@/ui";
import { LIST_MAX, stepRow, type EventKind, type TimelineEvent } from "./timeline";
import { CALL_KINDS, eventWords, kindWords, moreWords } from "./timelineWords";

export const KIND_ICONS: Record<EventKind, IconName> = { prompt: "message", read: "eye", edit: "edit", command: "terminal", tool: "plug", failure: "circle-x", retry: "refresh-cw", question: "info", compaction: "layers", completion: "circle-check" };

export function TimelineEvents({ heading, events, empty, dir, onGo }: {
  heading: string;
  events: TimelineEvent[]; // in the order to read them
  empty: string;
  dir: string;
  onGo: (e: TimelineEvent) => void;
}) {
  const heads = useRef<(HTMLButtonElement | null)[]>([]);
  const shown = events.slice(0, LIST_MAX);
  const rest = events.length - shown.length;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const at = heads.current.findIndex((b) => b === document.activeElement);
    const next = stepRow(shown, at, e.key);
    e.preventDefault();
    if (next >= 0) heads.current[next]?.focus();
  };
  return (
    <div className="timeline-pop">
      <div className="timeline-pop-head">{heading}</div>
      {shown.length === 0 ? (
        <div className="empty timeline-pop-empty">{empty}</div>
      ) : (
        <>
          <ol className="timeline-events" onKeyDown={onKey}>
            {shown.map((e, i) => (
              <li key={e.key}>
                <button
                  type="button"
                  ref={(el) => {
                    heads.current[i] = el;
                  }}
                  className={`linkish timeline-event is-${e.kind}${e.state ? ` is-${e.state}` : ""}`}
                  disabled={!e.turn}
                  onClick={() => onGo(e)}
                >
                  <Icon name={KIND_ICONS[e.kind]} size={12} />
                  <span className="timeline-event-kind">{kindWords(e.kind)}</span>
                  <span className={`timeline-event-what${e.file || CALL_KINDS.has(e.kind) ? " is-code" : ""}`}>
                    <bdi dir="ltr">{eventWords(e, dir)}</bdi>
                  </span>
                  <span className="timeline-event-when">{whenShort(e.at)}</span>
                  {e.output && (
                    <span className="timeline-event-out">
                      <bdi dir="ltr">{e.output}</bdi>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
          {rest > 0 && <div className="timeline-pop-more">{moreWords(rest)}</div>}
        </>
      )}
    </div>
  );
}
