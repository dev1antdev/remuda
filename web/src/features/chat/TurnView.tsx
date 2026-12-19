// One turn of the transcript: its head — the agent's own name, a click for its ⋯ menu of words (Forward to another
// agent…, Copy link to this turn, Pin this turn, Undo this turn…), and for a finished answer what it spent and what
// went wrong; a person's message as a bubble with its ⋯ beside it; its text as Markdown, its thinking folded, every
// run of its tool calls one card (ToolCard), a message the person sent while the agent worked in its place, marked
// so, what the harness wrote into the person's slot — a background task reporting back, an interruption, a
// compaction's summary — as a quiet note outside their bubble (notes.ts). A pinned turn wears its mark in the head.

import { memo } from "react";
import type { OpenFile } from "@/features/files/target";
import { whenShort } from "@/lib/time";
import { ErrorBoundary, Icon, Logo, Menu, Notice } from "@/ui";
import { Markdown } from "@/ui/Markdown";
import type { Part, Subagent, Turn } from "./api";
import { callStats, callWords, recoveredCalls } from "./calls";
import { noteOf, type Note } from "./notes";
import { sameSubagents, subagentsOf } from "./subagents";
import { Folded, ToolCard } from "./ToolCard";
import { speakerName, turnFigures, turnMenuItems, turnTitle } from "./turnHead";
import { callStateOf, pieces, type Piece } from "./toolRuns";
import { sameShells, shellOfCall, type Shell } from "./shells";
import { t } from "@/lib/i18n";

// TurnView re-renders only when the turn's content changed, so a selection in the log survives the polls
export const TurnView = memo(
  function TurnView({ turn, machineId, onOpenFile, onForward, onLink, onPin, pinned, subagents, onOpenSubagent, diffs, undo, onUndo, live, shells, finding, agent, dir }: {
    turn: Turn;
    machineId?: string;
    onOpenFile: OpenFile;
    onForward?: (text: string) => void;
    onLink?: (turn: Turn) => void; // copies a link to this turn; only a pane's conversation has one
    onPin?: (turn: Turn) => void; // pins or unpins this turn; only a pane's conversation has one
    pinned?: boolean; // the turn is in the Pins list: a mark in its corner, its pin row on
    subagents?: Subagent[]; // the conversation's, drawn under the Agent calls that spawned them
    onOpenSubagent?: (s: Subagent) => void;
    diffs?: boolean; // an Edit's change drawn under its call, a mermaid fence drawn as its diagram
    undo?: string; // the kept turn of the folder this answer is, which its ⋯ offers to undo
    onUndo?: (turn: string) => void;
    live?: boolean; // the turn under way: a call without its result is still running
    shells?: Shell[]; // the conversation's background shells, for the calls that started them
    finding?: boolean; // the find bar is open: the run's folds show their rows
    agent?: string; // the pane's agent kind, for the head's mark and name; none in a transcript with no agent
    dir?: string; // the pane's folder: a tool call's file is shown relative to it
  }) {
    const mine = turn.role === "user";
    const stateOf = (part: Turn["parts"][number]) => callStateOf(part, !!live, shellOfCall(shells, part.tool_id));
    const recovered = recoveredCalls(turn.parts, stateOf);
    const drawn = pieces(turn.parts);
    // a text of the person's slot that is the harness's own is a note: drawn outside their bubble, never as their words
    const noted = (piece: Piece): Note | null => (mine && piece.kind === "part" && piece.item.part.type === "text" ? noteOf(piece.item.part.text ?? "") : null);
    const own = drawn.filter((piece) => !noted(piece));
    const cls = `turn ${mine ? "turn-user" : "turn-assistant"}${pinned ? " turn-pinned" : ""}${mine && own.length === 0 ? " is-notes" : ""}`;
    const text = turn.parts
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join("\n\n")
      .trim();
    const stats = callStats(turn);
    const wrong = callWords(stats);
    const figures = turnFigures(turn, !!live);
    const items = turnMenuItems({ turn, text, pinned: !!pinned, onForward, onLink, onPin, undo, onUndo });
    const menu = items.length > 0 && (
      <Menu
        label={t("Turn actions")}
        tip={t("Turn actions")}
        items={items}
        trigger={
          <button type="button" className="icon-btn turn-more" aria-label={t("Turn actions")}>
            <Icon name="more" size={16} />
          </button>
        }
      />
    );
    const body = (
      <ErrorBoundary resetKey={turn} fallback={(message) => <Notice tone="error">{t("This turn could not be drawn: {message}", { message })}</Notice>}>
        {own.map((piece) =>
          piece.kind === "card" ? (
            <ToolCard key={piece.items[0]!.index} items={piece.items} machineId={machineId} onOpenFile={onOpenFile} dir={dir} subagents={subagents} onOpenSubagent={onOpenSubagent} diffs={diffs} live={live} shells={shells} recovered={recovered} finding={finding} />
          ) : (
            <PartView key={piece.item.index} part={piece.item.part} onOpenFile={onOpenFile} diffs={diffs} />
          ),
        )}
      </ErrorBoundary>
    );
    return (
      <div className={cls} data-ids={turn.ids?.join(" ")}>
        {mine && pinned && (
          <span className="turn-pin-mark" title={t("Pinned")}>
            <Icon name="pin" size={12} />
          </span>
        )}
        {mine &&
          drawn.map((piece) => {
            const note = noted(piece);
            return note && piece.kind === "part" ? <NoteLine key={piece.item.index} note={note} text={piece.item.part.text ?? ""} /> : null;
          })}
        {mine ? (
          own.length > 0 &&
          (items.length > 0 ? (
            <div className="turn-user-row">
              {menu}
              <div className="turn-bubble">{body}</div>
            </div>
          ) : (
            <div className="turn-bubble">{body}</div>
          ))
        ) : (
          <>
            <div className="turn-head">
              {agent && <Logo agent={agent} />}
              <span className="turn-speaker">{speakerName(agent)}</span>
              {figures.length > 0 && (
                <span className="turn-meta" title={turnTitle(turn, !!wrong)}>
                  {figures.join(" · ")}
                </span>
              )}
              {wrong && (
                <span className="turn-wrong" title={turnTitle(turn, true)}>
                  {wrong}
                </span>
              )}
              <span className="turn-head-end">
                {pinned && (
                  <span className="turn-pin-mark" title={t("Pinned")}>
                    <Icon name="pin" size={12} />
                  </span>
                )}
                {menu}
              </span>
            </div>
            {body}
          </>
        )}
      </div>
    );
  },
  (a, b) =>
    a.machineId === b.machineId &&
    a.onOpenFile === b.onOpenFile &&
    a.onForward === b.onForward &&
    a.onLink === b.onLink &&
    a.onPin === b.onPin &&
    a.pinned === b.pinned &&
    a.onOpenSubagent === b.onOpenSubagent &&
    a.diffs === b.diffs &&
    a.undo === b.undo &&
    a.onUndo === b.onUndo &&
    a.live === b.live &&
    a.finding === b.finding &&
    a.agent === b.agent &&
    a.dir === b.dir &&
    sameShellsOf(a.turn, a.shells, b.shells) &&
    sameTurn(a.turn, b.turn) &&
    sameSubagents(subagentsOf(a.turn, a.subagents), subagentsOf(b.turn, b.subagents)),
);

