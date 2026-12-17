// The chat lens: a pane's conversation as the server reads it from the session file, and the saved quick prompts.

import type { Denial } from "@/features/agents/deny";
import { check, getJSON, postJSONOr409, sendJSON } from "@/lib/http";

// a queued part is a message sent to the agent while it worked, in the turn it was typed into: the person's, or with from another agent's
export type Part = {
  type: "text" | "thinking" | "tool" | "queued";
  text?: string;
  from?: string; // a queued message's sender when another agent sent it
  tool_name?: string;
  tool_id?: string; // the tool_use id
  at?: string; // when the tool was called, or the queued message sent
  took?: number; // seconds from the call to its result, absent while it runs
  input?: unknown;
  output?: string;
  is_error?: boolean;
};

export type Turn = {
  role: "user" | "assistant";
  ts?: string;
  ids?: string[];
  parts: Part[];
  took?: number; // seconds from the prompt to the answer's last record
  tokens?: number; // input, output and cache tokens of the answer's API responses
  output?: number; // its output tokens alone, what the CLI counts as ↓
  cost?: number; // USD at API prices
  model?: string;
};

export type SessionInfo = { id: string; mod_time: string; title?: string };

// Subagent is an agent the conversation spawned through its Agent tool, as it stands: under the call in the chat
export type Subagent = {
  id: string; // agent-<hex>, the stem of its own transcript
  tool_id: string; // the Agent call that spawned it
  description: string;
  kind?: string; // fork, Explore, general-purpose, a custom agent
  model?: string;
  branch?: string; // of a worktree of its own
  status: "working" | "quiet" | "done";
  tools: number;
  failed?: number;
  doing?: Part; // the tool call still without a result
  report?: string; // the start of the text its last turn ended with
  started?: string;
  ended?: string;
  took?: number;
};

// PlanItem is one thing the agent set out to do, from its own TodoWrite / TaskCreate / TaskUpdate calls
export type PlanItem = {
  id: string;
  text: string;
  active?: string; // what the agent says while on it
  status: "pending" | "in_progress" | "completed";
};

// denied: the calls Claude Code refused without asking in the conversation, nobody being there to approve them (the lens's answer only)
// own: on a pane's read, the conversation is the pane's own session (or the one asked for), never the folder's newest fallback
export type ChatResponse = { session_id?: string; subagent?: string; sessions: SessionInfo[]; turns: Turn[]; plan?: PlanItem[]; subagents?: Subagent[]; denied?: Denial[]; own?: boolean };

// chatQuery is a read's query. The server counts a pane's read as the person's look — its finish's notification taken
// back, or never sent — so a page whose own document is hidden says it is none (look=0), and so does a read that is no
// look of the person's at all (`look: false`, the warm-up before the chat is first shown): the Mac app polls on with
// its window closed, for its menu bar.
export function chatQuery(read: { machineId: string; paneId: string; sessionId: string | null; dir?: string; last?: number; subagent?: string; hidden: boolean; look?: boolean }): URLSearchParams {
  const q = new URLSearchParams({ machine: read.machineId });
  if (read.paneId) q.set("pane", read.paneId);
  else if (read.dir) q.set("dir", read.dir);
  if (read.sessionId) q.set("session", read.sessionId);
  if (read.last) q.set("last", String(read.last));
  if (read.subagent) q.set("subagent", read.subagent);
  if (read.paneId && (read.hidden || read.look === false)) q.set("look", "0");
  return q;
}

// fetchChat returns null when unchanged (304 via ETag).
export async function fetchChat(
  machineId: string,
  paneId: string, // "" with a dir: a transcript on its own, read-only
  sessionId: string | null,
  etag: string | null,
  dir?: string,
  last?: number, // only the last N turns: Code's follow
  subagent?: string, // one subagent's own conversation, read-only
  look = true, // false for a read behind the screen (the warm-up): it is never the person's look
): Promise<{ body: ChatResponse; etag: string | null } | null> {
  const q = chatQuery({ machineId, paneId, sessionId, dir, last, subagent, hidden: typeof document !== "undefined" && document.visibilityState !== "visible", look });
  const res = await fetch(`/api/chat?${q}`, { headers: etag ? { "If-None-Match": etag } : {} });
  if (res.status === 304) return null;
  await check(res);
  return { body: (await res.json()) as ChatResponse, etag: res.headers.get("ETag") };
}

