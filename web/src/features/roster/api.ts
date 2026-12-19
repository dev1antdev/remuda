// The roster: every machine with the dictionary's hierarchy, and what changes it — workspaces, tabs and worktrees made and closed, machines added and named.

import type { BudgetStatus } from "@/features/usage/api";
import type { Retirement, RetiringHit } from "@/features/usage/retired";
import type { Login } from "./signin";
import { check, getJSON, sendJSON, withMachine } from "@/lib/http";
import { t } from "@/lib/i18n";
import { includedWords, type Included } from "./included";
import type { Leftover, Outcome } from "./tidy";

export type Status = "run" | "input" | "idle" | "done" | "shell";

export type Pane = {
  id: string;
  title: string;
  agent: string; // "" for a plain shell
  cwd: string;
  focused: boolean;
  status: Status;
  cols: number;
  rows: number;
  // the agent's lifecycle as the server reads it (last_active in unix ms); absent for a shell
  radar?: { state: "working" | "blocked" | "done" | "idle" | "unknown"; last_active?: number; since?: number; alert?: string };
  usage?: PaneUsage;
  said?: string; // the first line of the agent's last answer, once it finished
  pr?: PullRequest; // the last pull or merge request the agent named, "PR #15" / "MR !9"
  limit?: PaneLimit; // a subscription limit the agent stopped on, and the person's booking to continue it after the reset
  subagents?: PaneSubagents; // the subagents a Claude Code conversation runs: the sidebar's tree
  serves?: ServeOffer; // a dev server the pane announced and the previews found listening, offered as a preview
  asleep?: PaneAsleep; // a bare shell an agent put to sleep by itself left: who sleeps there, since when, unseen
};

// PaneAsleep is an agent an idle sleep put to sleep in its pane: its kind, its title, when it went, and whether its
// finish was never looked at
export type PaneAsleep = { agent: string; title?: string; at: string; unseen?: boolean };

// PaneSubagents is how many of a conversation's subagents work, the oldest few of them by name with the tool call each is
// on, and the id of the conversation's file the transcript viewer opens one in
export type PaneSubagents = { working?: number; session?: string; list?: WorkingSubagent[] };
export type WorkingSubagent = { id: string; description: string; doing?: string };

// ServeOffer is a dev server a pane announced: its port on the machine, the address as printed, what serves it, the
// trigger that offered it when it was one of the person's, and when
export type ServeOffer = { port: number; url?: string; label?: string; by?: string; at: string };

// PaneLimit is when the agent stopped on a plan limit and the harness's words, and the moment a booking continues it
export type PaneLimit = { hit_at?: string; text?: string; continue_at?: string };

// LimitWindow is one of an agent's subscription windows as it last reported it: claude | codex | opencode-go, 5h | week |
// month; scope names the model a weekly window is limited to; its forecast is when it runs out at the pace of its recent
// readings, or that it lasts to its reset, when the readings say a pace
export type LimitWindow = { agent: string; name: string; scope?: string; used: number; resets_at: string; at: string; forecast?: LimitForecast };

// LimitForecast: runs_out_at before the reset, or lasts; pace is percent of the window an hour
export type LimitForecast = { runs_out_at?: string; lasts?: boolean; pace: number };

// LimitError is why an agent's limits could not be read: an expired or locked sign-in, no sign-in, the provider's refusal,
// no plan, the provider asking to wait, or anything else
export type LimitError = "expired" | "locked" | "signed_out" | "refused" | "no_subscription" | "rate_limited" | "failed";

// LimitSpend is a monthly spend limit: what is used of it, in the currency's own units
export type LimitSpend = { used: number; limit: number; percent: number; currency: string };

// LimitAccount is one agent's subscription on a machine besides its windows: its plan, spend limit, why it failed and when it was last read
export type LimitAccount = { agent: string; plan?: string; spend?: LimitSpend; error?: LimitError; detail?: string; at?: string };

// MachineLimits is what a machine says of the plan limits: the windows read there and each agent's account
export type MachineLimits = { windows?: LimitWindow[]; accounts?: LimitAccount[] };

// PullRequest is the request the agent named and, for a GitHub one gh on the machine could read, how it stands; reading
// while gh reads it again, error why the last read failed (a status from before stands beside it)
export type PullRequest = { url: string; label: string; status?: PRStatus; reading?: boolean; error?: string };

