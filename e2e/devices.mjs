// The device fixture: the e2e run's throwaway remuda and remuda-core, with the REM-77 state served to a phone by a
// small proxy. scripts/e2e.sh runs it with E2E_DEVICES=<IP>:<port> (a literal address on the LAN or tailnet, never
// 0.0.0.0, :: or a hostname); the proxy listens only there, in front of remuda, until Ctrl-C. Smoke, display and
// Chrome do not run.
//
// The fixture data below is a copy of e2e/display.mjs's REM-77 subset — the repository builder (:548-615), seed()'s
// workspaces (:661-747), TWIN_TABS (:1218-1222), PROMPTS_SESSION and PROMPTS_CHAT (:1173-1206), DENIED (:1686-1689),
// ASKED (:1308), freshOpinion (:781-798), fakeSecrets (:1034-1042), fakeQuestion (:1312-1323), fakeOpinion (:799-816),
// dressCollisions (:1647-1667) and dressRoster (:1424-1459) — changed together with it.
//
// It is inert: only the writes in ALLOWED go through (sign-in, pairing code, prefs, seen marks, a feed read, an
// attachment upload and the terminal's HTTP stream), and every other non-GET is refused (403 "the device fixture is
// inert") and logged REFUSED beside every passed write as WRITE. GitHub-backed reads are answered here and never
// forwarded; asking for an opinion is refused; nothing is sent to a pane or answers a question.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { connect as netConnect, isIP } from "node:net";

const base = process.env.E2E_URL;
const token = process.env.E2E_TOKEN;
const tmp = process.env.E2E_TMP;
const devices = process.env.E2E_DEVICES;
for (const [name, value] of Object.entries({ E2E_URL: base, E2E_TOKEN: token, E2E_TMP: tmp, E2E_DEVICES: devices })) {
  if (!value) throw new Error(`${name} is not set`);
}

// the proxy listens on E2E_DEVICES only: a literal IP and a port, never the unspecified addresses
const deviceAddr = (() => {
  const bracketed = /^\[([^\]]+)\]:(\d+)$/.exec(devices);
  const plain = bracketed ? null : /^([^:\s]+):(\d+)$/.exec(devices);
  const host = bracketed?.[1] ?? plain?.[1] ?? "";
  const port = Number(bracketed?.[2] ?? plain?.[2] ?? NaN);
  const family = isIP(host);
  const unspecified = family === 4 ? host === "0.0.0.0" : family === 6 ? /^[0:]+$/.test(host) : false;
  if (!host || !(port >= 1 && port <= 65535) || !family || unspecified) {
    console.error("devices: E2E_DEVICES must be a literal IP and port, like 192.168.1.9:7432 (never 0.0.0.0 or ::)");
    process.exit(2);
  }
  return { host, port, origin: `http://${bracketed ? `[${host}]` : host}:${port}` };
})();

const upstream = new URL(base);
const upHost = upstream.hostname;
const upPort = Number(upstream.port || 80);
const writeLog = `${tmp}/devices-writes.log`;

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the repository (display.mjs:548-615) ----

// git is the fixture's own: no global config, so a person's commit.gpgSign, hooks or template never reaches a test
// commit, and no prompt can stop it
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.email=e2e@remuda.invalid", "-c", "user.name=e2e", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, stdio: "pipe", env: gitEnv },
  );
const appDir = `${tmp}/devices/app`;
const notesDir = `${tmp}/devices/notes`;
const goLines = (greeting, answer) =>
  [
    "package main",
    "",
    'import "fmt"',
    "",
    "func main() {",
    `\tfmt.Println("${greeting}")`,
    ...Array.from({ length: 40 }, (_, i) => `\t// step ${i + 1} of the long walk`),
    "}",
    "",
    "func answer() int {",
    `\treturn ${answer}`,
    "}",
    "",
  ].join("\n");
// the token is made here, its letters in another order, so no secret sits in this file
const shuffledKey = (n) => Array.from({ length: n }, (_, i) => "Zq8vK2mWp4Lr7Tb9Xs3Nd6Hc1JyQe5Gu0"[(i * 7 + 3) % 33]).join("");