// fetchConversation is the id of the file the pane's own conversation began in ("" when unknown), the identity a kept
// chat draft is bound to
export const fetchConversation = (machineId: string, paneId: string): Promise<string> =>
  getJSON<{ conversation: string }>(`/api/chat/conversation?${new URLSearchParams({ machine: machineId, pane: paneId })}`).then((r) => r.conversation ?? "");

// ---- a handover: this conversation continued by another agent in a new tab of the same workspace ----

export type HandedOver = { id: string; pane: string; size: number; from: string; agent_error?: string };

// handOver starts the agent asked in a new tab of the pane's workspace with the gist of its conversation as the first prompt
export const handOver = (req: { machine: string; pane: string; session: string | null; agent: string; model?: string; args?: string; turns: number }) =>
  sendJSON<HandedOver>("POST", "/api/handover", req);

// ---- quick prompts: saved texts for the composer ----
export type QuestionOption = { n: number; label: string; picked: boolean };
// Question is the dialog on the pane's screen: its words, and its choices with the cursor on one; multi when it takes several;
// axis "horizontal" when the choices sit in a row walked with ←/→, as opencode's permission dialog draws them.
export type Question = { text: string; key: string; options: QuestionOption[]; multi?: boolean; axis?: "horizontal" };
// answerQuestion picks one choice through the server: it re-reads the dialog, checks the key and the label, and presses
// the keys under the pane's lock, a 409 when the dialog is no longer the one the card showed
export const answerQuestion = (machineId: string, paneId: string, index: number, label: string, dialog: string): Promise<{ chosen: string }> =>
  sendJSON("POST", "/api/question/answer", { machine: machineId, pane: paneId, index, label, dialog });
export const fetchQuestion = (machineId: string, paneId: string): Promise<Question | null> =>
  getJSON<{ question: Question | null }>(`/api/question?${new URLSearchParams({ machine: machineId, pane: paneId })}`).then((r) => r.question);
// Progress is what Claude Code's spinner says while it works: "✻ Refactoring… (2m 14s · ↓ 6.8k tokens)"
export type Progress = { verb: string; seconds?: number; tokens?: number };
// ScreenRead is one read of the pane's screen: the dialog, the permission mode Claude Code's footer names, its spinner;
// at is when the answer came, which the spinner's clock runs on from
export type ScreenRead = { question: Question | null; mode?: string; progress?: Progress; at: number };
export const fetchScreenRead = (machineId: string, paneId: string): Promise<ScreenRead> =>
  getJSON<Omit<ScreenRead, "at">>(`/api/question?${new URLSearchParams({ machine: machineId, pane: paneId })}`).then((r) => ({ ...r, at: Date.now() }));

export type QuickPrompt = { id?: string; label: string; text: string; dir?: string };
export const fetchQuick = (): Promise<QuickPrompt[]> => getJSON("/api/quick");
export const saveQuick = (list: QuickPrompt[]): Promise<QuickPrompt[]> => sendJSON("PUT", "/api/quick", list);

// ---- the composer's completion: what a slash or an @ offers in the pane's folder, read on the machine ----
export type CompleteCommand = { name: string; description?: string; source: "builtin" | "user" | "project" };
export const fetchCommands = (machineId: string, dir: string, agent: string): Promise<CompleteCommand[]> =>
  getJSON<{ commands: CompleteCommand[] | null }>(`/api/complete?${new URLSearchParams({ machine: machineId, dir, kind: "commands", agent })}`).then((r) => r.commands ?? []);
export const fetchPaths = (machineId: string, dir: string): Promise<{ paths: string[]; cut?: boolean }> =>
  getJSON<{ paths: string[] | null; cut?: boolean }>(`/api/complete?${new URLSearchParams({ machine: machineId, dir, kind: "paths" })}`).then((r) => ({ paths: r.paths ?? [], cut: r.cut }));

// forkConversation starts the pane's agent on a copy of its conversation — the session given, else the live one — in a
// new tab of its workspace; agent_error says why the tab came up without the agent
export const forkConversation = (machine: string, pane: string, session?: string): Promise<{ id: string; pane: string; agent_error?: string }> =>
  sendJSON("POST", "/api/fork", { machine, pane, ...(session ? { session } : {}) });

