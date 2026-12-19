// The conversation as recorded events along one squeezed track: each prompt, tool call, failure, retry, question,
// compaction and completion, with a column per stretch of time and every event's words. Pure; TimelineBar draws it.

import type { Part, Turn } from "./api";
import { retriesOf } from "./calls";
import { EDIT_TOOLS, isQuestion, toolLabel, toolPath } from "./footprint";
import { promptOf } from "./prompts";
import { callState } from "./toolRuns";

export const SQUEEZE_MS = 10 * 60 * 1000; // a gap longer than this is drawn this long: one lunch break must not flatten the day
export const LONG_WAIT_MS = 30 * 60 * 1000; // a gap from an answer to the next prompt that counts as the person away
export const COMPACTION_PREFIX = "This session is being continued from a previous conversation";

export type EventKind = "prompt" | "read" | "edit" | "command" | "tool" | "failure" | "retry" | "question" | "compaction" | "completion";

export type TimelineEvent = {
  key: string; // stable across polls
  kind: EventKind;
  at: number; // ms
  x: number; // 0..1 along the squeezed track
  turn: string; // the first record id of the turn that holds it; "" when there is none to jump to
  name: string; // a call's tool name; "" for prompt, compaction and completion
  what: string; // a call's file (full path) or hint; a prompt's first line; "" otherwise
  file: boolean; // `what` is a path
  took?: number; // seconds: a call's part.took, a completion's turn.took
  state?: "running" | "unanswered" | "fixed"; // a call still running, never answered, or a failure a retry fixed
  output?: string; // a failure's first non-empty output line
  sent?: boolean; // a prompt sent while the agent worked
};

export type Segment = { start: number; end: number; x: number; w: number }; // a prompt and its answer, ms and 0..1

export type Timeline = {
  segments: Segment[];
  events: TimelineEvent[]; // time order
  start: number;
  end: number;
  prompts: number;
  calls: number;
  failed: number; // unresolved failures
  fixed: number; // failures a later identical call fixed
  questions: number;
  waits: number; // gaps over LONG_WAIT_MS between an answer and the next prompt
  total: number; // seconds from start to end
};

export type Column = { index: number; x: number; events: TimelineEvent[]; mark: EventKind };

export const COLUMN_PX = 8; // the narrowest a column is drawn
export const MIN_COLUMNS = 12;
export const MAX_COLUMNS = 160;
export const DEFAULT_COLUMNS = 60;
export const HIT_PX = 16; // how near a press must land to a column to pick it
export const LIST_MAX = 200;
export const NOTABLE: ReadonlySet<EventKind> = new Set(["failure", "retry", "question", "compaction"]);

const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch", "NotebookRead", "read_file", "read_many_files", "list_directory", "glob", "search_file_content", "grep", "web_fetch", "google_web_search", "web_search", "view_image"]);
const WRITE_TOOLS = new Set([...EDIT_TOOLS, "apply_patch", "write_file", "replace", "edit"]);
const SHELL_TOOLS = new Set(["Bash", "BashOutput", "KillShell", "KillBash", "exec_command", "shell", "local_shell", "write_stdin", "run_shell_command"]);

const when = (ts?: string): number => (ts ? Date.parse(ts) || 0 : 0);

// kindOf is the recorded kind of a tool call: reading, editing, a shell command, else another tool
export function kindOf(name: string): "read" | "edit" | "command" | "tool" {
  if (READ_TOOLS.has(name)) return "read";
  if (WRITE_TOOLS.has(name)) return "edit";
  if (SHELL_TOOLS.has(name)) return "command";
  return "tool";
}

// firstLine is the first non-empty line of a text, cut to at most `max` characters with an ellipsis
function firstLine(text: string, max: number): string {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  const trimmed = line.trimEnd();
  return trimmed.length > max ? trimmed.slice(0, max - 1).trimEnd() + "…" : trimmed;
}

// cutOutput is a failure's first non-empty output line, cut to 120 characters
function cutOutput(output: string): string {
  const line = (output.split("\n").find((l) => l.trim()) ?? "").trim();
  return line.length > 120 ? line.slice(0, 119).trimEnd() + "…" : line;
}

// marked is the kind a stretch's event is drawn (and ranked) as: a fixed failure is drawn as a retry
const marked = (e: TimelineEvent): EventKind => (e.kind === "failure" && e.state === "fixed" ? "retry" : e.kind);

const MARK_RANK: Record<EventKind, number> = { failure: 0, question: 1, retry: 2, compaction: 3, prompt: 4, command: 5, edit: 6, read: 7, tool: 8, completion: 9 };

