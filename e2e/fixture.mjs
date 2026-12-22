// The fixture the display checks and the device fixture share: the repository and its worktree, the workspaces, the
// dressed roster, the chat and its denied calls, the second opinion, the secret check and a pane's question. Plain
// data and builders that take the moment, the folders and the transport as arguments; nothing runs on import.
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";

const iso = (ms) => new Date(ms).toISOString();

// git is the fixtures' own: no global config, so a person's commit.gpgSign, hooks or template never reaches a test
// commit, and no prompt can stop it
export const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
export const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.email=e2e@remuda.invalid", "-c", "user.name=e2e", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd, stdio: "pipe", env: gitEnv },
  );
export const goLines = (greeting, answer) =>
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
export const shuffledKey = (n) => Array.from({ length: n }, (_, i) => "Zq8vK2mWp4Lr7Tb9Xs3Nd6Hc1JyQe5Gu0"[(i * 7 + 3) % 33]).join("");

// buildRepository makes the repository under the run's folder — a repository with a linked worktree's base, two
// commits, a tag and a bare origin — and returns its folder and the notes folder beside it
export function buildRepository(root) {
  const appDir = `${root}/app`;
  const notesDir = `${root}/notes`;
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
  // a tag on the first commit, a bare origin it went to, and a second commit not pushed yet: the Git lens draws two
  // commits, labels and a line changed with its words marked; the Changes lens has its "not on origin/main" and its scope
  // against the base
  git(appDir, "tag", "v0.1.0");
  const originDir = `${root}/origin.git`;
  git(root, "init", "-q", "--bare", originDir);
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
  return { appDir, notesDir };
}

// CHANGED are the files of the repository's buildRepository's work, for the Changes lens
export const CHANGED = ["docs/notes.md", "old.txt", "src/app.go", "src/new.ts"];

// seedWorkspaces makes the workspaces the screens draw — the repository with two tabs and a linked worktree, a plain
// folder — and returns them, the three as the roster lists them, and the panes of their first tabs
export async function seedWorkspaces({ api, until, appDir, notesDir, made = [] }) {
  const app = await api("POST", "/api/sessions", { machine: "local", dir: appDir, name: "app", agent: "shell" });
  made.push(app.id);
  await api("POST", "/api/tabs", { machine: "local", workspace: app.id, name: "", agent: "shell" });
  const tree = await api("POST", "/api/worktrees", { machine: "local", workspace: app.id, branch: "feature-x", base: "main", name: "feature-x", agent: "shell" });
  made.push(tree.id);
  const notes = await api("POST", "/api/sessions", { machine: "local", dir: notesDir, name: "notes", agent: "shell" });
  made.push(notes.id);
  const ready = await until(async () => {
    const list = (await api("GET", "/api/roster")).machines.find((m) => m.id === "local")?.sessions ?? [];
    const a = list.find((s) => s.id === app.id);
    const b = list.find((s) => s.id === tree.id);
    const n = list.find((s) => s.id === notes.id);
    return a?.tabs.length >= 2 && b && n?.tabs[0]?.panes[0] ? { a, b, n } : null;
  }, 20);
  if (!ready) throw new Error("the seeded workspaces did not reach the roster");
  return {
    app,
    tree,
    notes,
    listed: { app: ready.a, tree: ready.b, notes: ready.n },
    paneA1: ready.a.tabs[0].panes[0].id,
    paneA2: ready.a.tabs[1].panes[0].id,
    paneB: ready.b.tabs[0].panes[0].id,
    paneN: ready.n.tabs[0].panes[0].id,
  };
}