export type PRStatus = {
  title?: string;
  state: string; // OPEN | MERGED | CLOSED
  draft: boolean;
  mergeable: string; // MERGEABLE | CONFLICTING | UNKNOWN
  merge_state?: string; // GitHub's mergeStateStatus: CLEAN merges now; DIRTY, BLOCKED, BEHIND, UNSTABLE
  review: string; // APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | ""
  threads?: number; // a GitLab merge request's discussion threads still open
  checks: { total: number; pass: number; fail: number; pending: number; skipped: number };
  closes?: ClosingIssue[]; // the GitHub issues the request closes once it merges
  at: string;
};

// ClosingIssue is an issue a pull request closes: its number, its address and its repository, owner/name
export type ClosingIssue = { number: number; url: string; repo: string };

// LivePort is a port a process of the workspace's checkout listens on, as the status bar reads them (ListeningPort)
export type LivePort = ListeningPort;

export type PaneUsage = {
  model: string;
  name: string;
  context: number; // tokens the last response read
  window: number; // the model's context window
  cost: number; // USD, API-equivalent
  turns: number;
  tokens: { input: number; output: number; cache_read: number; cache_write: number; cache_write_1h?: number; web_search?: number };
  updated?: number;
  unknown?: boolean;
  speed?: string; // what the last response ran at: "fast" in fast mode
  cache_at?: number; // unix ms: when the request behind the last response began, which starts its prompt cache entry's lifetime
  cache_ttl?: number; // seconds that entry lives (300 or 3600); with cache_at, or neither
};

export type Tab = {
  id: string;
  label: string;
  number: number;
  named: boolean;
  status: Status;
  panes: Pane[];
};

// FolderIconRef is a folder's icon as the roster carries it: an emoji, or a picture served at /api/icons/<image>
export type FolderIconRef = { emoji?: string; image?: string };

// Overlap is one file two checkouts of a repository both change against its main branch: whether their hunks touch
// the same lines (or lines side by side), and where in the base, from..to; no from is the whole file
export type Overlap = { path: string; lines: boolean; from?: number; to?: number; bases?: boolean };

// Collision is what a workspace's work shares with another checkout of its repository, and which of the two should
// land first and why: a pull request open, its agents at rest, the smaller change, else the name
export type Collision = {
  with: { machine: string; workspace: string; name: string; dir: string; branch?: string };
  files: Overlap[];
  more?: number; // files past the ones named
  lines: boolean;
  first: boolean;
  why: "pr" | "rest" | "smaller" | "name";
  main: string; // the branch both were read against
};

// RiskReason is one thing that makes a review riskier and the points it adds, out of the score's 100
export type RiskReason = { kind: string; points: number; count?: number; lines?: number; paths?: string[]; same?: boolean; with?: string };

// Risk is a review's score out of 100, its level and its reasons, the weightiest first
export type Risk = { score: number; level: "low" | "medium" | "high"; reasons: RiskReason[] };

// JiraIssue is an issue a workspace's branch or agents name, as last read from the person's Jira site
export type JiraIssue = { key: string; summary: string; status: string; category: string; assignee?: string; url: string };

// Progress is one agent's own progress line on its workspace's card, with the agent and when it was published
export type Progress = { pane: string; agent: string; text: string; at: string; outdated?: boolean };
// CreationStep is the step a background worktree create is on: before its workspace exists (queued, fetch, checkout)
// and after (files, setup, agent)
export type CreationStep = "queued" | "fetch" | "checkout" | "files" | "setup" | "agent";

// Creation is a worktree being made in the background, or one that failed and awaits Retry or Dismiss in the sidebar
export type Creation = {
  id: string;
  root: string; // the repository's main folder, the folder the sidebar groups by
  branch: string;
  name?: string; // the workspace's name, when the person typed one
  step: CreationStep;
  failed?: boolean;
  error?: string; // git's or the core's last line, for a failed one
  started: string; // the moment it began, RFC 3339
};