// ---- the notes queued for the pane's agent: one queue for every device (internal/notequeue) ----
export type QueuedNote = { id: string; text: string; at: string; state?: "sending" | "uncertain" };
export type NoteQueue = { version: string; notes: QueuedNote[] };
// QueueAnswer is an answer of the queue's routes: the queue as it now is, the message of a send, or on a 409 the refusal's words
export type QueueAnswer = { queue: NoteQueue; sent?: string; error?: string };
export const fetchQueue = (machine: string, dir: string, pane: string): Promise<NoteQueue> =>
  getJSON<NoteQueue>(`/api/queue?${new URLSearchParams({ machine, dir, pane })}`);
const queuePost = (path: string, body: unknown): Promise<QueueAnswer> => postJSONOr409<QueueAnswer>(path, body, (conflict) => !!conflict.queue);
export const addNotes = (machine: string, dir: string, pane: string, notes: { id: string; text: string }[], moved = false): Promise<QueueAnswer> =>
  queuePost("/api/queue/add", { machine, dir, pane, notes, ...(moved ? { moved: true } : {}) });
export const editNote = (machine: string, dir: string, pane: string, id: string, base: string, text: string): Promise<QueueAnswer> =>
  queuePost("/api/queue/edit", { machine, dir, pane, id, base, text });
export const orderNotes = (machine: string, dir: string, pane: string, version: string, ids: string[]): Promise<QueueAnswer> =>
  queuePost("/api/queue/order", { machine, dir, pane, version, ids });
export const dropNote = (machine: string, dir: string, pane: string, id: string, base: string): Promise<QueueAnswer> =>
  queuePost("/api/queue/drop", { machine, dir, pane, id, base });
export const sendNotes = (machine: string, dir: string, pane: string, version: string, ids: string[]): Promise<QueueAnswer> =>
  queuePost("/api/queue/send", { machine, dir, pane, version, ids });

// ---- a tracked send: what became of a message whose answer was lost ----

// SendReceipt is the check route's answer: the outcome, the words of a refusal, a paste left unsubmitted or an unsure
// ending, how long the server's receipts have been kept and how long they live (seconds), and its process's boot id.
export type SendReceipt = {
  state: "pending" | "delivered" | "refused" | "pasted" | "unconfirmed" | "unknown";
  error?: string;
  uptime: number;
  kept: number;
  boot: string;
};

// SendAnswer is how a tracked POST /api/submit went: the outcome from the body's state; a direct refusal (the body's
// words with no state — nothing was typed and no receipt was made); or "lost" when no readable answer came and the
// page asks later by id.
export type SendAnswer =
  | { state: "delivered" | "refused" | "pasted" | "unconfirmed"; error?: string }
  | { direct: string }
  | "lost";

const TRACKED_STATES = new Set(["delivered", "refused", "pasted", "unconfirmed"]);

// checkSend asks what became of a tracked send by its id; a failure or a non-ok answer throws.
export const checkSend = (id: string): Promise<SendReceipt> => sendJSON<SendReceipt>("POST", `/api/submit/${encodeURIComponent(id)}/check`);

// postTracked sends a message under an id and reads how it went from the body under any status: the state is the
// outcome, an error with no state is a direct refusal before admission or an id already taken, and anything unreadable
// — a dropped fetch, a body cut off, a proxy's page — is "lost", to be asked about later by id. A 401 reloads the
// page into sign-in as check does.
export async function postTracked(machine: string, pane: string, text: string, id: string): Promise<SendAnswer> {
  let res: Response;
  try {
    res = await fetch("/api/submit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ machine, pane, text, id }) });
  } catch {
    return "lost";
  }
  if (res.status === 401) await check(res); // reloads into sign-in; check throws
  let body: unknown;
  try {
    const raw = await res.text();
    body = raw ? JSON.parse(raw) : null;
  } catch {
    return "lost";
  }
  if (body && typeof body === "object") {
    const b = body as { state?: unknown; error?: unknown };
    if (typeof b.state === "string" && TRACKED_STATES.has(b.state)) {
      return { state: b.state as "delivered" | "refused" | "pasted" | "unconfirmed", ...(typeof b.error === "string" ? { error: b.error } : {}) };
    }
    if (typeof b.error === "string") return { direct: b.error };
  }
  return "lost";
}