// TWIN_TABS: two long tab names that share a beginning and differ only at their ending (REM-67)
export const TWIN_TABS = {
  en: ["Draw every screen of the page at two widths", "Draw every screen of the page at three widths"],
  ru: ["Нарисовать каждый экран страницы в двух ширинах", "Нарисовать каждый экран страницы в трёх ширинах"],
};
// PROMPTS_SESSION is the session of the dressed pane's conversation
export const PROMPTS_SESSION = "0e2e0000-7777-4000-8000-0000000000aa";
// promptsTurns is the dressed pane's conversation for the chat's own screens: an answer whose calls make one card —
// a read, an edit with its change, a test that failed and passed again — then a turn under way, a message the person
// sent while it worked inside it, its last call still running; the question route says what Claude Code's spinner says
export function promptsTurns({ appDir, now }) {
  return [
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
}
// deniedCalls is what the dressed Claude Code pane's conversation was denied without asking, for the chat lens's notice
export function deniedCalls({ appDir, now }) {
  return [
    { tool: "Bash", what: "npm install --save-dev vitest", at: iso(now - 20 * 60e3), tool_id: "toolu_e2e_1" },
    { tool: "Write", what: `${appDir}/src/new-screen.tsx`, at: iso(now - 18 * 60e3), tool_id: "toolu_e2e_2" },
  ];
}
// ASKED is what the asking pane asks on its screen, which the sidebar's "Needs you" quotes
const ASKED = "Bash command\ngo build ./...\nbuild the app\nDo you want to proceed?";

// freshOpinion is the second opinion of the repository: four comments on src/app.go and the README, one of them on a
// line its diff folds away and one on a file the lens does not list
const freshOpinion = ({ appDir, now }) => ({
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

// opinionReply is a reply to the page's opinion routes: asking for one is refused, a folder other than the
// repository's has none, the repository's has a second opinion of its own (made on first read), a dismissal keeps the
// state until it is dropped, and a delete answers ok and drops it
export function opinionReply(kept, { method, dismiss, ours, ids = [], appDir, now, refusal }) {
  if (method === "POST" && !dismiss) return { kept, code: 400, body: { error: refusal } };
  if (!ours) return { kept, code: 200, body: { opinion: null } };
  let opinion = kept ?? freshOpinion({ appDir, now });
  if (method === "POST") opinion = { ...opinion, comments: opinion.comments.map((c) => (ids.length === 0 || ids.includes(c.id) ? { ...c, dismissed: true } : c)) };
  const body = method === "DELETE" ? { ok: true } : { opinion };
  return { kept: method === "DELETE" ? null : opinion, code: 200, body };
}

// secretsReport is the secret check for the repository: a token on src/app.go's changed greeting, which the lens can
// open at its row, and a keystore it cannot
export function secretsReport(now) {
  return {
    findings: [
      { file: "src/app.go", line: 6, rule: "github-token", excerpt: 'fmt.Println("ghp_••••••••a1B2")' },
      { file: "certs/release.p12", line: 0, rule: "key-file", excerpt: "release.p12" },
    ],
    skipped: [{ path: "assets/logo.png", why: "binary" }],
    files: 4,
    at: iso(now),
  };
}

// questionReply is a pane's screen read as the phone chat screens show it: the spinner's progress for progressPane
// while its mode is given, else the asking pane's dialog, none for the rest
export function questionReply(pane, { dress, progressPane, mode }) {
  if (progressPane && pane === progressPane) return { question: null, mode, progress: { verb: "Refactoring", seconds: 134, tokens: 6800 } };
  return { question: dress[pane]?.status === "input" ? { text: ASKED, key: "e2e-dialog", options: [{ n: 1, label: "Yes", picked: true }, { n: 2, label: "No", picked: false }] } : null };
}

// agentDress is the three agent panes of the repository and its worktree: a Claude Code at work with three
// subagents its card counts, a Codex asking, and a finished Claude Code with its last plan usage
export function agentDress({ paneA1, paneA2, paneB, now }) {
  return {
    [paneA1]: {
      agent: "claude",
      status: "run",
      title: "Draw every screen of the page at two widths",
      radar: { state: "working", since: now - 3 * 60e3, last_active: now },
      // three subagents at work, the two oldest by name: the sidebar's tree under the agent's line
      subagents: { working: 3, session: "0c7a6c1e-2a43-4c1a-9a5e-3c1f0b6f8a11", list: [{ id: "agent-a1", description: "explore · cart service", doing: "Read · service.go" }, { id: "agent-a2", description: "test-runner", doing: "Bash · go test ./..." }] },
      usage: { model: "claude-opus-4-5", name: "Opus 4.5", context: 124000, window: 200000, cost: 4.2, turns: 12, tokens: { input: 1200, output: 3400, cache_read: 98000, cache_write: 2100 } },
    },
    // the asking pane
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

// dressMachine gives the machine its health and plan limits: Claude Code's sign-in ends in a day and a half at the
// latest, it runs on a battery more than half full, its settings keep fast mode on Opus 4.8 as the default — a
// red concern with a shell to sign in again from, which every dialog starting Claude Code on its default model names
// as going on 30 Nov — and Claude's 5 hours run out at this pace fifty minutes before they reset while its week lasts
export function dressMachine(machine, { now, calm }) {
  const health = machine.health ?? { at: iso(now), disk_free_gb: 120, disk_used_pct: 30, load1: 0.4 };
  machine.health = { ...health, claude: health.claude || "2.1.322", claude_model: "claude-opus-4-8", claude_fast: true, claude_login: { expires: iso(now + 36 * 3600e3), at: iso(now) }, battery: { percent: 64, discharging: true } };
  machine.limits = {
    wrapped: true,
    windows: [
      { agent: "claude", name: "5h", used: calm ? 38 : 62, resets_at: iso(now + 2 * 3600e3), at: iso(now), forecast: { runs_out_at: iso(now + 70 * 60e3), pace: 32.6 } },
      { agent: "claude", name: "week", used: calm ? 54 : 86, resets_at: iso(now + 3 * 86400e3), at: iso(now), forecast: { lasts: true, pace: 0.2 } },
      { agent: "codex", name: "week", used: 31, resets_at: iso(now + 5 * 86400e3), at: iso(now) },
    ],
  };
}

// dressSession gives one roster session the fixture's state: the folder's icon and the branch, notes asleep, the
// twin tab names when a language is given, how far the repository stands from its upstream, the collisions and the
// agents on its panes
export function dressSession(session, { app, tree, notes, appDir, now, dress, twinLang }) {
  if (session.id === app.id || session.id === tree.id) session.icon = { emoji: "🦊" }; // the icon is the folder's, the worktree's too
  if (session.id === app.id) session.branch ??= "main"; // the repository's own checkout, named in the header and the status bar
  if (session.id === tree.id) session.branch ??= "feature-x"; // the branch the issues panel finds linked to issue #41
  if (session.id === notes?.id) session.asleep = { at: iso(now - 40 * 60e3), agents: 2 }; // put to sleep: its card dims, its menu offers Wake
  if (session.id === app.id) {
    if (twinLang) for (const [i, tab] of (session.tabs ?? []).slice(0, 2).entries()) Object.assign(tab, { named: true, label: TWIN_TABS[twinLang][i] });
    session.sync = { ahead: 2, behind: 1 }; // the selected card says how far it stands from its upstream
  }
  dressCollisions(session, { app, tree, appDir });
  for (const tab of session.tabs ?? []) for (const pane of tab.panes ?? []) Object.assign(pane, dress[pane.id] ?? {});
}

// dressCollisions has the repository and its worktree change the same lines of src/app.go, and the repository the same
// file as a clone on a machine not on the sidebar; each with a risk the Review mode's queue sorts and draws
function dressCollisions(session, { app, tree, appDir }) {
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