// sameShellsOf says the shells the turn's calls started stand as they did, so a shell that ended redraws its call alone
function sameShellsOf(turn: Turn, a: Shell[] | undefined, b: Shell[] | undefined): boolean {
  if (a === b) return true;
  return turn.parts.every((part) => part.type !== "tool" || sameShells(shellOfCall(a, part.tool_id), shellOfCall(b, part.tool_id)));
}

// sameTurn compares content, as every poll brings new objects; a tool's input never changes once written, so it is skipped
export function sameTurn(a: Turn, b: Turn): boolean {
  if (a.role !== b.role || a.ts !== b.ts || a.parts.length !== b.parts.length || a.ids?.length !== b.ids?.length) return false;
  if (a.took !== b.took || a.tokens !== b.tokens || a.output !== b.output || a.cost !== b.cost) return false;
  for (let i = 0; i < a.parts.length; i++) {
    const p = a.parts[i]!;
    const q = b.parts[i]!;
    if (p.type !== q.type || p.text !== q.text || p.output !== q.output || p.is_error !== q.is_error || p.tool_name !== q.tool_name || p.took !== q.took || p.from !== q.from) return false;
  }
  return true;
}

function PartView({ part, onOpenFile, diffs }: { part: Part; onOpenFile: OpenFile; diffs?: boolean }) {
  if (part.type === "text") {
    return <Markdown text={part.text ?? ""} onOpenFile={onOpenFile} diagrams={diffs} />;
  }
  if (part.type === "queued") return <SentPart part={part} onOpenFile={onOpenFile} />;
  if (part.type === "thinking") {
    return (
      <Folded
        className="part-thinking"
        summary={
          <>
            <Icon name="sparkles" size={12} className="part-tool-icon" /> {t("Thinking")}
          </>
        }
      >
        <div className="part-text">{part.text}</div>
      </Folded>
    );
  }
  return null;
}

// NoteLine is what the harness wrote into the person's slot, in a line: what a background task came to, that the agent
// was stopped, that the conversation was compacted — with the record itself folded under it where it says more
function NoteLine({ note, text }: { note: Note; text: string }) {
  const words = (
    <>
      <Icon name={note.icon} size={12} />
      <span className="turn-note-words">{note.words}</span>
    </>
  );
  const cls = `turn-note is-${note.kind}${note.failed ? " is-failed" : ""}`;
  if (note.kind === "interrupted") return <div className={cls}>{words}</div>;
  return (
    <Folded className={cls} summary={words}>
      <pre className="turn-note-record">{text.trim()}</pre>
    </Folded>
  );
}

// SentPart is a message sent to the agent while it worked, the person's or another agent's, where it reached the agent
function SentPart({ part, onOpenFile }: { part: Part; onOpenFile: OpenFile }) {
  const who = part.from ? t("From {agent}, while it worked", { agent: part.from }) : t("Sent while it worked");
  return (
    <div className={part.from ? "part-sent is-peer" : "part-sent"}>
      <div className="part-sent-mark">
        <Icon name="message" size={12} /> {who}
        {part.at && ` · ${whenShort(part.at)}`}
      </div>
      <Markdown text={part.text ?? ""} onOpenFile={onOpenFile} />
    </div>
  );
}
