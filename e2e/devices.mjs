// The device fixture: the e2e run's throwaway remuda and remuda-core, with the REM-77 state served to a phone by a
// small proxy. scripts/e2e.sh runs it with E2E_DEVICES=<IP>:<port> (a literal address on the LAN or tailnet, never
// 0.0.0.0, :: or a hostname); the proxy listens only there, in front of remuda, until Ctrl-C. Smoke, display and
// Chrome do not run.
//
// Its fixture is e2e/fixture.mjs's, shared with e2e/display.mjs: the repository builder, the workspaces, the chats,
// the denied calls, the question, the second opinion, the secrets and the dressed roster.
//
// HTTP writes pass only where ALLOWED has them (sign-in, pairing code, prefs, seen marks, a feed read, an attachment
// upload and the terminal's HTTP stream: open, input, resize, close); every other non-GET is refused (403 "the
// device fixture is inert") and logged REFUSED, and every passed one is logged WRITE beside it. GitHub-backed reads
// are answered here and never forwarded; asking for an opinion is refused.
//
// Terminal input (POST /api/term/input) and every WebSocket upgrade (live events, a pane's terminal) pass through
// unfiltered and are not logged — to this run's throwaway remuda and remuda-core only, whose panes are the run's own.
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { connect as netConnect, isIP } from "node:net";
import { agentDress, buildRepository, deniedCalls, dressMachine, dressSession, opinionReply, promptsTurns, PROMPTS_SESSION, questionReply, secretsReport, seedWorkspaces, TWIN_TABS } from "./fixture.mjs";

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

// ---- the repository ----

let repository;
try {
  repository = buildRepository(`${tmp}/devices`);
} catch (error) {
  console.error(`devices: the repository: ${error.stderr ? String(error.stderr).trim() : error.message}`);
  process.exit(1);
}
const { appDir, notesDir } = repository;

// ---- the fixture data ----

const PROMPTS_CHAT = promptsTurns({ appDir, now });
const DENIED = deniedCalls({ appDir, now });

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
  ({ app, tree, notes, paneA1, paneA2, paneB, paneN } = await seedWorkspaces({ api, until, appDir, notesDir }));
  DRESS = agentDress({ paneA1, paneA2, paneB, now });
}

// dressRoster gives the run's own machine its plan limits (5h 62 %, week 86 %: the pill's plan marker) and every
// session and pane the fixture's state: the icon and branches, notes asleep, the twin tab names, the collisions, the
// agent panes, and nothing of the person's or the network's
function dressRoster(roster) {
  for (const machine of roster.machines ?? []) {
    if (machine.id !== "local") continue;
    dressMachine(machine, { now, calm: false });
    for (const session of machine.sessions ?? []) dressSession(session, { app, tree, notes, appDir, now, dress: DRESS, twinLang: "ru" });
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

let opinionState = null;
const sameDir = (dir) => (dir ?? "").replace(/\/+$/, "") === appDir;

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
    const ours = sameDir(url.searchParams.get("dir") ?? sent.dir ?? "");
    const reply = opinionReply(opinionState, { method: req.method, dismiss: pathname === "/api/opinion/dismiss", ours, ids: sent.ids ?? [], appDir, now, refusal: "the device fixture asks no agent" });
    opinionState = reply.kept;
    return answer(res, reply.code, reply.body);
  }
  if (req.method === "GET" && pathname === "/api/question") return answer(res, 200, questionReply(url.searchParams.get("pane") ?? "", { dress: DRESS, progressPane: paneA1, mode: "acceptEdits" }));
  if (req.method === "GET" && pathname === "/api/review/secrets" && sameDir(url.searchParams.get("dir"))) return answer(res, 200, secretsReport(now));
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