// timeline lays the turns out as recorded events in time and squeezes gaps over SQUEEZE_MS to SQUEEZE_MS
export function timeline(turns: Turn[], { live }: { live: boolean }): Timeline {
  const events: TimelineEvent[] = [];
  const segments: Omit<Segment, "x" | "w">[] = [];
  const add = (event: Omit<TimelineEvent, "x" | "turn">, turn: string) => {
    if (event.at > 0) events.push({ ...event, x: 0, turn });
  };
  const queued = (part: Part, at: number, key: string, turn: string) => {
    if (part.type !== "queued") return;
    add({ key, kind: "prompt", at, name: "", what: firstLine(part.text ?? "", 80), file: false, sent: true }, turn);
  };
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]!;
    const id = turn.ids?.[0] ?? "";
    const ts = when(turn.ts);
    if (turn.role === "user") {
      const compacted = turn.parts.some((p) => p.type === "text" && (p.text ?? "").startsWith(COMPACTION_PREFIX));
      const prompt = compacted ? "" : promptOf(turn);
      if (compacted) add({ key: `compaction:${id}`, kind: "compaction", at: ts, name: "", what: "", file: false }, id);
      else if (prompt !== "") add({ key: `prompt:${id}`, kind: "prompt", at: ts, name: "", what: firstLine(prompt, 80), file: false }, id);
      turn.parts.forEach((part, index) => queued(part, when(part.at) || ts, `sent:${id}:${index}`, id));
      const answer = turns[i + 1];
      if (answer?.role === "assistant" && ts > 0) {
        const end = answer.took ? ts + answer.took * 1000 : when(answer.ts) || ts;
        segments.push({ start: ts, end: Math.max(end, ts) });
      }
      continue;
    }
    const liveTurn = live && i === turns.length - 1;
    const pairs = retriesOf(turn.parts, (part) => callState(part, liveTurn));
    const fixing = new Set(pairs.values());
    turn.parts.forEach((part, index) => {
      queued(part, when(part.at) || ts, `sent:${id}:${index}`, id);
      if (part.type !== "tool") return;
      const at = when(part.at) || ts;
      const state = callState(part, liveTurn);
      const name = part.tool_name ?? "";
      const label = toolLabel(part);
      const file = toolPath(part);
      const kind: EventKind = isQuestion(name) ? "question" : state === "failed" ? "failure" : fixing.has(index) ? "retry" : kindOf(name);
      const callStateField = state === "failed" ? (pairs.has(index) ? "fixed" : undefined) : state === "running" || state === "unanswered" ? state : undefined;
      add(
        {
          key: `call:${part.tool_id || `${id}:${index}`}`,
          kind,
          at,
          name: label.name,
          what: file ?? label.hint,
          file: !!file,
          ...(typeof part.took === "number" ? { took: part.took } : {}),
          ...(callStateField ? { state: callStateField } : {}),
          ...(kind === "failure" && typeof part.output === "string" ? { output: cutOutput(part.output) } : {}),
        },
        id,
      );
    });
    const asked = turns[i - 1];
    if (!liveTurn && (turn.took ?? 0) > 0 && asked?.role === "user" && when(asked.ts) > 0) {
      add({ key: `done:${id}`, kind: "completion", at: when(asked.ts) + turn.took! * 1000, name: "", what: "", file: false, took: turn.took! }, id);
    }
  }
  events.sort((a, b) => a.at - b.at);
  const place = squeezer([...segments.flatMap((s) => [s.start, s.end]), ...events.map((e) => e.at)]);
  const placed = events.map((e) => ({ ...e, x: place(e.at) }));
  const bounds = [...segments.flatMap((s) => [s.start, s.end]), ...placed.map((e) => e.at)];
  const start = bounds.length ? Math.min(...bounds) : 0;
  const end = bounds.length ? Math.max(...bounds) : 0;
  let waits = 0;
  for (let i = 1; i < segments.length; i++) if (segments[i]!.start - segments[i - 1]!.end > LONG_WAIT_MS) waits++;
  const failures = placed.filter((e) => e.kind === "failure");
  return {
    segments: segments.map((s) => ({ ...s, x: place(s.start), w: place(s.end) - place(s.start) })),
    events: placed,
    start,
    end,
    prompts: placed.filter((e) => e.kind === "prompt" && !e.sent).length,
    calls: placed.filter((e) => e.kind !== "prompt" && e.kind !== "compaction" && e.kind !== "completion").length,
    failed: failures.filter((e) => e.state !== "fixed").length,
    fixed: failures.filter((e) => e.state === "fixed").length,
    questions: placed.filter((e) => e.kind === "question").length,
    waits,
    total: (end - start) / 1000,
  };
}