export type Session = {
  id: string;
  name: string;
  status: Status;
  active_tab_id: string;
  worktree?: { repo_key: string; repo_name: string; linked: boolean; checkout_path: string };
  dir?: string;
  branch?: string; // the branch the folder has checked out, a short hash when detached; none outside git
  sync?: { ahead: number; behind: number }; // that branch against its upstream as of the last fetch; none without one
  folder?: string; // the folder the sidebar groups by: the repository's main folder for a checkout, else the workspace's
  icon?: FolderIconRef; // the folder's icon, the person's own
  note?: string; // the person's note on this checkout, kept after the workspace closes
  progress?: Progress[]; // the agents' own progress updates, current first, newest first
  review?: { changed: number; fresh: number; ready?: boolean; risk?: Risk }; // uncommitted files; fresh = moved since the reviewer looked; ready = rejected at the last look and the agent says it is ready for another; risk = how risky its review is, and why
  collisions?: Collision[]; // the other checkouts of its repository changing the same files against the main branch, the same lines first
  muted_until?: string; // the folder is silenced until then: no push, no webhook, no feed row
  scratch?: boolean; // the floating terminal's own shell: the drawer shows it, the sidebar and the palette leave it out
  jira?: JiraIssue[]; // the Jira issues its branch and its agents name, once the person set a site
  ports?: ListeningPort[]; // the ports its processes listen on, as last read while a page looks (internal/ports)
  asleep?: Asleep; // put to sleep by the person: its agents left, waking resumes them (features/sleep)
  creating?: CreationStep; // the step of the background create that opened this workspace, until it ends
  tabs: Tab[];
};

// ListeningPort is a port a workspace's process listens on: its program, what it serves (vite, next…) when its arguments
// say, its pid, and where it listens as a person writes it — localhost:5173, *:8080
export type ListeningPort = { port: number; process: string; label?: string; pid: number; address: string };

// a machine's vitals, read by internal/health a few minutes apart
// one probe's load and the disk's free percentage
export type Sample = { at: string; load: number; disk_free: number; mem?: number; temp?: number }; // mem: % in use; temp: the CPU's °C

// what a Raspberry Pi's firmware held the board back for: now, and since boot when its word was readable
export type Throttle = { now: string[]; since?: string[]; word?: string };

export type Health = {
  at: string;
  os?: string;
  claude?: string;
  claude_via?: "brew" | "npm" | "native" | "";
  codex?: string;
  codex_via?: "brew" | "npm" | "native" | "";
  gemini?: string;
  gemini_via?: "brew" | "npm" | "native" | "";
  kimi?: string;
  kimi_via?: "brew" | "npm" | "native" | "";
  opencode?: string;
  opencode_via?: "brew" | "npm" | "native" | "";
  arch?: string;
  remuda?: string;
  disk_free_gb: number;
  disk_used_pct: number;
  load1: number;
  cores?: number; // what a load of 1.0 per core means
  history?: Sample[]; // the day's probes, oldest first, kept in the state dir's vitals.json
  uptime?: string;
  error?: string;
  code_server?: string; // the release linked under ~/.local/opt/code-server
  remuda_core?: string; // ~/.local/bin/remuda-core's version
  statusline?: boolean; // remuda's wrapper stands before Claude Code's status line there, keeping its plan limits
  claude_login?: Login; // when Claude Code's stored sign-in there ends, as `claude auth status` last said
  claude_model?: string; // the default model Claude Code's user settings keep there
  claude_fast?: boolean; // fast mode saved on in those settings: every session there starts in it
  model?: string; // the board or the computer: "Raspberry Pi 4 Model B Rev 1.5", "Mac16,1"
  mem_total_mb?: number;
  mem_avail_mb?: number; // what a new program could have without swapping
  swap_total_mb?: number;
  swap_used_mb?: number;
  temp_c?: number; // the CPU's, where the system tells it without sudo
  temp_crit_c?: number;
  freq_mhz?: number;
  freq_max_mhz?: number;
  throttle?: Throttle;
  battery?: Battery; // the machine's own, none on a desktop
};

// Battery is a machine's own battery: how full, and whether it runs on it (the charger away) or charges
export type Battery = { percent: number; discharging?: boolean; charging?: boolean };

// the newest versions out there; remuda is its own newest release on GitHub
export type Latest = { at: string; claude?: string; codex?: string; gemini?: string; kimi?: string; opencode?: string; remuda?: string; code?: string }; // code: the code-server this remuda installs

export type Tailscale = { state: "starting" | "needs_login" | "running" | "error"; login_url?: string; url?: string; hostname?: string; error?: string };

// the keep-awake switch of a machine and whether the hold stands: how many of its agents work, or why it could not hold
export type Awake = { on: boolean; held: boolean; working: number; error?: string };