function buildRepository() {
  mkdirSync(appDir, { recursive: true });
  mkdirSync(notesDir, { recursive: true });
  git(appDir, "init", "-q", "-b", "main");
  // the repository holds work of every kind for the Changes lens: a file edited in two places far apart, a staged
  // edit, a deleted file and a new one
  mkdirSync(`${appDir}/src`, { recursive: true });
  mkdirSync(`${appDir}/docs`, { recursive: true });
  writeFileSync(`${appDir}/README.md`, "# app\n");
  writeFileSync(`${appDir}/src/app.go`, goLines("hello", 41));
  writeFileSync(`${appDir}/docs/notes.md`, "# Notes\n\nThe first note.\n");
  writeFileSync(`${appDir}/old.txt`, "an old file\n");
  // for the project tree: a folder git ignores, a link, a file whose icon has a light theme's own
  writeFileSync(`${appDir}/.gitignore`, "build/\n");
  writeFileSync(`${appDir}/app.toml`, 'name = "app"\n');
  symlinkSync("README.md", `${appDir}/latest.md`);
  // Claude Code's own approvals committed by mistake, one of them carrying a token: the lens head warns of it
  mkdirSync(`${appDir}/.claude`, { recursive: true });
  writeFileSync(`${appDir}/.claude/settings.local.json`, `${JSON.stringify({ permissions: { allow: ["Bash(npm test)", `Bash(curl -H 'Authorization: Bearer ${shuffledKey(40)}' https://deploy.internal)`] } }, null, 2)}\n`);
  git(appDir, "add", "-A");
  git(appDir, "add", "-f", ".claude/settings.local.json"); // past an excludes file that ignores it, as Claude Code sets one up
  git(appDir, "commit", "-q", "-m", "init");
  // a tag on the first commit, a bare origin it went to, and a second commit not pushed yet
  git(appDir, "tag", "v0.1.0");
  const originDir = `${tmp}/devices/origin.git`;
  git(`${tmp}/devices`, "init", "-q", "--bare", originDir);
  git(appDir, "remote", "add", "origin", originDir);
  git(appDir, "push", "-q", "-u", "origin", "main");
  writeFileSync(`${appDir}/README.md`, "# the app\n");
  git(appDir, "commit", "-q", "-am", "docs: name the app");
  writeFileSync(`${appDir}/src/app.go`, goLines("hello, world", 42));
  writeFileSync(`${appDir}/docs/notes.md`, "# Notes\n\nThe first note.\nA second note, staged.\n");
  git(appDir, "add", "docs/notes.md");
  git(appDir, "rm", "-q", "old.txt");
  writeFileSync(`${appDir}/src/new.ts`, ['export const fresh = "a new file";', "// " + "the long line that scrolls sideways inside its diff instead of widening the page ".repeat(3).trim()].join("\n") + "\n");
  mkdirSync(`${appDir}/build`, { recursive: true });
  writeFileSync(`${appDir}/build/out.txt`, "built\n");
}

// ---- the fixture data (display.mjs, REM-77's subset) ----

// TWIN_TABS: two long tab names that share a beginning and differ only at their ending (REM-67)
const TWIN_TABS = {
  en: ["Draw every screen of the page at two widths", "Draw every screen of the page at three widths"],
  ru: ["Нарисовать каждый экран страницы в двух ширинах", "Нарисовать каждый экран страницы в трёх ширинах"],
};
// PROMPTS_CHAT is the dressed pane's conversation for the chat's own screens: an answer whose calls make one card —
// a read, an edit with its change, a test that failed and passed again — then a turn under way, a message the person
// sent while it worked inside it, its last call still running; the question route says what Claude Code's spinner says
const PROMPTS_SESSION = "0e2e0000-7777-4000-8000-0000000000aa";
const PROMPTS_CHAT = [
  { role: "user", ts: iso(now - 14 * 60e3), ids: ["e2e-p1"], parts: [{ type: "text", text: "Draw the **prompts list** beside the chat, newest first." }] },
  {
    role: "assistant",
    ts: iso(now - 14 * 60e3 + 3e3),
    ids: ["e2e-p1a"],
    took: 252,
    tokens: 38000,
    output: 9100,
    cost: 0.42,
    parts: [
      { type: "text", text: "I'll start with the cards." },
      { type: "tool", tool_name: "Read", tool_id: "toolu_e2e_p1", at: iso(now - 14 * 60e3 + 4e3), took: 0.2, input: { file_path: `${appDir}/src/app.go` }, output: "package main" },
      { type: "tool", tool_name: "Edit", tool_id: "toolu_e2e_p2", at: iso(now - 14 * 60e3 + 9e3), took: 0.4, input: { file_path: `${appDir}/src/app.go`, old_string: 'fmt.Println("hello")', new_string: 'fmt.Println("hello, prompts")' }, output: "The file was updated." },
      { type: "thinking", text: "The test should cover the newest-first order." },
      { type: "tool", tool_name: "Bash", tool_id: "toolu_e2e_p3", at: iso(now - 13 * 60e3), took: 3.1, input: { command: "go test ./..." }, output: "--- FAIL: TestPrompts", is_error: true },
      { type: "tool", tool_name: "Bash", tool_id: "toolu_e2e_p4", at: iso(now - 12 * 60e3), took: 2.7, input: { command: "go test ./..." }, output: "ok" },
      { type: "text", text: "Drew the list and its sheet on a phone. The tests pass now; the card opens in place and the log jumps to its turn." },
    ],
  },
  { role: "user", ts: iso(now - 6 * 60e3), ids: ["e2e-p2"], parts: [{ type: "text", text: "Now show the spinner's progress over the composer." }] },
  {
    role: "assistant",
    ts: iso(now - 6 * 60e3 + 2e3),
    ids: ["e2e-p2a", "e2e-p2m"],
    output: 2100,
    parts: [
      { type: "tool", tool_name: "Read", tool_id: "toolu_e2e_p5", at: iso(now - 5 * 60e3), took: 0.1, input: { file_path: `${appDir}/README.md` }, output: "# app" },
      { type: "queued", text: "Show it on the **sidebar card** too.", at: iso(now - 4 * 60e3) },
      { type: "tool", tool_name: "Bash", tool_id: "toolu_e2e_p6", at: iso(now - 20e3), input: { command: "npm test -- progress" } },
    ],
  },
];
// DENIED is what the dressed Claude Code pane's conversation was denied without asking, for the chat lens's notice
const DENIED = [
  { tool: "Bash", what: "npm install --save-dev vitest", at: iso(now - 20 * 60e3), tool_id: "toolu_e2e_1" },
  { tool: "Write", what: `${appDir}/src/new-screen.tsx`, at: iso(now - 18 * 60e3), tool_id: "toolu_e2e_2" },
];
const ASKED = "Bash command\ngo build ./...\nbuild the app\nDo you want to proceed?";

// freshOpinion is the second opinion of the repository: four comments on src/app.go and the README, one of them on a
// line its diff folds away and one on a file the lens does not list
const freshOpinion = () => ({
  machine: "local",
  dir: appDir,
  agent: "codex",
  tab: "w1:t9",
  pane: "w1:p9",
  asked: iso(now),
  answered: iso(now),
  state: "done",
  summary: "Two real problems in src/app.go.",
  close: true,
  comments: [
    { id: 1, path: "src/app.go", line: 6, severity: "high", text: "the greeting is printed twice when -quiet is set" },
    { id: 2, path: "src/app.go", line: 50, severity: "low", text: "answer() changed without a test" },
    { id: 3, path: "src/app.go", line: 30, text: "this step comment is stale" },
    { id: 4, path: "README.md", line: 1, text: "the README says nothing of the change" },
  ],
});

// secrets is the secret check for the repository: a token on src/app.go's changed greeting, and a keystore it cannot read
const secrets = () => ({
  findings: [
    { file: "src/app.go", line: 6, rule: "github-token", excerpt: 'fmt.Println("ghp_••••••••a1B2")' },
    { file: "certs/release.p12", line: 0, rule: "key-file", excerpt: "release.p12" },
  ],
  skipped: [{ path: "assets/logo.png", why: "binary" }],
  files: 4,
  at: iso(now),
});

// dressCollisions has the repository and its worktree change the same lines of src/app.go, and the repository the same
// file as a clone on a machine not on the sidebar; each with a risk the Review mode's queue sorts and draws
function dressCollisions(session) {
  const peer = (other, name) => ({ machine: "local", workspace: other.id, name, dir: other.id === app.id ? appDir : `${appDir}-feature-x` });
  const files = [{ path: "src/app.go", lines: true, from: 6, to: 12 }, { path: "README.md", lines: false }];
  if (session.id === app.id) {
    session.collisions = [
      { with: peer(tree, "feature-x"), files, lines: true, first: true, why: "pr", main: "main" },
      { with: { machine: "gog", workspace: "w9", name: "api", dir: "/srv/app" }, files: [{ path: "go.mod", lines: false }], lines: false, first: false, why: "smaller", main: "origin/main" },
    ];
    const reasons = [
      { kind: "checks", points: 20, count: 1 },
      { kind: "collision", points: 20, same: true, with: "feature-x" },
      { kind: "migration", points: 15, count: 1, paths: ["db/migrations/0042_users.sql"] },
      { kind: "untested", points: 5, count: 1, paths: ["src/app.go"] },
    ];
    session.review = { ...(session.review ?? { changed: 4, fresh: 4 }), risk: { score: 60, level: "high", reasons } };
  }
  if (session.id === tree.id) {
    session.collisions = [{ with: peer(app, "app"), files, lines: true, first: false, why: "pr", main: "main" }];
    session.review = { ...(session.review ?? { changed: 2, fresh: 2 }), risk: { score: 20, level: "medium", reasons: [{ kind: "collision", points: 20, same: true, with: "app" }] } };
  }
}

// ---- the workspaces and the dressing ----

async function api(method, path, body) {
  const response = await fetch(base + path, {
    signal: AbortSignal.timeout(90_000),
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${(await response.text()).trim()}`);
  return response.headers.get("content-type")?.includes("json") ? response.json() : response.text();
}

async function until(check, seconds) {
  for (let i = 0; i < seconds * 5; i++) {
    const value = await check();
    if (value) return value;
    await sleep(200);
  }
  return null;
}

// the three agent panes of the repository and its worktree, without the PR badges (the fixture reads no GitHub)
let app, tree, notes, paneA1, paneA2, paneB, paneN, DRESS;

async function seed() {
  app = await api("POST", "/api/sessions", { machine: "local", dir: appDir, name: "app", agent: "shell" });
  await api("POST", "/api/tabs", { machine: "local", workspace: app.id, name: "", agent: "shell" });
  tree = await api("POST", "/api/worktrees", { machine: "local", workspace: app.id, branch: "feature-x", base: "main", name: "feature-x", agent: "shell" });
  notes = await api("POST", "/api/sessions", { machine: "local", dir: notesDir, name: "notes", agent: "shell" });
  const ready = await until(async () => {
    const list = (await api("GET", "/api/roster")).machines.find((m) => m.id === "local")?.sessions ?? [];
    const a = list.find((s) => s.id === app.id);
    const b = list.find((s) => s.id === tree.id);
    const n = list.find((s) => s.id === notes.id);
    return a?.tabs.length >= 2 && b && n?.tabs[0]?.panes[0] ? { a, b, n } : null;
  }, 20);
  if (!ready) throw new Error("the seeded workspaces did not reach the roster");
  paneA1 = ready.a.tabs[0].panes[0].id;
  paneN = ready.n.tabs[0].panes[0].id;
  paneA2 = ready.a.tabs[1].panes[0].id;
  paneB = ready.b.tabs[0].panes[0].id;
  DRESS = {
    [paneA1]: {
      agent: "claude",
      status: "run",
      title: "Draw every screen of the page at two widths",
      radar: { state: "working", since: now - 3 * 60e3, last_active: now },
      subagents: { working: 3, session: "0c7a6c1e-2a43-4c1a-9a5e-3c1f0b6f8a11", list: [{ id: "agent-a1", description: "explore · cart service", doing: "Read · service.go" }, { id: "agent-a2", description: "test-runner", doing: "Bash · go test ./..." }] },
      usage: { model: "claude-opus-4-5", name: "Opus 4.5", context: 124000, window: 200000, cost: 4.2, turns: 12, tokens: { input: 1200, output: 3400, cache_read: 98000, cache_write: 2100 } },
    },
    [paneA2]: {
      agent: "codex",
      status: "input",
      title: "Check the build",
      radar: { state: "blocked", since: now - 60e3, last_active: now - 60e3 },
    },
    [paneB]: {
      agent: "claude",
      status: "done",
      title: "Rename the flag everywhere it is read",
      radar: { state: "done", last_active: now - 10 * 60e3 },
      usage: { model: "claude-opus-5-5", name: "Opus 5.5", context: 418000, window: 1000000, cost: 6.1, turns: 40, tokens: { input: 900, output: 21000, cache_read: 380000, cache_write: 38000, cache_write_1h: 38000 }, updated: now - 10 * 60e3, cache_at: now - 11 * 60e3, cache_ttl: 3600 },
      said: "The flag is renamed in all twelve places, the tests pass and the release notes say so.",
    },
  };
}

// dressRoster gives the run's own machine its plan limits (5h 62 %, week 86 %: the pill's plan marker) and every
// session and pane the fixture's state: the icon and branches, notes asleep, the twin tab names, the collisions, the
// agent panes, and nothing of the person's or the network's
function dressRoster(roster) {
  for (const machine of roster.machines ?? []) {
    if (machine.id !== "local") continue;
    const health = machine.health ?? { at: iso(now), disk_free_gb: 120, disk_used_pct: 30, load1: 0.4 };
    machine.health = { ...health, claude: health.claude || "2.1.322", claude_model: "claude-opus-4-8", claude_fast: true, claude_login: { expires: iso(now + 36 * 3600e3), at: iso(now) }, battery: { percent: 64, discharging: true } };
    machine.limits = {
      wrapped: true,
      windows: [
        { agent: "claude", name: "5h", used: 62, resets_at: iso(now + 2 * 3600e3), at: iso(now), forecast: { runs_out_at: iso(now + 70 * 60e3), pace: 32.6 } },
        { agent: "claude", name: "week", used: 86, resets_at: iso(now + 3 * 86400e3), at: iso(now), forecast: { lasts: true, pace: 0.2 } },
        { agent: "codex", name: "week", used: 31, resets_at: iso(now + 5 * 86400e3), at: iso(now) },
      ],
    };
    for (const session of machine.sessions ?? []) {
      if (session.id === app.id || session.id === tree.id) session.icon = { emoji: "🦊" };
      if (session.id === app.id) session.branch ??= "main";
      if (session.id === tree.id) session.branch ??= "feature-x";
      if (session.id === notes.id) session.asleep = { at: iso(now - 40 * 60e3), agents: 2 };
      if (session.id === app.id) {
        for (const [i, tab] of (session.tabs ?? []).slice(0, 2).entries()) Object.assign(tab, { named: true, label: TWIN_TABS.ru[i] });
        session.sync = { ahead: 2, behind: 1 };
      }
      dressCollisions(session);
      for (const tab of session.tabs ?? []) for (const pane of tab.panes ?? []) Object.assign(pane, DRESS[pane.id] ?? {});
    }
  }
  return roster;
}

// dressChat gives the agent pane's full conversation the fixture's turns and its denied calls; a tail (last=N) is a
// different read and is forwarded as it is
function dressChat(chat) {
  chat.turns = PROMPTS_CHAT;
  chat.session_id ||= PROMPTS_SESSION;
  chat.denied = DENIED;
  return chat;
}

// question is the pane's screen read as the phone chat screens show it: the agent pane's progress line in
// acceptEdits mode, an asking pane's dialog, nothing for the rest
function question(pane) {
  if (pane === paneA1) return { question: null, mode: "acceptEdits", progress: { verb: "Refactoring", seconds: 134, tokens: 6800 } };
  return { question: DRESS[pane]?.status === "input" ? { text: ASKED, options: [{ label: "Yes" }, { label: "No" }] } : null };
}

let opinionState = null;
const sameDir = (dir) => (dir ?? "").replace(/\/+$/, "") === appDir;

function opinionAnswer(method, pathname, url, sent) {
  const ours = sameDir(url.searchParams.get("dir") ?? sent.dir ?? "");
  if (method === "POST" && pathname !== "/api/opinion/dismiss") return [400, { error: "the device fixture asks no agent" }];
  if (!ours) return [200, { opinion: null }];
  opinionState ??= freshOpinion();
  if (method === "POST") {
    const ids = sent.ids ?? [];
    opinionState = { ...opinionState, comments: opinionState.comments.map((c) => (ids.length === 0 || ids.includes(c.id) ? { ...c, dismissed: true } : c)) };
  }
  const body = method === "DELETE" ? { ok: true } : { opinion: opinionState };
  if (method === "DELETE") opinionState = null;
  return [200, body];
}

// ---- the inertness, the write log and the proxy ----

const ALLOWED = [
  ["POST", /^\/api\/login$/],
  ["POST", /^\/api\/pairing-code$/],
  ["DELETE", /^\/api\/pairing-code\/[^/]+$/],
  ["PUT", /^\/api\/prefs$/],
  ["POST", /^\/api\/seen$/],
  ["POST", /^\/api\/review\/seen$/],
  ["POST", /^\/api\/feed\/read$/],
  ["POST", /^\/api\/fs\/upload$/],
  ["POST", /^\/api\/term\/open$/],
  ["POST", /^\/api\/term\/input$/],
  ["POST", /^\/api\/term\/resize$/],
  ["DELETE", /^\/api\/term\/close$/],
];
const allowed = (method, pathname) => ALLOWED.some(([m, pattern]) => m === method && pattern.test(pathname));
const githubRead = (pathname) =>
  pathname.startsWith("/api/pr/") || pathname === "/api/issues" || pathname.startsWith("/api/issues/") || pathname === "/api/worktrees/github" || pathname.startsWith("/api/worktrees/github/");

const writes = { passed: 0, refused: [] };
let duringPreflight = false;
// only the method, path and moment: never a query string or a body, which hold drafts, pairing codes and the token
function recordWrite(refused, method, pathname) {
  const line = `${iso(Date.now())} devices: ${duringPreflight ? "preflight " : ""}${refused ? "REFUSED" : "WRITE"} ${method} ${pathname}`;
  console.log(line);
  appendFileSync(writeLog, `${line}\n`);
  if (refused) writes.refused.push(`${method} ${pathname}`);
  else writes.passed++;
}

function answer(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

function upstreamGone(res, error) {
  const message = error?.message ?? String(error);
  console.error(`devices: remuda did not answer: ${message}`);
  if (!res.headersSent) answer(res, 502, { error: `remuda did not answer: ${message}` });
  else res.destroy();
}

// forward sends a request to the run's remuda with the headers it arrived with, host included (remuda's csrfGuard
// compares Origin's host to it), and adds none: no credential, no cookie, no X-Forwarded-*
function forward(req, res, body) {
  const up = httpRequest({ host: upHost, port: upPort, method: req.method, path: req.url, headers: req.headers }, (reply) => {
    reply.on("error", (error) => upstreamGone(res, error));
    res.writeHead(reply.statusCode, reply.headers);
    reply.pipe(res);
  });
  up.on("error", (error) => upstreamGone(res, error));
  up.end(body ?? undefined);
}

// forwardDressed asks remuda for a fresh, uncompressed answer (no If-None-Match, no Accept-Encoding), dresses the
// JSON of a 200 and answers it without the ETag or length and encoding that no longer hold; anything else is passed
// through as remuda gave it
function forwardDressed(req, res, dress) {
  const headers = { ...req.headers };
  delete headers["accept-encoding"];
  delete headers["if-none-match"];
  const up = httpRequest({ host: upHost, port: upPort, method: req.method, path: req.url, headers }, (reply) => {
    reply.on("error", (error) => upstreamGone(res, error));
    const chunks = [];
    reply.on("data", (chunk) => chunks.push(chunk));
    reply.on("end", () => {
      const raw = Buffer.concat(chunks);
      if (reply.statusCode === 200) {
        let parsed = null;
        try {
          parsed = JSON.parse(raw.toString("utf8"));
        } catch {
          parsed = null;
        }
        if (parsed !== null && typeof parsed === "object") {
          const text = JSON.stringify(dress(parsed));
          const out = { ...reply.headers };
          delete out.etag;
          delete out["content-length"];
          delete out["content-encoding"];
          delete out["transfer-encoding"];
          out["content-type"] = "application/json";
          out["content-length"] = Buffer.byteLength(text);
          res.writeHead(200, out);
          res.end(text);
          return;
        }
      }
      res.writeHead(reply.statusCode, reply.headers);
      res.end(raw);
    });
  });
  up.on("error", (error) => upstreamGone(res, error));
  up.end();
}

async function handle(req, res) {
  const url = new URL(req.url, "http://fixture.invalid");
  const pathname = url.pathname;
  let body = null;
  let sent = {};
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = Buffer.concat(chunks);
    try {
      sent = body.length ? JSON.parse(body.toString("utf8")) : {};
    } catch {
      sent = {};
    }
  }
  const isWrite = req.method !== "GET" && req.method !== "HEAD";
  if (pathname === "/api/opinion" || pathname === "/api/opinion/dismiss") {
    if (isWrite) recordWrite(false, req.method, pathname);
    const [code, answerBody] = opinionAnswer(req.method, pathname, url, sent);
    return answer(res, code, answerBody);
  }
  if (req.method === "GET" && pathname === "/api/question") return answer(res, 200, question(url.searchParams.get("pane") ?? ""));
  if (req.method === "GET" && pathname === "/api/review/secrets" && sameDir(url.searchParams.get("dir"))) return answer(res, 200, secrets());
  if (githubRead(pathname)) {
    if (isWrite) recordWrite(false, req.method, pathname);
    return answer(res, 404, { error: "the device fixture reads no GitHub" });
  }
  if (isWrite && !allowed(req.method, pathname)) {
    recordWrite(true, req.method, pathname);
    return answer(res, 403, { error: `the device fixture is inert: ${req.method} ${pathname} is refused` });
  }
  if (req.method === "GET" && pathname === "/api/roster") return forwardDressed(req, res, dressRoster);
  if (req.method === "GET" && pathname === "/api/chat" && url.searchParams.get("pane") === paneA1 && !url.searchParams.has("last")) return forwardDressed(req, res, dressChat);
  if (isWrite) recordWrite(false, req.method, pathname);
  return forward(req, res, body);
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => upstreamGone(res, error));
});

// a WebSocket upgrade (live events, a pane's terminal) is piped to remuda as it arrived, Host and all
server.on("upgrade", (req, socket, head) => {
  const up = netConnect(upPort, upHost, () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    up.write(`${raw}\r\n`);
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  const drop = () => {
    up.destroy();
    socket.destroy();
  };
  up.on("error", drop);
  socket.on("error", drop);
  up.on("close", () => socket.destroy());
  socket.on("close", () => up.destroy());
});

// ---- preflight and the ready message ----

// through asks the proxy for a path, with the run's token unless asked not to
async function through(path, { method = "GET", body, credentials = true } = {}) {
  const response = await fetch(deviceAddr.origin + path, {
    method,
    headers: { ...(credentials ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return { response, body: parsed, text };
}

function upgradeStatus() {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: deviceAddr.host,
      port: deviceAddr.port,
      method: "GET",
      path: "/ws/events",
      headers: {
        Authorization: `Bearer ${token}`,
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        Origin: deviceAddr.origin,
      },
    });
    req.on("upgrade", (reply, socket) => {
      socket.destroy();
      resolve(reply.statusCode);
    });
    req.on("response", (reply) => {
      reply.resume();
      resolve(reply.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
}

async function preflight() {
  const fail = (check, seen) => {
    console.error(`devices: preflight: ${check}: ${seen}`);
    process.exit(1);
  };
  duringPreflight = true;

  const roster = await through("/api/roster");
  if (roster.response.status !== 200) fail("roster", `answered ${roster.response.status} ${roster.text.slice(0, 200)}`);
  if (roster.response.headers.get("etag") !== null) fail("roster", `carries an ETag ${roster.response.headers.get("etag")}`);
  const local = roster.body?.machines?.find((m) => m.id === "local");
  const appSession = local?.sessions?.find((s) => s.id === app.id);
  const agentPane = appSession?.tabs?.[0]?.panes?.find((p) => p.id === paneA1);
  if (agentPane?.agent !== "claude") fail("roster", `the agent pane is ${JSON.stringify(agentPane?.agent)}`);
  if (agentPane?.usage?.context !== 124000 || agentPane?.usage?.window !== 200000) fail("roster", `the agent's usage is ${JSON.stringify(agentPane?.usage)}`);
  if (!(local?.limits?.windows ?? []).some((w) => w.used >= 80)) fail("roster", `no plan window over 80 %: ${JSON.stringify(local?.limits)}`);
  if (appSession?.tabs?.[0]?.label !== TWIN_TABS.ru[0] || appSession?.tabs?.[1]?.label !== TWIN_TABS.ru[1]) fail("roster", `the twin tabs read ${JSON.stringify((appSession?.tabs ?? []).slice(0, 2).map((t) => t.label))}`);
  if (!(appSession?.collisions?.length > 0)) fail("roster", "the app has no collisions");

  const chat = await through(`/api/chat?machine=local&pane=${encodeURIComponent(paneA1)}`);
  if (chat.response.status !== 200) fail("chat", `answered ${chat.response.status} ${chat.text.slice(0, 200)}`);
  if (chat.body?.denied?.length !== 2) fail("chat", `denied is ${JSON.stringify(chat.body?.denied?.length)}`);
  if (chat.body?.turns?.length !== PROMPTS_CHAT.length) fail("chat", `turns is ${JSON.stringify(chat.body?.turns?.length)}`);

  const screen = await through(`/api/question?machine=local&pane=${encodeURIComponent(paneA1)}`);
  if (screen.body?.progress?.verb !== "Refactoring") fail("question", `progress is ${JSON.stringify(screen.body?.progress)}`);

  const review = await through(`/api/review?machine=local&dir=${encodeURIComponent(appDir)}`);
  if (review.response.status !== 200) fail("review", `answered ${review.response.status} ${review.text.slice(0, 200)}`);
  if (!(review.body?.files ?? []).some((f) => f.path === "src/app.go")) fail("review", `files are ${JSON.stringify(review.body?.files)}`);

  const found = await through(`/api/review/secrets?machine=local&dir=${encodeURIComponent(appDir)}`);
  if (!(found.body?.findings ?? []).some((f) => f.file === "src/app.go" && f.line === 6)) fail("secrets", `findings are ${JSON.stringify(found.body?.findings)}`);

  const opinion = await through(`/api/opinion?machine=local&dir=${encodeURIComponent(appDir)}`);
  if ((opinion.body?.opinion?.comments ?? []).length !== 4) fail("opinion", `answered ${JSON.stringify(opinion.body)}`);

  const submitted = await through("/api/submit", { method: "POST", body: { machine: "local", pane: paneA1, text: "preflight" } });
  if (submitted.response.status !== 403) fail("refusal", `POST /api/submit answered ${submitted.response.status}`);

  const upgraded = await upgradeStatus();
  if (upgraded !== 101) fail("websocket", `/ws/events answered ${upgraded}`);

  const anonymous = await through("/api/roster", { credentials: false });
  if (anonymous.response.status !== 401) fail("sign-in", `an unauthenticated roster read answered ${anonymous.response.status}`);

  duringPreflight = false;
  writes.passed = 0;
  writes.refused = [];
}

function ready() {
  const origin = deviceAddr.origin;
  console.log("devices: preflight ok");
  console.log(`devices: sign in on the desk with ${origin}/?token=${token} — the link carries the throwaway token: keep it out of screenshots and evidence`);
  console.log("devices: then Settings › Devices › Make a code and type the code on each phone's sign-in page (the token never goes on a phone)");
  console.log(`devices: the agent's chat: ${origin}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`);
  console.log(`devices: fixture — app: tab «${TWIN_TABS.ru[0]}» Claude Code working at 62 % of its context with the plan warning, tab «${TWIN_TABS.ru[1]}» Codex asking`);
  console.log("devices: fixture — worktree feature-x, notes asleep; Changes on src/app.go: the secret warning, a collision and a second opinion");
  console.log("devices: Ctrl-C ends the run");
}

function shutdown() {
  const refused = writes.refused;
  server.close();
  server.closeAllConnections?.();
  console.log(`devices: ${writes.passed} writes passed, ${refused.length} refused`);
  for (const line of refused) console.log(`devices: REFUSED ${line}`);
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// ---- the run ----

try {
  buildRepository();
} catch (error) {
  console.error(`devices: the repository: ${error.stderr ? String(error.stderr).trim() : error.message}`);
  process.exit(1);
}
try {
  await seed();
} catch (error) {
  console.error(`devices: seeding: ${error.message}`);
  process.exit(1);
}
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(deviceAddr.port, deviceAddr.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
} catch (error) {
  console.error(`devices: cannot listen on ${deviceAddr.origin}: ${error.message}`);
  process.exit(1);
}
try {
  await preflight();
} catch (error) {
  console.error(`devices: preflight: ${error.message}`);
  process.exit(1);
}
ready();
