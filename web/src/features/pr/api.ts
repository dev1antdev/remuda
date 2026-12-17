// The pull request panel's calls: what gh reads of GitHub on the pane's machine, and what the person writes there at a
// press. A gh that is not installed or not signed in answers a read with a problem, which the panel shows in place of
// everything.

import { getJSON, sendJSON } from "@/lib/http";

export type Problem = { kind: "missing" | "signed-out"; machine: string; command: string; tool?: "glab" };

export type Card = {
  id: string;
  number: number;
  title: string;
  url: string;
  state: string; // OPEN | MERGED | CLOSED
  draft: boolean;
  updated_at: string;
  head: string;
  base: string;
  author: string;
  checks?: string; // the head commit's rollup: SUCCESS | FAILURE | ERROR | PENDING | EXPECTED
  repository: string;
};

export type Remote = { name: string; repo?: string };
export type Checkout = { branch: string; remotes: Remote[]; repo: string };
export type BranchAnswer = { checkout?: Checkout; items?: Card[]; problem?: Problem };
export type Found = { items: Card[]; cursors: Record<string, string>; total?: number; problem?: Problem };

export type Comment = { id: string; author: string; body: string; url: string; at: string; state?: string; hunk?: string };
export type Thread = { id: string; path: string; line: number; resolved: boolean; outdated: boolean; can_resolve: boolean; can_reply: boolean; comments: Comment[]; more_replies?: number };
export type Check = { name: string; workflow?: string; run?: number; job?: number; status: string; conclusion?: string; url?: string; started_at?: string; completed_at?: string };
export type Reviewer = { login: string; state: string; team?: boolean };

export type Detail = {
  id: string;
  number: number;
  title: string;
  url: string;
  body: string;
  state: string;
  draft: boolean;
  author: string;
  head: string;
  base: string;
  head_oid: string;
  changed_files: number;
  additions: number;
  deletions: number;
  review_decision: string;
  mergeable: string;
  merge_state: string;
  auto_merge: boolean;
  delete_branch_on_merge?: boolean;
  merge_methods: string[];
  auto_allowed: boolean;
  repository: string;
  viewer: string;
  comments: Comment[];
  reviews: Comment[];
  threads: Thread[];
  checks: Check[];
  reviewers: Reviewer[];
  reviewers_error?: string;
  cut?: boolean;
  problem?: Problem;
  gitlab?: boolean;
  changed_more?: boolean;
};

export type Step = { number: number; name: string; status: string; conclusion?: string; started_at?: string; completed_at?: string };
export type Job = { id: number; name: string; status: string; conclusion?: string; url: string; steps: Step[]; problem?: Problem };
export type Log = { text: string; cut: boolean; problem?: Problem };
export type PRFile = { path: string; previous?: string; status: string; additions: number; deletions: number; patch?: string; no_patch?: boolean };
export type Files = { files: PRFile[]; cut?: boolean; problem?: Problem };

// A GitLab merge request's failed jobs: its head pipeline, every downstream pipeline its trigger jobs started, and the
// end of one job's log on demand.
export type PipelineCommit = { sha: string; short: string; title?: string };
export type FailedJob = { id: number; name: string; stage: string; status: string; reason?: string; allow_failure: boolean; trigger?: boolean; web_url: string };
export type Pipeline = {
  id: number;
  project: string;
  status: string;
  web_url: string;
  commit: PipelineCommit;
  via?: string[]; // the trigger jobs that led here, outermost first
  error?: string;
  triggers_error?: string;
  elsewhere?: boolean;
  more?: boolean;
  unread?: boolean;
  failed: FailedJob[];
};
export type PipelineTree = { label: string; url: string; pipelines: Pipeline[]; cut?: boolean };
export type Trace = { text: string; cut: boolean };

const q = (params: Record<string, string | number | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

export const fetchBranch = (machine: string, dir: string) => getJSON<BranchAnswer>(`/api/pr/branch?${q({ machine, dir })}`);

export type SearchAsk = { text: string; scope: string; state: string; cursors?: Record<string, string> };
export const fetchSearch = (machine: string, repo: string, ask: SearchAsk) =>
  getJSON<Found>(`/api/pr/search?${q({ machine, repo, q: ask.text, scope: ask.scope, state: ask.state, more: ask.cursors ? 1 : undefined, cursors: ask.cursors ? JSON.stringify(ask.cursors) : undefined })}`);

// PRRef names a request: a GitHub pull request by its repository and number, a GitLab merge request by its address
export type PRRef = { repo: string; number: number; url?: string };

// pageHeaders carries the header only the page's own fetch sends, which the panel's GitLab reads require
const pageHeaders = { headers: { "X-Remuda-Page": "1" } };

export const fetchDetail = (machine: string, ref: PRRef) =>
  getJSON<Detail>(ref.url ? `/api/pr/detail?${q({ machine, url: ref.url })}` : `/api/pr/detail?${q({ machine, repo: ref.repo, number: ref.number })}`, pageHeaders);
export const fetchJob = (machine: string, repo: string, job: number) => getJSON<Job>(`/api/pr/job?${q({ machine, repo, job })}`);
export const fetchLog = (machine: string, repo: string, job: number) => getJSON<Log>(`/api/pr/log?${q({ machine, repo, job })}`);
export const fetchFiles = (machine: string, ref: PRRef) =>
  getJSON<Files>(ref.url ? `/api/pr/files?${q({ machine, url: ref.url })}` : `/api/pr/files?${q({ machine, repo: ref.repo, number: ref.number })}`, pageHeaders);
export const fetchPipeline = (machine: string, pane: string) => getJSON<PipelineTree>(`/api/pr/pipeline?${q({ machine, pane })}`);
export const fetchTrace = (machine: string, pane: string, project: string, job: number) => getJSON<Trace>(`/api/pr/trace?${q({ machine, pane, project, job })}`);

type Target = { machine: string; repo: string; number: number };
export const postComment = (to: Target, body: string) => sendJSON("POST", "/api/pr/comment", { ...to, body });
export const postReply = (machine: string, thread: string, body: string) => sendJSON("POST", "/api/pr/reply", { machine, thread, body });
export const setResolved = (machine: string, thread: string, resolved: boolean) => sendJSON("POST", "/api/pr/resolve", { machine, thread, resolved });
export const askAgain = (to: Target, reviewer: string) => sendJSON("POST", "/api/pr/ask-again", { ...to, reviewer });

export type StateAction = "merge" | "squash" | "rebase" | "auto" | "cancel-auto" | "close" | "reopen";
export type StateChange = { action: StateAction; head?: string; id?: string; method?: string; subject?: string; body?: string };
export const changeState = (to: Target, change: StateChange) => sendJSON("POST", "/api/pr/state", { ...to, ...change });

// fixCheck hands one failed check to an agent: the server reads it with gh on the agent's machine and sends the message
export const fixCheck = (machine: string, pane: string, url: string, check: string) => sendJSON("POST", "/api/pr/failure", { machine, pane, url, check });