export type Machine = {
  id: string;
  label: string;
  host?: string;
  source?: string; // always "" now: the roster named herdr's machine list once
  state: "connected" | "connecting" | "error";
  error?: string;
  reached?: boolean; // its ssh master is up, though its herdr or remuda-core may not answer: nothing to wake
  os?: string; // "darwin" | "linux" | "windows", absent while unknown: a Windows PC has no code-server (features/roster/system.ts)
  sessions: Session[];
  health?: Health;
  awake?: Awake;
  stopped?: StoppedChat[]; // the chats a reboot stopped there: their panes are bare shells again, one Resume brings them back
  mac?: string; // the address a wake-up packet names, when the person set one
  limits?: MachineLimits; // the agents' plan limits as the machine last reported them
  retiring?: RetiringHit[]; // what starts or runs there on a model or mode being retired
  resuming?: boolean; // the stopped chats are being resumed there now, pressed or by themselves: no Resume offered meanwhile
  creating?: Creation[]; // background worktree creates whose workspace is not in this roster yet, and the ones that failed
};

// StoppedChat is a chat whose pane came back from a reboot as a bare shell: the agent it ran and the pane's title
// dir and command: the folder it lived in and the command that brings it back, as "Resume after restart" shows them;
// from "herdr": an agent that ran in herdr before the machine moved to remuda-core, its pane gone with herdr
export type StoppedChat = { pane: string; agent: string; title: string; dir?: string; command?: string; from?: "herdr"; warning?: string; bare?: string };

// Asleep is a workspace the person put to sleep: since when, and how many agents wait to be woken
export type Asleep = { at: string; agents: number };

export type AgentKind = { id: string; label: string };

// ServerHost is the host of a remuda serving the page only (remuda -server): no machine of the fleet, its vitals behind the Server place
export type ServerHost = { id: string; label: string; health?: Health };

export type Roster = { machines: Machine[]; agents: AgentKind[]; version?: string; latest?: Latest; tailscale?: Tailscale; feed?: number; feed_rev?: number; unread?: number; budgets?: BudgetStatus[]; jira?: string; server?: ServerHost; retirements?: Retirement[]; offers?: string[]; withdrawn?: string[] }; // feed: the newest activity entry's id, for the toasts; feed_rev: moves with every change of the activity, so an open panel reads it again; unread: how many entries no device has read, for the bell's dot (a viewer's roster has none); withdrawn: the tags of the notifications taken back within a day; budgets: the spending limits with their spend so far; jira: the Jira site, when set; retirements: the models and modes being retired; offers: the plan limits' open offers, by id

let boot: string | null = null;

// serverBoot is the id of the remuda process this page last heard from (the roster's X-Remuda-Boot): a send's
// check names the same one only while no restart of remuda lies between them.
export const serverBoot = (): string | null => boot;

// fetchRoster returns null when the roster is unchanged (304 via ETag); viewOnly says a viewer link signed this page in.
export async function fetchRoster(etag: string | null): Promise<{ roster: Roster | null; etag: string | null; version: string | null; viewOnly: boolean }> {
  const res = await fetch("/api/roster", { headers: etag ? { "If-None-Match": etag } : {} });
  boot = res.headers.get("X-Remuda-Boot");
  const version = res.headers.get("X-Remuda-Version");
  const viewOnly = res.headers.get("X-Remuda-Viewer") === "1";
  if (res.status === 304) return { roster: null, etag, version, viewOnly };
  await check(res);
  return { roster: (await res.json()) as Roster, etag: res.headers.get("ETag"), version, viewOnly };
}

export const refreshHealth = (machineId: string): Promise<{ health: Health | null; latest: Latest }> =>
  getJSON(`/api/machines/${encodeURIComponent(machineId)}/health`, { method: "POST" });

// the pane is on screen: a held "done" in the sidebar comes down
export const markSeen = (machine: string, pane: string): Promise<void> => sendJSON("POST", "/api/seen", { machine, pane });

export const submitPrompt = (machine: string, pane: string, text: string): Promise<void> => sendJSON("POST", "/api/submit", { machine, pane, text });

export const sendKeys = (machine: string, pane: string, keys: string[]): Promise<void> => sendJSON("POST", "/api/keys", { machine, pane, keys });

// Created is what the create calls return: the container exists either way, a warning says the agent in it failed to
// start, a note what a new worktree got from .worktreeinclude
export type Created = { pane: string; warning?: string; note?: string };

async function create(url: string, req: unknown): Promise<Created> {
  const body = await sendJSON<{ pane: string; agent_error?: string; included?: Included; include_error?: string }>("POST", url, req);
  return {
    pane: body.pane,
    warning: body.agent_error ? t("Created, but the agent failed to start: {error}", { error: body.agent_error }) : undefined,
    note: includedWords(body.included, body.include_error) || undefined,
  };
}