// notable is the events worth a look, newest first: failures, retries, questions and compactions
export function notable(line: Timeline): TimelineEvent[] {
  return line.events.filter((e) => NOTABLE.has(e.kind)).reverse();
}

// columns groups the events into at most `count` columns along the track, each drawn at its centre with its strongest kind
export function columns(line: Timeline, count: number): Column[] {
  const n = Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, Math.floor(count)));
  const out: Column[] = [];
  for (const e of line.events) {
    const index = Math.min(n - 1, Math.floor(e.x * n));
    const last = out[out.length - 1];
    if (last && last.index === index) {
      last.events.push(e);
      if (MARK_RANK[marked(e)] < MARK_RANK[last.mark]) last.mark = marked(e);
    } else out.push({ index, x: (index + 0.5) / n, events: [e], mark: marked(e) });
  }
  return out;
}

// columnAt is the non-empty column whose centre lies nearest a point a share `at` along a track `widthPx` wide, within HIT_PX
export function columnAt(cols: Column[], at: number, widthPx: number): Column | null {
  if (widthPx <= 0 || cols.length === 0) return null;
  let best: Column | null = null;
  let bestOff = Infinity;
  for (const c of cols) {
    const off = Math.abs(c.x - at);
    if (off < bestOff) {
      best = c;
      bestOff = off;
    }
  }
  return best && bestOff <= HIT_PX / widthPx ? best : null;
}

// stepColumn is the column before or after the picked one (by its index), the first or last when none is or the key names an edge
export function stepColumn(cols: Column[], current: number | null, key: "ArrowLeft" | "ArrowRight" | "Home" | "End"): Column | null {
  if (cols.length === 0) return null;
  if (key === "Home") return cols[0]!;
  if (key === "End") return cols[cols.length - 1]!;
  const i = current === null ? -1 : cols.findIndex((c) => c.index === current);
  if (key === "ArrowRight") return i < 0 ? cols[0]! : cols[Math.min(cols.length - 1, i + 1)]!;
  return i < 0 ? cols[cols.length - 1]! : cols[Math.max(0, i - 1)]!;
}

// stepRow is the row an arrow, Home or End moves the list to from row index `at` (-1 when no row holds the focus): the
// next or previous row that can jump, never wrapping, -1 when there is nowhere to go
export function stepRow(events: TimelineEvent[], at: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End"): number {
  if (events.length === 0) return -1;
  const can = (i: number) => !!events[i]?.turn;
  if (key === "Home" || key === "End") {
    const dir = key === "Home" ? 1 : -1;
    for (let i = key === "Home" ? 0 : events.length - 1; i >= 0 && i < events.length; i += dir) if (can(i)) return i;
    return -1;
  }
  const dir = key === "ArrowDown" ? 1 : -1;
  for (let i = at < 0 ? (dir > 0 ? 0 : events.length - 1) : at + dir; i >= 0 && i < events.length; i += dir) if (can(i)) return i;
  return -1;
}

// columnOf is the column holding the event with that key, so a pick survives a rebuilt model
export function columnOf(cols: Column[], eventKey: string | null): Column | null {
  if (!eventKey) return null;
  return cols.find((c) => c.events.some((e) => e.key === eventKey)) ?? null;
}

// squeezer maps a moment to 0..1 along a bar where every gap between the given points over SQUEEZE_MS is drawn as
// SQUEEZE_MS: time inside a span stays proportional, a break shrinks to a notch
export function squeezer(points: number[]): (t: number) => number {
  const sorted = [...new Set(points.filter((p) => p > 0))].sort((a, b) => a - b);
  if (sorted.length === 0) return () => 0;
  const pos: number[] = [0];
  for (let i = 1; i < sorted.length; i++) pos.push(pos[i - 1]! + Math.min(sorted[i]! - sorted[i - 1]!, SQUEEZE_MS));
  const span = Math.max(pos[pos.length - 1]!, 1);
  return (t: number) => {
    if (t <= sorted[0]!) return 0;
    if (t >= sorted[sorted.length - 1]!) return pos[pos.length - 1]! / span;
    let lo = 1;
    let hi = sorted.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    const a = sorted[lo - 1]!;
    const b = sorted[lo]!;
    return (pos[lo - 1]! + ((t - a) / (b - a)) * (pos[lo]! - pos[lo - 1]!)) / span;
  };
}