// StartExtras are the person's choices for the agent: a model, extra arguments as typed, a first prompt sent once it is up
export type StartExtras = { model?: string; args?: string; prompt?: string };

export const createSession = (req: { machine: string; name: string; dir: string; agent: string } & StartExtras) => create("/api/sessions", req);

// resume: a session id of the folder, the agent coming back to that conversation
export const createTab = (req: { machine: string; workspace: string; name: string; agent: string; resume?: string } & StartExtras) => create("/api/tabs", req);

export const createWorktree = (req: { machine: string; workspace: string; branch: string; base: string; name: string; agent: string } & StartExtras) => create("/api/worktrees", req);

// a workspace closed; the worktree it stood on, when herdr or remuda made it, taken down after it as far as nothing is lost
export const killSession = (machineId: string, id: string): Promise<{ worktree?: Outcome }> => sendJSON("DELETE", withMachine(`/api/sessions/${encodeURIComponent(id)}`, machineId));
// the worktrees under the machine's ~/.herdr/worktrees no workspace has open, and the clean ones of them removed
export const listLeftovers = (machineId: string): Promise<{ root: string; leftovers: Leftover[] }> => getJSON(`/api/machines/${encodeURIComponent(machineId)}/leftovers`);
export const removeLeftovers = (machineId: string, paths: string[]): Promise<{ outcomes: Outcome[] }> => sendJSON("POST", `/api/machines/${encodeURIComponent(machineId)}/leftovers/remove`, { paths });

export const closeTab = (machineId: string, id: string): Promise<void> => sendJSON("DELETE", withMachine(`/api/tabs/${encodeURIComponent(id)}`, machineId));

export const renameTab = (machineId: string, id: string, label: string): Promise<void> => sendJSON("PATCH", withMachine(`/api/tabs/${encodeURIComponent(id)}`, machineId), { label });

export const renameSession = (machineId: string, id: string, label: string): Promise<void> =>
  sendJSON("PATCH", withMachine(`/api/sessions/${encodeURIComponent(id)}`, machineId), { label });

export const addMachine = (req: { label: string; host: string }): Promise<void> => sendJSON("POST", "/api/machines", req);

export const renameMachine = (id: string, label: string): Promise<void> => sendJSON("PATCH", `/api/machines/${encodeURIComponent(id)}`, { label }).then(() => undefined);

export const removeMachine = (id: string): Promise<void> => sendJSON("DELETE", `/api/machines/${encodeURIComponent(id)}`);

// setMachineOrder keeps the machines in the order given, on the cockpit: every device lists them so
export const setMachineOrder = (ids: string[]): Promise<void> => sendJSON("PUT", "/api/machines/order", { ids }).then(() => undefined);

// a workspace folder silenced until a moment: no push, no webhook, no feed row from its panes until then
export const muteWorkspace = (machine: string, dir: string, until: Date): Promise<{ muted_until: string }> => sendJSON("PUT", "/api/mutes", { machine, dir, until: until.toISOString() });

export const unmuteWorkspace = (machine: string, dir: string): Promise<void> => sendJSON("DELETE", "/api/mutes", { machine, dir }).then(() => undefined);

export const setAwake = (id: string, on: boolean): Promise<Awake> => sendJSON("PATCH", `/api/machines/${encodeURIComponent(id)}/awake`, { on });

// setMachineMAC keeps the address a wake-up packet names; an empty one forgets it
export const setMachineMAC = (id: string, mac: string): Promise<{ mac: string }> => sendJSON("PATCH", `/api/machines/${encodeURIComponent(id)}`, { mac });

// wakeMachine sends the magic packet from this remuda's own network; the answer says on how many addresses
export const wakeMachine = (id: string): Promise<{ sent: number; mac: string }> => sendJSON("POST", `/api/machines/${encodeURIComponent(id)}/wake`, {});

// Handed is what a hand-off to the agent answers: the request's label and how long the message was
export type Handed = { ok: boolean; label: string; chars: number };

// the failed checks' log of the pane's pull request, read with gh on the machine, sent to the pane's agent
export const handFailure = (machine: string, pane: string): Promise<Handed> => sendJSON("POST", "/api/pr/failure", { machine, pane });

// the reviews and line comments of the pane's pull request, sent to the pane's agent
export const sendReview = (machine: string, pane: string): Promise<Handed> => sendJSON("POST", "/api/pr/review", { machine, pane });

