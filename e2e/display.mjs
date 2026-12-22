// The display checks scripts/e2e.sh runs after the smoke: every screen of the page drawn at a desk's width and a
// phone's, in English and in Russian, against a remuda of its own on a throwaway remuda-core. A few workspaces are made
// through the API — a repository with a linked worktree, a second tab, a plain folder — and the browser's copy of
// the roster is dressed with agents (Fetch interception, nothing changes on the server) so the cards and the plan limits
// have something to draw. Each screen is opened the way a person opens it (the palette by its
// row's id, a click, a key), screenshotted, and checked: the words of the header, notices, code paths, badges,
// metadata and links read at 4.5:1 (3:1 when large) on what is really behind them, and so does every text node of
// the source column — a diff's, a file viewer's or a code fence's, changed words included, strictly, no sideways
// scroll, every menu, popover, dialog, toast and drawer inside the screen, no toast over a dialog's close, no text
// squeezed to nothing, the content clear of the rail and the header, its landmarks there, no console error. Every
// phone screen is also held to its own width, at scale 1 and unpanned, and a tap is never sent into a zoomed or
// panned viewport. Every failure is collected and named by pass, screen and element; any one fails the run.
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fakePullRequests, prScreens } from "./fake-pr.mjs";
import { agentDress, buildRepository, CHANGED, deniedCalls, dressMachine, dressSession, git, gitEnv, goLines, opinionReply, promptsTurns, PROMPTS_SESSION, questionReply, secretsReport, seedWorkspaces, shuffledKey, TWIN_TABS } from "./fixture.mjs";

const base = process.env.E2E_URL;
const cdp = process.env.E2E_CDP;
const token = process.env.E2E_TOKEN;
const out = process.env.E2E_OUT;
const tmp = process.env.E2E_TMP;
const jiraSite = process.env.E2E_JIRA;
for (const [name, value] of Object.entries({ E2E_URL: base, E2E_CDP: cdp, E2E_TOKEN: token, E2E_OUT: out, E2E_TMP: tmp, E2E_JIRA: jiraSite })) {
  if (!value) throw new Error(`${name} is not set`);
}

// the desks first: once Chrome has emulated a touch screen, (pointer: coarse) keeps matching after it stops
// the desks wear a dark theme other than Catppuccin's — the third desk remuda's own Graphite; the English phone wears
// Remuda Daylight, the default light theme, and the Russian one Rosé Pine Dawn
// the Russian passes wear the largest text size — the desk the compact density too — so the longest words meet the biggest type
const ALL_PASSES = [
  { name: "desk-en", width: 1440, height: 900, phone: false, lang: "en", look: { theme: "dark", "theme.dark": "nord" } },
  { name: "desk-ru", width: 1440, height: 900, phone: false, lang: "ru", look: { theme: "dark", "theme.dark": "tokyo-night", "text.size": "larger", density: "compact" } },
  { name: "desk-graphite", width: 1440, height: 900, phone: false, lang: "en", look: { theme: "dark", "theme.dark": "graphite" } },
  { name: "phone-en", width: 390, height: 844, phone: true, lang: "en", look: { theme: "light", "theme.light": "daylight" } },
  { name: "phone-ru", width: 390, height: 844, phone: true, lang: "ru", look: { theme: "light", "theme.light": "rose-pine-dawn", "text.size": "larger" } },
];
// the Quiet Cockpit's reference states (REM-40's pack, REM-71): the desk in Graphite and the phone in Daylight, both in
// Russian at the default text size and the comfortable density — named in E2E_DISPLAY_PASSES, never in a plain run
const REFERENCE_PASSES = [
  { name: "ref-desk", width: 1440, height: 900, phone: false, lang: "ru", look: { theme: "dark", "theme.dark": "graphite" } },
  { name: "ref-phone", width: 390, height: 844, phone: true, lang: "ru", look: { theme: "light", "theme.light": "daylight" } },
];
// E2E_DISPLAY_PASSES=desk-en,phone-ru runs only those; unset, blank or only commas and spaces runs the plain five.
// An unknown name fails the run before a page is driven, so a typo never runs no pass and reports green.
// A desk pass runs before a phone one, as in ALL_PASSES.
const ALL_KNOWN_PASSES = [...ALL_PASSES, ...REFERENCE_PASSES];
const askedPasses = (process.env.E2E_DISPLAY_PASSES ?? "").split(",").map((name) => name.trim()).filter(Boolean);
const unknownPasses = askedPasses.filter((name) => !ALL_KNOWN_PASSES.some((p) => p.name === name));
if (unknownPasses.length) throw new Error(`E2E_DISPLAY_PASSES names no pass: ${unknownPasses.join(", ")} (known: ${ALL_KNOWN_PASSES.map((p) => p.name).join(", ")})`);
const PASSES = askedPasses.length
  ? ALL_KNOWN_PASSES.filter((p) => askedPasses.includes(p.name)).sort((a, b) => Number(a.phone) - Number(b.phone))
  : ALL_PASSES;
if (!PASSES.length) throw new Error("E2E_DISPLAY_PASSES selected no pass");
const OVERLAYS = ".menu, .popover, .row-menu, .modal, .toast, .sel-pop, .float-term, .palette, .fv, .tip-card";
const CONTENT = ".pane-area, .tasks-main, .code-mode, .queue, .float-term, .status-bar";

const say = (line) => console.log(`e2e display: ${line}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
let where = "setup";
const failed = (problem) => failures.push(`${where}: ${problem}`);

async function api(method, path, body) {
  const response = await fetch(base + path, {
    signal: AbortSignal.timeout(90_000), // a request the server never answers fails its screen, never holds the run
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

// ---- the browser ----

const target = await (await fetch(`${cdp}/json/new?about:blank`, { method: "PUT" })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.onopen = resolve;
  socket.onerror = reject;
});
let nextId = 0;
const waiting = new Map();
let consoleErrors = [];
// writeWatch counts intercepted writes to the API while armed, for the screen proving a roster change sends none
const writeWatch = { armed: false, count: 0 };
socket.onmessage = (message) => {
  const msg = JSON.parse(message.data);
  if (msg.id && waiting.has(msg.id)) {
    waiting.get(msg.id)(msg);
    waiting.delete(msg.id);
  }
  if (msg.method === "Fetch.requestPaused") {
    const url = msg.params.request?.url ?? "";
    if (writeWatch.armed && msg.params.request?.method !== "GET" && url.includes("/api/")) writeWatch.count++;
    if (url.includes("/api/opinion")) void fakeOpinion(msg.params);
    else if (url.includes("/api/pr/")) void fakePullRequests(msg.params, send);
    else if (/\/api\/(scenes\/|scene-runs\/)/.test(url)) void fakeScenes(msg.params);
    else if (url.includes("/api/review/conflict")) void fakeConflictRead(msg.params);
    else if (/\/api\/review\?/.test(url)) void dressReview(msg.params);
    else if (url.includes("/api/review/secrets")) void fakeSecrets(msg.params);
    else if (url.includes("/api/timelapse/recordings") || url.includes("/api/timelapse/search")) void fakeTimelapse(msg.params);
    else if (url.includes("/api/recap")) void fakeRecap(msg.params);
    else if (url.includes("/api/fleet-setup")) void fakeFleet(msg.params);
    else if (url.includes("/api/undo")) void fakeUndo(msg.params);
    else if (url.includes("/api/limits/offers")) void fakeOffers(msg.params);
    else if (url.includes("/api/question")) void fakeQuestion(msg.params);
    else if (url.includes("/api/worktrees/github")) void fakeLists(msg.params);
    else if (url.includes("/api/worktrees/source")) void dressSource(msg.params);
    else if (/\/api\/worktrees(?:$|\?)/.test(url)) void fakeWorktreeCreate(msg.params);
    else if (/\/api\/schedules(?:$|\?)/.test(url)) void fakeSchedules(msg.params);
    else if (/\/api\/(resources|ports)/.test(url)) void fakeMachineSide(msg.params);
    else if (url.includes("/api/issues")) void fakeIssues(msg.params);
    else if (url.includes("/api/repos/settings")) void send("Fetch.continueRequest", { requestId: msg.params.requestId }); // a project's settings are the server's own
    else if (url.includes("/api/repos/")) void fakeRepoAction(msg.params);
    else if (/\/api\/repos(\?|$)/.test(url)) void dressRepos(msg.params);
    else if (url.includes("/api/usage/days")) void fakeUsageYear(msg.params);
    else if (url.includes("/api/panes/wake")) void fakeWake(msg.params);
    else if (url.includes("/api/jobs/e2e-wake-1")) void fakeWakeJob(msg.params);
    else if (/\/api\/feed/.test(url)) void dressFeed(msg.params);
    else if (/\/api\/chat\?/.test(url)) void dressChat(msg.params);
    else void dressRoster(msg.params);
  }
  if (msg.method === "Runtime.exceptionThrown") consoleErrors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text ?? "exception");
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") consoleErrors.push(msg.params.args.map((arg) => arg.value ?? arg.description).join(" "));
};
// emulatedWidth is the screen width the last Emulation.setDeviceMetricsOverride asked the browser for: the phone
// screens are held to it, whatever a scenario resized the page to before (REM-76)
let emulatedWidth = 0;
// send is one DevTools call; one the browser never answers fails the screen it belongs to instead of holding the run
const send = (method, params = {}) => {
  if (method === "Emulation.setDeviceMetricsOverride") emulatedWidth = params.width;
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(`the browser did not answer ${method} in 30 s`));
    }, 30_000);
    waiting.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
};
const evaluate = async (expression) => {
  const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (reply.result?.exceptionDetails) throw new Error(`in the page: ${reply.result.exceptionDetails.text} ${reply.result.exceptionDetails.exception?.description ?? ""}`);
  return reply.result?.result?.value;
};
const present = (selector) =>
  evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; }); return !!el; })()`);
// centre answers the point a press at the selector lands on: the middle of the element after bringing it into view
// nearest its scroll boxes, or, with scroll false, the middle of the part of it that already shows — never scrolling,
// and null when nothing shows or another element takes the point
const centre = (selector, scroll = true) =>
  scroll
    ? evaluate(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); if (!el) return null; el.scrollIntoView({ block: "nearest", inline: "nearest" }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`)
    : evaluate(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        let left = Math.max(r.left, 0), top = Math.max(r.top, 0), right = Math.min(r.right, innerWidth), bottom = Math.min(r.bottom, innerHeight);
        for (let a = el.parentElement; a; a = a.parentElement) {
          const s = getComputedStyle(a);
          if (s.overflowX === "visible" && s.overflowY === "visible") continue;
          const b = a.getBoundingClientRect();
          left = Math.max(left, b.left + a.clientLeft); top = Math.max(top, b.top + a.clientTop);
          right = Math.min(right, b.left + a.clientLeft + a.clientWidth); bottom = Math.min(bottom, b.top + a.clientTop + a.clientHeight);
        }
        if (right - left < 1 || bottom - top < 1) return null;
        const x = (left + right) / 2, y = (top + bottom) / 2;
        const hit = document.elementFromPoint(x, y);
        return hit === el || (!!hit && el.contains(hit)) ? [x, y] : null;
      })()`);

let pass = PASSES[0];

// press puts the pointer on a point the way the pass's device does: a mouse at a desk, a finger on a phone.
// A phone whose viewport is zoomed or panned would take the tap somewhere else: it is recorded and never sent
async function press([x, y]) {
  if (pass.phone) {
    const [problem] = await viewportProblems();
    if (problem) {
      failed(`a tap at (${Math.round(x)}, ${Math.round(y)}) was not made: ${problem}`);
      return;
    }
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    return;
  }
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function hover(selector) {
  const at = await centre(selector);
  if (at && !pass.phone) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
  return !!at;
}
// underToast says whether a toast lies over the point a press at the selector would land on, the selector's own toast aside
const underToast = (selector, [x, y]) =>
  evaluate(`(() => { const toast = document.elementFromPoint(${x}, ${y})?.closest(".toast"); return !!toast && ![...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => toast.contains(el)); })()`);
// tap presses what the selector names. A toast over it is let go first: on a phone a write's toast lies over a lens's
// lowest rows for its seconds and would take the press. With scroll false the press lands where the element already
// stands, never scrolling it into view first (a measurement of what a press moves must not move it itself)
async function tap(selector, { scroll = true } = {}) {
  let at = await centre(selector, scroll);
  if (!at) throw new Error(`nothing to press at ${selector}`);
  if (await underToast(selector, at)) {
    await until(async () => !(await underToast(selector, at)), 8);
    at = (await centre(selector, scroll)) ?? at;
  }
  await press(at);
}
const VIRTUAL_KEYS = { Escape: 27, Enter: 13, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, Backquote: 192 };
const key = async (name, code, modifiers = 0) => {
  const virtualKey = VIRTUAL_KEYS[name] ?? VIRTUAL_KEYS[code] ?? (name.length === 1 ? name.toUpperCase().charCodeAt(0) : undefined);
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: name, code, modifiers, windowsVirtualKeyCode: virtualKey });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: name, code, modifiers, windowsVirtualKeyCode: virtualKey });
};
// activate is the Enter the browser turns into the focused button's own click: a keyDown carrying the carriage return, then up
const activate = async () => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: VIRTUAL_KEYS.Enter });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: VIRTUAL_KEYS.Enter });
};
const mac = await evaluate(`/mac/i.test(navigator.platform)`);
const CMD = mac ? 4 : 2;

// palette runs one of the palette's rows by its entry id, so a pass in any language finds it
async function palette(id) {
  // a frame with the focus hears the keys itself, and off a Mac Ctrl+K in the terminal is the shell's
  await evaluate(`(() => { const el = document.activeElement; if (el instanceof HTMLIFrameElement || el?.closest?.(".xterm")) el.blur(); })()`);
  await key("k", "KeyK", CMD);
  if (!(await until(() => present(".palette-row"), 4))) throw new Error("the palette did not open");
  // a row the palette reads from the server (a scene) comes a moment after the palette itself
  await until(() => evaluate(`!!document.querySelector('.palette-row[data-entry=${JSON.stringify(id)}]')`), 3);
  const ran = await evaluate(`(() => { const row = document.querySelector('.palette-row[data-entry=${JSON.stringify(id)}]'); if (!row) return false; row.scrollIntoView({ block: "nearest" }); row.click(); return true; })()`);
  if (!ran) {
    await key("Escape", "Escape");
    throw new Error(`the palette has no row ${id}`);
  }
  await sleep(250);
}

// closeAll puts the page back to no overlay: Esc until nothing is open, the sidebar drawer shut
async function closeAll() {
  for (let i = 0; i < 4; i++) {
    const open = await evaluate(`[...document.querySelectorAll(${JSON.stringify(".menu, .row-menu, .modal, .palette")})].some((e) => e.getBoundingClientRect().width > 0)`);
    if (!open) break;
    await key("Escape", "Escape");
    await sleep(150);
  }
  if (await evaluate(`[...document.querySelectorAll(".row-menu")].some((e) => e.getBoundingClientRect().width > 0)`)) await press([Math.round(pass.width / 2), 20]);
  if (await present(".sidebar.open")) {
    await evaluate(`document.querySelector('.scrim')?.click()`);
    await sleep(350); // the drawer slides out over the burger a moment longer
  }
  if (!pass.phone) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pass.width - 5, y: pass.height - 5 });
}

// dismissNotice puts away the notice toast: an error one stays until dismissed, and on a phone it lies across the
// screen's lowest controls (its button is the icon one — the aria-label is translated)
async function dismissNotice() {
  const dismiss = '.toast[data-toast="notice"] .icon-btn';
  if (await present(dismiss)) await tap(dismiss);
}

// ---- what is checked on every screen ----

const CHECKS = `(() => {
  const W = innerWidth, H = innerHeight, problems = [];
  const shown = (el) => {
    if (!el.isConnected) return false;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    if (el.closest("[hidden], [inert]")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const name = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
    const label = el.getAttribute("aria-label") || (el.innerText || "").trim().split("\\n")[0].slice(0, 40);
    return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (label ? " «" + label + "»" : "");
  };
  // what of a toast is really visible inside the scroll containers that clip it: the toasts stack caps its height
  // while the inspector's sheet is open
  const visibleBox = (el) => {
    const r = el.getBoundingClientRect();
    const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const b = a.getBoundingClientRect();
      box.left = Math.max(box.left, b.left);
      box.top = Math.max(box.top, b.top);
      box.right = Math.min(box.right, b.right);
      box.bottom = Math.min(box.bottom, b.bottom);
    }
    return box;
  };
  const page = document.documentElement;
  if (page.scrollWidth > W + 1) problems.push("the page scrolls sideways: " + page.scrollWidth + " px of " + W);
  for (const el of document.querySelectorAll(${JSON.stringify(OVERLAYS)})) {
    if (!shown(el)) continue;
    const r = el.matches(".toast") ? visibleBox(el) : el.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1)
      problems.push(name(el) + " runs off the screen: " + [r.left, r.top, r.right, r.bottom].map(Math.round).join(",") + " in " + W + "×" + H);
  }
  // a toast never lies over a dialog's own close control: the Dialog's × and the inspector sheet's (REM-79)
  const closes = [...document.querySelectorAll(".modal-head > .icon-btn:last-child, .modal .footprint-close")].filter(shown);
  for (const toast of document.querySelectorAll(".toast")) {
    if (!shown(toast)) continue;
    const toastBox = visibleBox(toast);
    for (const close of closes) {
      const closeBox = close.getBoundingClientRect();
      if (Math.min(toastBox.right, closeBox.right) > Math.max(toastBox.left, closeBox.left) && Math.min(toastBox.bottom, closeBox.bottom) > Math.max(toastBox.top, closeBox.top))
        problems.push(name(toast) + " lies over " + name(close) + ", a dialog's close");
    }
  }
  const rail = document.querySelector(".rail");
  const top = document.querySelector(".topbar");
  const blocks = [rail, top].filter((el) => el && shown(el)).map((el) => [el, el.getBoundingClientRect()]);
  for (const el of document.querySelectorAll(${JSON.stringify(CONTENT)})) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    for (const [block, b] of blocks) {
      const w = Math.min(r.right, b.right) - Math.max(r.left, b.left);
      const h = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
      if (w > 2 && h > 2) problems.push(name(el) + " lies over " + name(block) + " by " + Math.round(w) + "×" + Math.round(h));
    }
  }
  for (const el of document.querySelectorAll(".rail-label")) {
    if (shown(el) && el.scrollWidth > el.clientWidth + 1) problems.push(name(el.parentElement) + " has its name cut: " + el.scrollWidth + " px in " + el.clientWidth);
  }
  for (const el of document.querySelectorAll(".lens-switch > button, .fv-tabs button")) {
    if (shown(el) && el.scrollWidth > el.clientWidth + 1) problems.push(name(el) + " spills out of its button: " + el.scrollWidth + " px in " + el.clientWidth);
  }
  // a one-line label whose box clips its text: overflow hidden with a line-height under the font's own height cuts
  // the descenders (g, y, р, у) off at the foot; a text node's range is its glyphs' box, whatever the line-height
  const clipped = [];
  for (const el of document.querySelectorAll("body *")) {
    // an aria-hidden label is still drawn — the rail's names are, the button saying its name to a reader — so it counts
    if (el.closest("svg, .xterm, canvas, .sr-only, [hidden], [inert]")) continue;
    const s = getComputedStyle(el);
    if ((s.overflowY !== "hidden" && s.overflowY !== "clip") || s.whiteSpace !== "nowrap" || s.visibility === "hidden") continue;
    const text = [...el.childNodes].find((node) => node.nodeType === 3 && /[gjpqyрудцщ]/i.test(node.textContent));
    if (!text) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.top > H) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const glyphs = range.getBoundingClientRect();
    const foot = box.bottom - parseFloat(s.borderBottomWidth) + 0.5; // half a pixel of rounding either way is no clipping
    const head = box.top + parseFloat(s.borderTopWidth) - 0.5;
    if (glyphs.height > 0 && (glyphs.bottom > foot || glyphs.top < head)) clipped.push(name(el) + " (" + Math.round(Math.max(glyphs.bottom - foot, head - glyphs.top) * 10) / 10 + " px)");
  }
  if (clipped.length) problems.push("text clipped by its box: " + clipped.slice(0, 4).join(", ") + (clipped.length > 4 ? " and " + (clipped.length - 4) + " more" : ""));
  const squeezed = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("svg, .xterm, canvas, [aria-hidden=true], .sr-only")) continue;
    let text = "";
    for (const node of el.childNodes) if (node.nodeType === 3) text += node.textContent;
    if (!text.trim()) continue;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || el.closest("[hidden]")) continue;
    if (el.offsetParent === null && s.position !== "fixed") continue;
    const r = el.getBoundingClientRect();
    if (r.height > 0 && r.width < 1 && r.right > 0 && r.left < W && r.bottom > 0 && r.top < H) squeezed.push(name(el));
  }
  if (squeezed.length) problems.push("text squeezed to nothing: " + squeezed.slice(0, 4).join(", ") + (squeezed.length > 4 ? " and " + (squeezed.length - 4) + " more" : ""));
  // the selected control never leaves its scroll container's visible area: the tab on screen in its strip, the chosen
  // split pane, the selected lens (REM-44), the picked commit of the Git graph (REM-53)
  for (const el of document.querySelectorAll('.tabs .tab.on, .split-panes .split-pane.on, .lens-switch > [aria-selected="true"], .git-rows .git-row.on')) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    let l = 0, t = 0, rr = W, bb = H;
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX === "auto" || s.overflowX === "scroll" || s.overflowX === "hidden") {
        const b = a.getBoundingClientRect();
        l = Math.max(l, b.left + a.clientLeft); t = Math.max(t, b.top + a.clientTop);
        rr = Math.min(rr, b.left + a.clientLeft + a.clientWidth); bb = Math.min(bb, b.top + a.clientTop + a.clientHeight);
        break;
      }
    }
    if (r.left < l - 1 || r.top < t - 1 || r.right > rr + 1 || r.bottom > bb + 1)
      problems.push(name(el) + " is selected but outside its visible region: " + [r.left, r.top, r.right, r.bottom].map(Math.round).join(",") + " in " + [l, t, rr, bb].map(Math.round).join(","));
  }
  // a notice with an action (REM-84): its words keep 10em or the whole row, its action lies inside it, and its
  // dismissal stays at the end of the first row
  for (const body of document.querySelectorAll(".notice > .notice-body")) {
    if (!shown(body)) continue;
    const notice = body.parentElement;
    const br = body.getBoundingClientRect();
    const text = body.querySelector(":scope > .notice-text");
    if (text && shown(text)) {
      const tr = text.getBoundingClientRect();
      const floor = Math.min(10 * parseFloat(getComputedStyle(text).fontSize), br.width) - 1;
      if (tr.width < floor) problems.push(name(notice) + " squeezes its words to " + Math.round(tr.width) + " px beside its action");
    }
    for (const child of body.children) {
      if (child === text || !shown(child)) continue;
      const r = child.getBoundingClientRect();
      if (r.left < br.left - 1 || r.right > br.right + 1)
        problems.push(name(child) + " runs past its notice: " + [r.left, r.right].map(Math.round).join(",") + " in " + [br.left, br.right].map(Math.round).join(","));
    }
    const dismiss = notice.querySelector(":scope > .notice-body ~ .icon-btn");
    if (dismiss && shown(dismiss)) {
      const d = dismiss.getBoundingClientRect();
      const top = br.top + Math.max(0, (br.height - d.height) / 2) + 1;
      if (d.left < br.right || d.top > top) problems.push(name(notice) + "'s dismissal is not at the end of its first row");
    }
  }
  return problems;
})()`;

// the components whose words the contrast probe measures: the header, notices, code paths, metadata, badges and links;
// the sidebar's Needs-you rows, pinned place and card metadata, the deliberately dimmed asleep and stale cards aside
const READABLE_SELECT =
  ".topbar .usage-pill, .usage-pill-ctx, .usage-pill-cost, .usage-pill-mark, .lens-switch > button, .lens-badge, .title-agent, .title-machine, .notice:not(.hint), .toast, .turn-speaker, .turn-meta, .tool-fixed, .tool-target, .fv-path, .review-dir, .git-file-dir, .fp-dir, .path-link, .badge, .tab-count, .ws-badge, .pr-state, .issue-label.is-plain, .risk-chip, .review-opinion-sev, .fv-badge, .search-hit-who, .arena-model, .arena-machine, .ws-age, .radar-ctx, .radar-cache, .linkish, .md a, .full-needs-count, .full-leave-words, .inbox-workspace, .inbox-machine, .inbox-why, .inbox-ask, .agent-line-where, .ws-item:not(.is-asleep):not(.is-idle_stale) > .ws-main .ws-sub";

// the colours of the page as the browser composes them, shared by the two probes below: a colour is [r, g, b, a] in
// 0–255 and 0–1; over draws a translucent colour over what is behind it, in floating point; background walks an
// element's ancestors and composites each translucent layer over the first opaque one, or over the body's own colour;
// a gradient or an image behind gives null
const PROBE_KIT = `
  const hex = (c) => "#" + c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const parse = (value) => {
    const rgb = /^rgba?\\(([^)]+)\\)$/.exec(value);
    if (rgb) {
      const parts = rgb[1].split(/[\\s,/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
      return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
    }
    const srgb = /^color\\(srgb ([-\\d.eE+]+) ([-\\d.eE+]+) ([-\\d.eE+]+)(?: \\/ ([-\\d.eE+]+))?\\)$/.exec(value);
    if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])];
    const hash = /^#([0-9a-f]{6})$/i.exec(value.trim());
    if (hash) {
      const n = parseInt(hash[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    }
    return null;
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const luminance = (c) => {
    const [r, g, b] = c.slice(0, 3).map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const shown = (el) => {
    if (!el.isConnected) return false;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    if (el.closest("[hidden], [inert]")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const name = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  const base = () => {
    for (const node of [document.documentElement, document.body]) {
      if (!node) continue;
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c[3] === 1) return c;
    }
    return parse(getComputedStyle(document.documentElement).getPropertyValue("--bg"));
  };
  const background = (el) => {
    const layers = [];
    let ground = null;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.backgroundImage !== "none") return null;
      const c = parse(s.backgroundColor) || [0, 0, 0, 0];
      if (c[3] === 0) continue;
      if (c[3] === 1) { ground = c; break; }
      layers.push(c);
    }
    if (!ground) ground = base();
    if (!ground) return null;
    for (let i = layers.length - 1; i >= 0; i--) ground = over(layers[i], ground);
    return ground;
  };
`;

// the readable-words probe: a text-bearing element inside a listed component reads at 4.5:1 (3:1 when large) on the
// background its ancestors compose, alpha and opacity included; a gradient or an image behind it is skipped; the
// message carries the tag, its first three classes, the two colours and the theme, never the words themselves
const READABLE = `(() => {
  const problems = [], seen = new Set();
  const flavor = document.documentElement.dataset.flavor || "";${PROBE_KIT}
  for (const host of document.querySelectorAll(${JSON.stringify(READABLE_SELECT)})) {
    const worn = getComputedStyle(host).color;
    for (const el of [host, ...host.querySelectorAll("*")]) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== "")) continue;
      // a descendant coloured on its own is another component's word, not this one's
      if (getComputedStyle(el).color !== worn) continue;
      // a state mark (AgentShape) is a shape with an aria-label, not a word: its glyph sits on its own soft fill
      if (el.closest(":disabled, [aria-disabled='true'], .sr-only, [aria-hidden='true'], svg, .agent-shape")) continue;
      if (typeof el.className === "string" && el.className.split(/\\s+/).some((c) => /^hl-/.test(c))) continue;
      if (!shown(el)) continue;
      const s = getComputedStyle(el);
      const fg = parse(s.color);
      if (!fg) continue;
      let opacity = 1;
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity) || 1;
      fg[3] *= Math.max(0, Math.min(1, opacity));
      if (fg[3] === 0) continue;
      const ground = background(el);
      if (!ground) continue;
      const drawn = over(fg, ground);
      const size = parseFloat(s.fontSize);
      const weight = Number(s.fontWeight) || (s.fontWeight === "bold" ? 700 : 400);
      const floor = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      const ratio = contrast(drawn, ground);
      if (ratio >= floor - 0.005) continue;
      const problem = name(el) + " reads at " + ratio.toFixed(2) + ":1 (" + hex(drawn) + " on " + hex(ground) + ") in " + flavor;
      if (!seen.has(problem)) {
        seen.add(problem);
        problems.push(problem);
      }
    }
  }
  return problems;
})()`;

// the classes a diff line may wear, in the order the code probe names them
const CODE_ROW_CLASSES = ["add", "del", "secret", "hit", "is-added", "is-changed", "is-old", "yours", "incoming", "meta", "hunk", "base", "marker"];

// the code probe: every text node of the source column — a diff's or a file viewer's .fv-src, a fence's .md-pre code —
// reads at 4.5:1 (3:1 when large) on what its ancestors really compose, the changed words' mark included; the layers
// compose in floating point, as the browser draws them, and the floor is strict; a gradient or an image behind is a
// problem, never skipped; the message names the syntax role, the row, the two colours and the theme, never a word of
// the text. readings are the lowest ratio of each role, row and changed flag, for the report
const CODE = `(() => {
  const problems = [], seen = new Set(), readings = {};
  const flavor = document.documentElement.dataset.flavor || "";${PROBE_KIT}
  const rowClasses = ${JSON.stringify(CODE_ROW_CLASSES)};
  for (const host of document.querySelectorAll(".fv-src, .md-pre code")) {
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if ((node.textContent ?? "").trim() === "") continue;
      const el = node.parentElement;
      if (!el || !shown(el)) continue;
      let role = "plain";
      for (let a = el; a; a = a.parentElement) {
        const kind = [...a.classList].find((c) => /^hl-/.test(c));
        if (kind) { role = kind; break; }
        if (a === host) break;
      }
      const line = el.closest(".fv-line");
      const worn = line ? rowClasses.filter((c) => line.classList.contains(c)) : [];
      const row = line ? (worn.length ? worn.join(".") : "context") : "fence";
      const changed = !!el.closest(".fv-mark");
      const s = getComputedStyle(el);
      const fg = parse(s.color);
      if (!fg) continue;
      let opacity = 1;
      for (let a = el; a && a.nodeType === 1; a = a.parentElement) opacity *= Number(getComputedStyle(a).opacity) || 1;
      fg[3] *= Math.max(0, Math.min(1, opacity));
      if (fg[3] === 0) continue;
      const ground = background(el);
      const label = "code " + role + (changed ? " in a changed word" : "") + " on " + row;
      if (!ground) {
        const problem = label + " has no plain colour behind it (an image or a gradient) in " + flavor;
        if (!seen.has(problem)) {
          seen.add(problem);
          problems.push(problem);
        }
        continue;
      }
      const drawn = over(fg, ground);
      const ratio = contrast(drawn, ground);
      const key = role + "|" + row + "|" + changed;
      if (!readings[key] || ratio < readings[key].ratio) readings[key] = { flavor, role, row, changed, fg: hex(drawn), bg: hex(ground), ratio };
      const size = parseFloat(s.fontSize);
      const weight = Number(s.fontWeight) || (s.fontWeight === "bold" ? 700 : 400);
      const floor = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      if (ratio >= floor) continue;
      const problem = label + " reads at " + ratio.toFixed(3) + ":1 (" + hex(drawn) + " on " + hex(ground) + ") in " + flavor;
      if (!seen.has(problem)) {
        seen.add(problem);
        problems.push(problem);
      }
    }
  }
  return { problems, readings: Object.values(readings) };
})()`;

let timelineOn = false;
let shots = 0;
// screen opens one screen, waits for its landmarks, checks it, shoots it and closes it again; a failure is noted, never thrown
async function screen(name, { open, expect = [], close = closeAll, settle = 350 }) {
  where = `${pass.name} › ${name}`;
  consoleErrors = [];
  const began = Date.now();
  try {
    await open();
    for (const selector of expect) if (!(await until(() => present(selector), 6))) failed(`${selector} is not on the screen`);
    await sleep(settle);
    for (const problem of await evaluate(CHECKS)) failed(problem);
    if (pass.phone) for (const problem of await viewportProblems()) failed(problem);
    for (const problem of await evaluate(READABLE)) failed(problem);
    for (const problem of (await evaluate(CODE)).problems) failed(problem);
    const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
    writeFileSync(`${out}/display/${pass.name}-${String(++shots).padStart(3, "0")}-${name}.jpg`, Buffer.from(shot.result.data, "base64"));
  } catch (error) {
    failed(error.message);
  }
  for (const error of consoleErrors) failed(`console error: ${error.slice(0, 300)}`);
  try {
    await close();
  } catch (error) {
    failed(`closing: ${error.message}`);
  }
  const mine = failures.filter((f) => f.startsWith(where + ":"));
  say(`${where} (${((Date.now() - began) / 1000).toFixed(1)} s)${mine.length ? ` — FAILED\n${mine.map((f) => `    ${f.slice(where.length + 2)}`).join("\n")}` : ""}`);
}

// ---- the workspaces and the dressed roster ----

const { appDir, notesDir } = buildRepository(`${tmp}/display`);
// the "dev server" an agent would start in the repository, for the previews: python3's http.server on a free port
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
const devPort = await freePort();
const devServer = spawn("python3", ["-m", "http.server", String(devPort), "--bind", "127.0.0.1"], { cwd: appDir, stdio: "ignore" });
mkdirSync(`${out}/display`, { recursive: true });

const made = [];
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const sessions = async () => (await api("GET", "/api/roster")).machines.find((m) => m.id === "local")?.sessions ?? [];
let app, tree, notes, paneA1, paneA2, paneB, paneN, paneTree, morningScene, eveningScene;
let DRESS = {};
// dressFleet adds the away and the two-workspace Pi machines to the browser's roster while the blocked screen runs
let dressFleet = false;
// dressCounters raises the repository's and its worktree's unreviewed counts and the repository's upstream distance,
// for the screen proving a poll that changes counters moves nothing else
let dressCounters = false;
// dressLongTitle gives the selected agent a title past two lines, for the selected line's clamp, its focus reveal, its
// masked words while the screen is shared and its saved narrower width
let dressLongTitle = false;
const LONG_TITLE = "Draw every screen of the page at two widths in both languages and run the whole test suite before the release";
// dressNoReview deletes every workspace's review while the Review place's empty state runs
let dressNoReview = false;
// dressJiraBranch names the app workspace's branch after REM-1 and gives it REM-1's chip, so its folder's Issues…
// scopes the Jira mode to REM, for the folder scope screen
let dressJiraBranch = false;
// dressBareMachine adds a connected machine with no workspaces while the sidebar's Empty runs
let dressBareMachine = false;
// listsEmpty answers the worktree dialog's GitHub lists with none, for its empty PR tab
let listsEmpty = false;
// dressSetupAsk dresses the repository read as a project whose setup is asked on every create
let dressSetupAsk = false;
// fakeCreate answers the New worktree dialog's POST /api/worktrees as a background create while its Create more screen
// runs; createdBodies keeps the bodies it took
let fakeCreate = false;
const createdBodies = [];
// dressSchedules answers GET /api/schedules with two schedules while the Automations overview runs
let dressSchedules = false;
// dressAsleep dresses notes' shell as the pane of an agent an idle sleep put to sleep: only while the two screens that look at it run
let dressAsleep = false;
// dressGone drops the workspace holding that pane from the browser's copy of the roster, for the screen about a pane going
let dressGone = "";
const NOTE_TEXT = "Waiting on the API team for the new endpoint.\nDon't merge before Friday's release.";
// the morning's first step lays its tab out as two panes, the agent on the left and a dev server on the right
const SCENE_LAYOUT = { agent: 0, root: { type: "split", direction: "right", ratio: 0.6, first: { type: "pane" }, second: { type: "pane", dir: "src", command: ["npm", "run", "dev"] } } };

// seed makes the workspaces the screens draw — the repository with two tabs and a linked worktree, a plain folder —
// a task, a Jira site nobody answers at, and the agents the browser's roster will wear
async function seed() {
  const seeded = await seedWorkspaces({ api, until, appDir, notesDir, made });
  ({ app, tree, notes, paneA1, paneA2, paneB, paneN } = seeded);
  await api("PUT", "/api/jira", { site: jiraSite, account: "", token: "e2e" }).catch((error) => failed(`a Jira site: ${error.message}`));
  // the person's own triggers, one everywhere and one on the repository's folder, for the triggers dialog; a regex
  // herdr could not read is refused before it reaches a machine's stream
  const rules = await api("PUT", "/api/triggers", [
    { name: "Deployed", match: "substring", pattern: "DEPLOYED", action: "push", enabled: true },
    { name: "Ready for QA", machine: "local", dir: appDir, match: "regex", pattern: "^ready for qa$", action: "feed", enabled: true },
  ]);
  if (rules.rules?.length !== 2) failed(`the triggers answered ${JSON.stringify(rules)}`);
  await api("PUT", "/api/triggers", [{ name: "Ahead", match: "regex", pattern: "(?=x)", action: "push", enabled: true }]).then(
    () => failed("a look-ahead herdr cannot read was kept"),
    () => {},
  );
  // a morning set-up with a captured layout and an evening tidy, saved through the real route; a run of either and the
  // tidy's plan are answered in the browser (fakeScenes), so nothing starts or closes
  const scenes = await api("PUT", "/api/scenes", [
    {
      name: "Morning",
      kind: "start",
      steps: [
        { machine: "local", dir: appDir, agent: "claude", model: "opus", prompt: "Read the overnight pull requests and sum them up", tab: "planner", layout: SCENE_LAYOUT },
        { machine: "local", dir: notesDir, agent: "shell", tab: "notes" },
      ],
    },
    { name: "Evening", kind: "tidy", tidy: { shells: true, idle: true, idle_hours: 8, compact: true, compact_at: 70, worktrees: true } },
  ]);
  [morningScene, eveningScene] = [scenes[0]?.id, scenes[1]?.id];
  if (!morningScene || !eveningScene || scenes[0].steps[0].dir !== appDir) failed(`the scenes answered ${JSON.stringify(scenes)}`);
  await api("PUT", "/api/scenes", [{ name: "Elsewhere", kind: "start", steps: [{ machine: "gog", dir: appDir, agent: "claude" }] }]).then(
    () => failed("a scene on a machine the fleet lacks was kept"),
    () => {},
  );
  // a backup of this instance's own state dir onto this machine, so the Settings section has a run and a copy to show
  await api("PUT", "/api/backups", { machine: "local", at: "03:30", keep: 3 });
  const taken = await api("POST", "/api/backups/run");
  if (!taken.path?.startsWith(`${tmp}/`) || !existsSync(taken.path) || !(taken.size > 0) || !(taken.files > 0)) failed(`a backup now answered ${JSON.stringify(taken)}`);
  // the repository's checkout keeps a note, through the real route: the roster carries it to the card and its hover card
  const kept = await api("PUT", "/api/notes", { machine: "local", dir: seeded.listed.app.dir, text: NOTE_TEXT });
  if (kept.text !== NOTE_TEXT) failed(`the note was kept as ${JSON.stringify(kept)}`);
  paneTree = paneB;
  DRESS = agentDress({ paneA1, paneA2, paneB, now });
  DRESS[paneA1].pr = { url: "https://github.com/example/app/pull/15", label: "PR #15", status: { title: "Draw every screen at two widths", state: "OPEN", draft: false, mergeable: "MERGEABLE", review: "REVIEW_REQUIRED", checks: { total: 3, pass: 2, fail: 1, pending: 0, skipped: 0 }, at: iso(now) } };
  // the card speaks for the agent asking, whose request is ready to merge and closes an issue; the other's is counted beside it
  DRESS[paneA2].pr = { url: "https://github.com/example/app/pull/16", label: "PR #16", status: { title: "Draw the card's badges", state: "OPEN", draft: false, mergeable: "MERGEABLE", merge_state: "CLEAN", review: "APPROVED", checks: { total: 2, pass: 2, fail: 0, pending: 0, skipped: 0 }, closes: [{ number: 9, url: "https://github.com/example/app/issues/9", repo: "example/app" }], at: iso(now - 4 * 60e3) } };
  DRESS[paneB].pr = { url: "https://github.com/example/app/pull/14", label: "PR #14", status: { title: "Rename the flag", state: "MERGED", draft: false, mergeable: "UNKNOWN", review: "APPROVED", checks: { total: 2, pass: 2, fail: 0, pending: 0, skipped: 0 }, at: iso(now - 30 * 60e3) } };
  say(`seeded: app ${app.id} (two tabs), its worktree ${tree.id}, notes ${notes.id}`);
}
// SERVER_HOST is the host of a remuda serving the page only, as rp-orange's vitals read it: a Raspberry Pi 4, warm, its
// firmware's word unreadable without root, a day of samples for the sparklines
const SERVER_HOST = {
  id: "local",
  label: "This machine · rp-orange",
  health: {
    at: iso(now - 60e3),
    os: "Linux 6.17.0-1018-raspi",
    arch: "arm64",
    model: "Raspberry Pi 4 Model B Rev 1.5",
    cores: 4,
    load1: 0.42,
    uptime: "28 days, 9:03",
    disk_free_gb: 107,
    disk_used_pct: 4,
    mem_total_mb: 7798,
    mem_avail_mb: 6657,
    temp_c: 77.4,
    temp_crit_c: 110,
    freq_mhz: 1300,
    freq_max_mhz: 1800,
    throttle: { now: [] },
    history: Array.from({ length: 24 }, (_, i) => ({ at: iso(now - (24 - i) * 15 * 60e3), load: 0.3 + (i % 5) / 10, disk_free: 96, mem: 14 + (i % 3), temp: 60 + (i % 8) * 2 })),
  },
};

// dressRoster paints the agents on the e2e's own shells in the browser's copy of the roster; the server keeps its own
// fakeOpinion answers the page's /api/opinion calls for the repository with a second opinion of its own, so the lens has
// comments to draw with no agent asked: on src/app.go's two changed lines, on a line its diff folds away, on a file the
// lens does not list; a dismissal is kept until the next pass, any other folder has none, and asking is refused
let fakeOpinionState = null;
// opinionReads counts the page's reads of the second opinion answered so far, for the check that a poll leaves the
// open note, its focus and the detail's scroll where they were
let opinionReads = 0;
async function fakeOpinion({ requestId, request }) {
  const url = new URL(request.url);
  const sent = request.postData ? JSON.parse(request.postData) : {};
  const ours = (url.searchParams.get("dir") ?? sent.dir ?? "").replace(/\/+$/, "").endsWith("/display/app");
  const reply = opinionReply(fakeOpinionState, { method: request.method, dismiss: url.pathname.endsWith("/dismiss"), ours, ids: sent.ids ?? [], appDir, now, refusal: "the e2e asks no agent" });
  fakeOpinionState = reply.kept;
  await send("Fetch.fulfillRequest", { requestId, responseCode: reply.code, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(reply.body)).toString("base64") });
  if (request.method === "GET") opinionReads++;
}

// PLAN_OFFER is an agent schedule Claude's 5-hour window holds at 96 %, offered to run now on Codex
const PLAN_OFFER = { id: "e2e-offer-1", kind: "schedule", schedule: "s1", title: "Look around", machine: "local", from: "claude", to: "codex", why: "Claude's 5 h window is at 96 % until 16:50", window: "5h", used: 96, resets_at: iso(now + 2 * 3600e3), at: iso(now - 60e3) };
let planOfferRuns = 0;

// the status bar's machine as the browser is told it: the repository's agents at a third of the cores, the notes'
// shell quiet, remuda-core's own beside them; the ports of the repository and its worktree, and a server outside both
const MiB = 1024;
const GiB = 1024 * 1024;
const fakeLoad = () => ({
  at: iso(Date.now()),
  cores: 8,
  mem_kb: 16 * GiB,
  total: { cpu: 36.2, rss_kb: 3.9 * GiB },
  cpu_known: true,
  workspaces: [
    { id: app.id, cpu: 33.5, rss_kb: 3.2 * GiB, top: { name: "node", rss_kb: 1.4 * GiB }, terminals: [{ pane: paneA1, cpu: 31, rss_kb: 2.6 * GiB, top: { name: "node", rss_kb: 1.4 * GiB } }, { pane: paneA2, cpu: 2.5, rss_kb: 0.6 * GiB, top: { name: "codex", rss_kb: 400 * MiB } }] },
    { id: tree.id, cpu: 2.4, rss_kb: 520 * MiB, top: { name: "claude", rss_kb: 380 * MiB }, terminals: [{ pane: paneB, cpu: 2.4, rss_kb: 520 * MiB, top: { name: "claude", rss_kb: 380 * MiB } }] },
    { id: notes.id, cpu: 0, rss_kb: 6 * MiB, top: { name: "zsh", rss_kb: 6 * MiB }, terminals: [{ pane: paneN, cpu: 0, rss_kb: 6 * MiB, top: { name: "zsh", rss_kb: 6 * MiB } }] },
  ],
  core: { cpu: 0.3, rss_kb: 42 * MiB },
});
const portsOfApp = () => [
  { port: devPort, process: "python3", label: "http.server", pid: 4242, address: `localhost:${devPort}` },
  { port: 5173, process: "node", label: "vite", pid: 4100, address: "localhost:5173" },
];
const portsOfTree = () => [{ port: 3000, process: "node", label: "next", pid: 4200, address: "*:3000" }];
let portStops = 0;
async function fakeMachineSide({ requestId, request }) {
  let body;
  if (request.url.includes("/api/resources")) body = fakeLoad();
  else if (request.url.includes("/api/ports/stop")) {
    portStops++;
    body = { stopped: {} };
  } else
    body = {
      at: iso(Date.now() - 4e3),
      read: true,
      ports: [...portsOfApp().map((p) => ({ ...p, workspace: app.id })), ...portsOfTree().map((p) => ({ ...p, workspace: tree.id })), { port: 8888, process: "jupyter", label: "jupyter", pid: 5100, address: "localhost:8888" }],
    };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// statusBarScreens: the bar along the foot on a desk — the plan limits, the pane's place, the load and the ports — the
// limits' hover card with its pace tick, the load's and the ports' popups, and a stop's confirm opened and cancelled;
// on a phone no bar at all
async function statusBarScreens() {
  if (pass.phone) {
    await onAgents();
    check(!(await present(".status-bar")), "a phone draws the status bar where its rail lies");
    return;
  }
  await screen("status-bar", {
    open: async () => {
      await onAgents();
      if (!(await until(() => evaluate(`document.querySelector(".status-ports .status-num")?.textContent === "3"`), 8))) failed("the status bar does not count the workspaces' three ports");
      check(await present(".status-bar .status-pr.is-green"), "the pane's pull request is not in the status bar in its state's colour");
      check(await present(".status-bar .status-issue"), "the workspace's issue is not in the status bar");
      check((await count(".status-limits .status-agent")) === 2, "the status bar does not show Claude's and Codex's limits apart");
      check(await present(".status-limits .status-num.is-amber"), "the week at 86 % is not amber in the status bar");
      check(await present(".status-load.is-amber"), "the load at a third of the cores is not amber");
    },
    expect: [".status-bar .status-limits .status-agent", ".status-bar .status-place", ".status-bar .status-load", ".status-bar .status-ports", ".status-bar .status-host"],
  });
  await screen("status-limits-card", {
    open: async () => {
      await hover(".status-limits .status-agent");
      if (!(await until(() => present(".tip-card .limits-bar-tick"), 6))) failed("the limits' card has no pace tick");
      check(await present(".tip-card .limits-verdict.is-ahead"), "the week used faster than its time passes is not told so");
      check(await present(".tip-card .limits-row-forecast.is-amber"), "the 5 hours' early run-out is not in the card");
    },
    expect: [".tip-card .limits-row"],
    close: async () => {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(pass.width / 2), y: Math.round(pass.height / 2) });
      await closeAll();
    },
  });
  await screen("status-load", {
    open: async () => {
      await tap(".status-load");
      if (!(await until(() => present(".load-pop .load-ws"), 6))) throw new Error("the load's popup did not open");
      await tap(".load-pop .load-ws .icon-btn");
      if (!(await until(() => present(".load-pop .load-row.is-terminal"), 4))) failed("a workspace's terminals do not unfold");
      check((await count(".load-pop .load-ws .load-sleep")) === (await count(".load-pop .load-ws")), "a workspace of the popup has no room for Sleep or Wake");
    },
    expect: [".load-pop .load-row.is-core", ".load-pop .load-foot"],
  });
  await screen("status-ports", {
    open: async () => {
      await tap(".status-ports");
      if (!(await until(() => present(".ports-pop .port-row"), 6))) throw new Error("the ports' popup did not open");
      await tap(".ports-pop .port-group.is-other .port-group-head");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".ports-pop .port-number")].some((n) => n.textContent === "8888")`), 4))) failed("the other processes do not unfold");
    },
    expect: [".ports-pop .port-group-head", ".ports-pop .port-stop"],
  });
  await screen("status-port-stop", {
    open: async () => {
      if (!(await present(".ports-pop .port-stop"))) {
        await tap(".status-ports");
        await until(() => present(".ports-pop .port-stop"), 6);
      }
      await tap(".ports-pop .port-stop");
    },
    expect: [".modal"],
    close: async () => {
      check(await evaluate(`[...document.querySelectorAll(".modal")].some((m) => m.textContent.includes("PID 4100") && m.textContent.includes("5173") && m.textContent.includes("SIGTERM"))`), "the stop's confirm does not name the process and the signal");
      const before = portStops;
      await key("Escape", "Escape");
      await sleep(300);
      check(portStops === before && !(await present(".modal")), "the stop's confirm, cancelled, still stopped something");
      await closeAll();
    },
  });
}

// portsFlow is the server's side on real processes: the e2e's dev server listed in its workspace on the roster and on
// /api/ports, the load read off this machine's own process table, a stop refused for a pid that does not listen there,
// and a server this run started stopped for real
async function portsFlow() {
  where = `${pass.name} › ports-flow`;
  const listed = await until(async () => {
    const reading = await api("GET", "/api/ports?machine=local");
    return reading.ports?.some((p) => p.port === devPort) ? reading : null;
  }, 20);
  const mine = listed?.ports.find((p) => p.port === devPort);
  check(mine?.workspace === app.id && mine?.label === "http.server", `the dev server is listed as ${JSON.stringify(mine)}`);
  const onRoster = (await sessions()).find((s) => s.id === app.id)?.ports ?? [];
  check(onRoster.some((p) => p.port === devPort), `the roster carries the app's ports as ${JSON.stringify(onRoster)}`);
  const load = await api("GET", "/api/resources?machine=local");
  check(load.cores > 0 && load.mem_kb > 0 && load.workspaces.some((w) => w.id === app.id && w.terminals.length > 0), `the load read ${JSON.stringify(load).slice(0, 300)}`);
  const wrong = await fetch(`${base}/api/ports/stop`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ machine: "local", port: devPort, pid: 1 }) });
  check(wrong.status === 404, `a stop of a pid that does not listen there answered ${wrong.status}`);
  const victimPort = await freePort();
  const victim = spawn("python3", ["-m", "http.server", String(victimPort), "--bind", "127.0.0.1"], { cwd: notesDir, stdio: "ignore" });
  const ended = new Promise((resolve) => victim.on("exit", resolve));
  const seen = await until(async () => (await api("GET", "/api/ports?machine=local")).ports?.find((p) => p.port === victimPort), 20);
  check(seen?.workspace === notes.id, `the notes' server is listed as ${JSON.stringify(seen)}`);
  if (seen) await api("POST", "/api/ports/stop", { machine: "local", port: victimPort, pid: seen.pid });
  const stopped = await Promise.race([ended.then(() => true), sleep(10_000).then(() => false)]);
  check(stopped, "the stopped server is still running");
  if (!stopped) victim.kill();
  say(`ports flow: port ${devPort} on the app's roster, the load of ${load.workspaces?.length} workspaces, port ${victimPort} stopped`);
}

// fakeOffers answers the plan limits' offers: the one open, and its run, which the server would start on Codex
async function fakeOffers({ requestId, request }) {
  let body = { offers: [PLAN_OFFER] };
  if (request.method === "POST") {
    planOfferRuns++;
    body = { ok: true, words: "started “Look around” on this machine with Codex" };
  } else if (request.method === "DELETE") body = { ok: true };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeScenes answers a scene's run and the tidy's plan as a busy evening would: the morning's agent started and its
// shell refused; four things to tidy, a machine not looked at, and their outcomes each way; a capture goes through
async function fakeScenes({ requestId, request }) {
  const path = new URL(request.url).pathname;
  if (path.endsWith("/capture")) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const actions = [
    { id: `compact|local|${paneA1}`, kind: "compact", machine: "local", pane: paneA1, workspace: "app", agent: "claude", context: 82 },
    { id: "close-agent|local|w9:p1", kind: "close-agent", machine: "local", pane: "w9:p1", workspace: "app", tab: "review", agent: "codex", since: now - 11 * 3600e3, closes: "tab" },
    { id: `close-shell|local|${paneN}`, kind: "close-shell", machine: "local", pane: paneN, workspace: "notes", closes: "workspace" },
    { id: `worktree|local|${tmp}/.herdr/worktrees/app/old-idea`, kind: "worktree", machine: "local", path: `${tmp}/.herdr/worktrees/app/old-idea`, branch: "old-idea", kb: 18432 },
  ];
  const morning = (state) => [
    { index: 0, step: { machine: "local", dir: appDir, agent: "claude", model: "opus", tab: "planner", layout: SCENE_LAYOUT }, state: state ?? "started", pane: paneA1 },
    { index: 1, step: { machine: "local", dir: notesDir, agent: "shell", tab: "notes" }, state: state ?? "refused", note: "herdr says the folder is gone" },
  ];
  const evening = (state) => [
    { index: 0, action: actions[0], state: state ?? "done" },
    { index: 1, action: actions[1], state: state ?? "done" },
    { index: 2, action: actions[2], state: state ?? "skipped", note: "it works now" },
    { index: 3, action: actions[3], state: state ?? "refused", note: "uncommitted changes (M notes.md)" },
  ];
  const run = (scene, done) => ({ id: `run-${scene}`, scene, name: scene === eveningScene ? "Evening" : "Morning", kind: scene === eveningScene ? "tidy" : "start", at: iso(now), done, items: scene === eveningScene ? evening(done ? undefined : "waiting") : morning(done ? undefined : "waiting") });
  let body;
  if (path.endsWith("/plan")) body = { actions, unread: [{ machine: "gog", label: "GOG", why: "not connected" }] };
  else if (path.endsWith("/run")) body = run(path.split("/").at(-2), false);
  else body = run(path.split("/").at(-1).replace(/^run-/, ""), true);
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeConflict is a screen asking for a conflict in the repository: dressReview adds src/clash.go, both sides edited,
// to the lens's summary of it, and fakeConflictRead answers the file with its markers; nothing is merged anywhere
let fakeConflict = false;
// holdReview is how long the repository's summary waits before it answers: a screen asking for it watches the lens
// hold its writes while the list on screen is read again
let holdReview = 0;
const isApp = (request) => (new URL(request.url).searchParams.get("dir") ?? "").replace(/\/+$/, "").endsWith("/display/app");
async function dressReview({ requestId, request, responseStatusCode }) {
  if (holdReview) await sleep(holdReview);
  const reply = await send("Fetch.getResponseBody", { requestId });
  if (!fakeConflict || !isApp(request) || responseStatusCode !== 200 || !reply.result) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const summary = JSON.parse(reply.result.base64Encoded ? Buffer.from(reply.result.body, "base64").toString("utf8") : reply.result.body);
  summary.files = [{ path: "src/clash.go", added: 0, removed: 0, fresh: true, conflict: "UU" }, ...(summary.files ?? [])];
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(summary)).toString("base64") });
}
async function fakeConflictRead({ requestId }) {
  const text = ["package main", "", "// greet says hello", "func greet() string {", "<<<<<<< HEAD", '\treturn "hello"', "=======", '\treturn "hello, world"', '\t// and to everyone', ">>>>>>> feature", "}", ""].join("\n");
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ stages: "123", text })).toString("base64") });
}

// fakeSecrets answers the secret check for the repository with what it would find in work holding secrets: a token on
// src/app.go's changed greeting, which the lens can open at its row, and a keystore it cannot; other folders go through
async function fakeSecrets({ requestId, request }) {
  if (!(new URL(request.url).searchParams.get("dir") ?? "").replace(/\/+$/, "").endsWith("/display/app")) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const body = secretsReport(now);
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeTimelapse answers the player's reads with a recording of the seeded agent's pane — forty minutes of a Claude Code
// screen at work, its spinner and its tool calls moving — and of an earlier pane of the folder; no recording is deleted
const TIMELAPSE_ID = "20261112T120000Z-e2e0aa";
function fakeRecording() {
  const start = now - 45 * 60e3;
  const rows = (i) => [
    "\x1b[38;2;215;119;87m╭" + "─".repeat(58) + "╮\x1b[0m",
    "\x1b[38;2;215;119;87m│\x1b[0m \x1b[1m✻ Welcome to Claude Code\x1b[0m" + " ".repeat(32) + " \x1b[38;2;215;119;87m│\x1b[0m",
    "\x1b[38;2;215;119;87m╰" + "─".repeat(58) + "╯\x1b[0m",
    "",
    "> Draw every screen of the page at two widths",
    ...Array.from({ length: Math.min(6, i) }, (_, n) => `\x1b[32m⏺\x1b[0m \x1b[1mEdit\x1b[0m(src/screen${n}.tsx)`),
    "",
    i < 11 ? `\x1b[38;2;215;119;87m${"✻✽✶✳"[i % 4]} Drawing… \x1b[0m\x1b[2m(${i * 4} min · esc to interrupt)\x1b[0m` : "\x1b[32m⏺\x1b[0m Every screen draws at both widths.",
  ];
  let previous = [];
  const frames = Array.from({ length: 12 }, (_, i) => {
    const screen = rows(i);
    const changed = screen.flatMap((text, line) => (previous[line] === text ? [] : [{ line, text }]));
    previous = screen;
    return { at: i * 4 * 60e3, lines: screen.length, rows: changed };
  });
  return { id: TIMELAPSE_ID, machine: "local", pane: paneA1, workspace: "app", dir: appDir, folder: appDir, agent: "claude", title: "Draw every screen", cols: 60, rows: 14, start: iso(start), end: iso(start + 44 * 60e3), count: frames.length, ended: "done", size: 4096, frames };
}
const earlierOf = (meta) => ({ ...meta, id: "20261111T090000Z-e2e0bb", pane: "w9:p1", agent: "codex", start: iso(now - 26 * 3600e3), end: iso(now - 25 * 3600e3) });
async function fakeTimelapse({ requestId, request }) {
  const recording = fakeRecording();
  const { frames, ...meta } = recording;
  const earlier = earlierOf(meta);
  const url = new URL(request.url);
  const path = url.pathname;
  const [code, body] =
    request.method !== "GET"
      ? [403, { error: "the e2e deletes no recording" }]
      : path.endsWith("/search")
        ? [200, fakeScreenSearch(url, recording)]
        : path.endsWith("/recordings")
          ? [200, { recordings: [meta, earlier], on: true }]
          : path.endsWith(TIMELAPSE_ID)
            ? [200, recording]
            : [200, { ...earlier, frames }];
  await send("Fetch.fulfillRequest", { requestId, responseCode: code, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// a recap as the server sums one up, with what the case at hand says
const recapOf = (over) => ({ prompts: 0, answers: 0, took: 0, tokens: 0, cost: 0, calls: 0, tools: {}, failed: 0, commands: [], edited: [], read: [], subagents: 0, questions: 0, asking: false, ...over });

// fakeRecap answers one conversation's recap
async function fakeRecap({ requestId }) {
  const body = { since: "", recap: recapOf({ prompts: 3, answers: 3, took: 18 * 60, cost: 2.2, calls: 12, tools: { Edit: 4, Bash: 2 }, edited: [`${appDir}/src/app.go`, `${appDir}/README.md`], commands: ["go test ./..."] }), markdown: "" };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeScreenSearch answers the search over the screens as the server would for the two fake recordings, which show the
// same frames: where the query first stood, the rows around it, how long it stayed; the panel's search, over every
// recording, says older ones went unread
function fakeScreenSearch(url, recording) {
  const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const plain = (text) => text.replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, "").trimEnd();
  let screen = [];
  let first = null;
  let rows = [];
  recording.frames.forEach((frame, index) => {
    screen = screen.slice(0, frame.lines);
    while (screen.length < frame.lines) screen.push("");
    for (const row of frame.rows) screen[row.line] = plain(row.text);
    const line = screen.findIndex((text) => text.toLowerCase().includes(query));
    if (!first && line >= 0) [first, rows] = [{ frame: index, at: frame.at, for: 0, line }, [...screen]];
    else if (first && !first.for && line < 0) first.for = frame.at - first.at;
  });
  const unread = url.searchParams.get("pane") ? { unread: 0 } : { unread: 3, cut: "budget" };
  if (!first) return { hits: [], searched: 2, more: false, ...unread };
  if (!first.for) first.for = 44 * 60e3 - first.at;
  const { frames, ...meta } = recording;
  const hitOf = (m) => ({ recording: m.id, machine: m.machine, pane: m.pane, workspace: m.workspace, dir: m.dir, folder: m.folder, agent: m.agent, title: m.title, start: m.start, first, times: 1, before: rows.slice(Math.max(0, first.line - 2), first.line), row: rows[first.line], after: rows.slice(first.line + 1, first.line + 3), col: 0 });
  return { hits: [hitOf(meta), hitOf(earlierOf(meta))], searched: 2, more: false, ...unread };
}

// fakeFleet answers Fleet setup with four machines: this one, GOG lagging in every way the table tells — an older
// Claude Code with its update, remuda's MCP missing, a CLAUDE.md of its own, a checkout behind — a Pi alike but for its
// default model, and a box away; this machine's own Claude Code is offered its update, so Run… opens its Updates
async function fakeFleet({ requestId }) {
  const hash = (c) => c.repeat(64);
  const at = Math.round(now / 1000);
  const update = (what, title) => ({ what, title, command: `PATH=…; ${what === "claude" ? "claude update && claude --version" : '"$HOME/.local/bin/remuda" mcp install'}` });
  const body = {
    at: iso(now - 20e3),
    machines: [{ id: "local", label: "This machine · e2e" }, { id: "gog", label: "GOG" }, { id: "pi", label: "Pi" }, { id: "box", label: "Box", away: true }],
    sections: [
      {
        id: "agents",
        rows: [
          { id: "agent.version", arg: "claude", kind: "version", state: "odd", norm: "2.1.322", cells: { local: { value: "2.1.320", mark: "odd", action: update("claude", "Update Claude Code") }, gog: { value: "2.1.322" }, pi: { value: "2.1.322" } } },
          { id: "agent.via", arg: "claude", kind: "via", state: "same", norm: "native", cells: { local: { value: "native" }, gog: { value: "native" }, pi: { value: "native" } } },
          { id: "agent.version", arg: "codex", kind: "version", state: "odd", norm: "0.80.0", cells: { local: { value: "0.80.0" }, gog: { value: "0.80.0" }, pi: { value: "", mark: "odd" } }, hand: ["pi"] },
        ],
      },
      { id: "remuda", rows: [{ id: "mcp", arg: "claude", kind: "flag", state: "odd", norm: "yes", cells: { local: { value: "yes" }, gog: { value: "no", mark: "odd", action: update("mcp", "Connect the agents to your tasks (MCP)") }, pi: { value: "yes" } } }] },
      { id: "claude", rows: [{ id: "claude.model", kind: "model", state: "odd", norm: "claude-opus-4-8", cells: { local: { value: "claude-opus-4-8" }, gog: { value: "claude-opus-4-8" }, pi: { value: "default", mark: "odd" } }, hand: ["pi"] }] },
      { id: "instructions", rows: [{ id: "instructions", arg: "claude", kind: "hash", state: "odd", norm: hash("a"), cells: { local: { value: hash("a"), at: at - 86400 }, gog: { value: hash("b"), mark: "odd", at: at - 7200 }, pi: { value: hash("a"), at: at - 3 * 86400 } }, hand: ["gog"] }] },
      {
        id: "repo",
        name: "owner/app",
        folders: { local: appDir, gog: "/home/someone/app" },
        rows: [
          { id: "repo.branch", kind: "text", state: "same", norm: "main", cells: { local: { value: "main" }, gog: { value: "main" } } },
          { id: "repo.behind", kind: "behind", state: "odd", norm: "0", cells: { local: { value: "0", at: at - 600, note: "origin/main" }, gog: { value: "3", mark: "odd", at: at - 5 * 3600, note: "origin/main" } }, hand: ["gog"] },
          { id: "repo.file", arg: "CLAUDE.md", kind: "hash", state: "split", cells: { local: { value: hash("c"), mark: "split", at: at - 3600 }, gog: { value: hash("d"), mark: "split", at: at - 30 * 3600 } }, hand: ["local", "gog"] },
        ],
      },
    ],
    single: [{ name: "owner/notes", machine: "pi", folder: "/home/someone/notes" }],
  };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeUndo answers the page's undo routes with a kept turn of the dressed pane that edited, added, deleted and committed,
// and a plan of it already pushed: the dialog shows every kind of file and the revert, and the e2e undoes nothing
const UNDO_ID = "20261112T100000Z-e2e0cc";
const UNDO_CHAT = [
  { role: "user", ts: iso(now - 12 * 60e3), ids: ["e2e-undo-prompt"], parts: [{ type: "text", text: "Draw the missing screens." }] },
  { role: "assistant", ts: iso(now - 11 * 60e3), ids: ["e2e-undo-answer"], parts: [{ type: "text", text: "Drew them, and committed the screens." }], took: 150 },
];
let undoChat = false;
const PROMPTS_CHAT = promptsTurns({ appDir, now });
let promptsChat = false;
// REM-44: the phone width screens name the app's tabs with long names and read a permission mode whose words are the
// longest of the language — ru «принимать правки», en "bypass permissions"
const LONG_TABS = {
  en: ["Draw every screen of the page at two widths", "Check the build before the release"],
  ru: ["Нарисовать каждый экран страницы в двух ширинах", "Проверить сборку перед выпуском"],
};
let dressBudget = false; // a budget covering every folder, for the usage summary's budget row
let dressLongTabs = false;
// REM-67: the twin tabs are TWIN_TABS's; the word of each that differs is TWIN_DIFF's, whole-word case-sensitive
const TWIN_DIFF = { en: ["two", "three"], ru: ["двух", "трёх"] };
let dressTwinTabs = false;
// calmLimits keeps every dressed plan window under 80 %, so the usage pill wears no marker while the usage states run
let calmLimits = false;
let fakeMode = "acceptEdits";
let dressDenied = true;

// activityTurns is the dressed Claude Code pane's conversation for the event timeline, made at the moment it is asked
// for, since a pass runs long: a read, edits, a failed test run, a subagent, five quiet minutes, a command still running
let timelineChat = false;
let viewerChat = false;
function activityTurns() {
  const at = (minutes) => iso(Date.now() - minutes * 60e3);
  const call = (name, minutes, seconds, input, extra = {}) => ({ type: "tool", tool_name: name, tool_id: `toolu_rb_${name}_${minutes}`, at: at(minutes), input, ...(seconds === null ? {} : { output: "ok", took: seconds }), ...extra });
  return [
    { role: "user", ts: at(24), ids: ["e2e-rb-prompt"], parts: [{ type: "text", text: "Draw every screen of the page at two widths, and run the tests" }] },
    {
      role: "assistant",
      ts: at(23.8),
      ids: ["e2e-rb-answer"],
      parts: [
        { type: "thinking", text: "Where are the screens listed", at: at(23.8) },
        call("Read", 23.3, 6, { file_path: `${appDir}/e2e/display.mjs` }),
        call("Edit", 22, 12, { file_path: `${appDir}/src/app.go`, old_string: "a", new_string: "b" }),
        call("Bash", 20, 48, { command: "go test ./..." }, { output: "--- FAIL: TestScreens", is_error: true }),
        { type: "text", text: "One test fails; looking.", at: at(19) },
        call("Agent", 18.5, 120, { description: "Find where the widths are set" }),
        call("Edit", 16, 6, { file_path: `${appDir}/src/styles.css`, old_string: "a", new_string: "b" }),
        call("Bash", 10.5, 42, { command: "go test ./..." }),
        call("WebFetch", 8, 24, { url: "https://example.com/widths" }),
        call("Bash", 1.2, null, { command: "make e2e" }),
      ],
    },
  ];
}

// fakeUsageYear answers the Usage panel's year with a made-up one on this machine: three folders, most days busy, a
// streak up to today, Opus the most used
async function fakeUsageYear({ requestId }) {
  const day = (back) => {
    const d = new Date();
    d.setDate(d.getDate() - back);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const days = [];
  for (let back = 364; back >= 0; back--) {
    if (back > 6 && (back * 7) % 10 < 3) continue;
    const n = 4 + ((back * 13) % 90);
    days.push({ date: day(back), cells: [{ f: back % 3, c: n * 0.04, t: n * 12000, n }] });
  }
  const folder = (dir, sessions, longest, models) => ({ project: dir.replace(/[^a-zA-Z0-9]/g, "-"), dir, sessions, longest, models });
  const body = {
    from: day(364),
    to: day(0),
    zone: "UTC",
    names: { "claude-opus-5-5": "Opus 5.5", "claude-sonnet-4-5": "Sonnet 4.5" },
    machines: [
      {
        id: "local",
        label: "This Mac · e2e",
        today_at: iso(Date.now() - 30e3),
        folders: [folder(appDir, 140, 3 * 3600 + 20 * 60, { "claude-opus-5-5": 9e8, "claude-sonnet-4-5": 2e8 }), folder(notesDir, 60, 2400, { "claude-sonnet-4-5": 3e8 }), folder("/Users/someone/work/api", 90, 5400, { "claude-opus-5-5": 4e8 })],
        days,
      },
    ],
  };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}
function fakeUndoTurn() {
  const file = (path, was, extra = {}) => ({ path, was, dirty_at: false, dirty_to: true, ...extra });
  return {
    id: UNDO_ID, machine: "local", dir: appDir, root: appDir, pane: paneA1, agent: "Claude Code", started: iso(now - 12 * 60e3), ended: iso(now - 9.5 * 60e3), branch: "main", size: 2048,
    files: [file("src/app.go", "changed"), file("src/screens/new-screen.tsx", "added"), file("docs/old-notes.md", "deleted"), file("web/public/logo.png", "changed", { binary: true }), file("src/screens/index.ts", "changed", { committed: true, dirty_to: false })],
    commits: [{ sha: "4f2c9a1d0b7e6f5a4c3b2a1908f7e6d5c4b3a291", subject: "Draw the missing screens", when: Math.floor((now - 10 * 60e3) / 1000) }],
  };
}
async function fakeUndo({ requestId, request }) {
  const path = new URL(request.url).pathname;
  const turn = fakeUndoTurn();
  const older = { ...turn, id: "20261112T080000Z-e2e0cd", started: iso(now - 3 * 3600e3), ended: iso(now - 2.9 * 3600e3), commits: [], undone: { at: iso(now - 2 * 3600e3), files: 2 } };
  const [code, body] =
    request.method !== "GET" ? [403, { error: "the e2e undoes nothing" }] : path.endsWith("/plan") ? [200, { turn, uncommitted: 4, pushed: ["origin/main"], left_as_is: [] }] : [200, { turns: [turn, older].map((one) => ({ ...one, files: one.files.length })), recording: true }];
  await send("Fetch.fulfillRequest", { requestId, responseCode: code, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeQuestion answers a read of a pane's dialog: while the chat's own screens are up the dressed pane's screen shows
// Claude Code's spinner; else the asking pane's dialog, none for the rest; an answer is passed on
async function fakeQuestion({ requestId, request }) {
  if (request.method !== "GET") {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const pane = new URL(request.url).searchParams.get("pane");
  const answer = questionReply(pane, { dress: DRESS, progressPane: promptsChat ? paneA1 : null, mode: fakeMode });
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answer)).toString("base64") });
}

// fakeIssues answers the issues panel as gh would for a repository acme/widgets the app folder and its worktree are
// checkouts of, the worktree's branch linked to issue #41: thirty issues to page through, labels in their own colours,
// one issue whole with a timeline of every kind; a write goes through. Nothing reaches gh: every /api/issues call stops here.
// Forty issues, thirty-two open: two pages of them, eight assigned to the account gh is signed in as
let issueWrites = 0;
const issueLabels = [
  { name: "bug", color: "d73a4a", description: "Something isn't working" },
  { name: "good first issue", color: "7057ff" },
  { name: "docs", color: "0075ca" },
  { name: "ui", color: "fbca04" },
];
function fakeIssueItems() {
  const people = ["alice", "bob", "carol", "e2e"];
  return Array.from({ length: 40 }, (_, i) => {
    const number = 41 - i;
    const closed = i % 5 === 3;
    return {
      number,
      title: i === 0 ? "Crash on start when the config is missing" : `Issue number ${number}: a longer title that has to be cut where the row ends on a phone`,
      author: { login: people[i % 3], ...(i === 4 ? { bot: true } : {}) },
      state: closed ? "closed" : "open",
      ...(closed ? { reason: i % 2 ? "not_planned" : "completed" } : {}),
      labels: issueLabels.filter((_, k) => (i + k) % 3 === 0),
      assignees: i % 4 === 0 ? [{ login: "e2e" }, { login: "alice" }] : i % 4 === 1 ? [{ login: "bob" }] : [],
      updated: iso(now - (i * 37 + 3) * 60e3),
      url: `https://github.com/acme/widgets/issues/${number}`,
    };
  });
}
function fakeIssueDetail(number) {
  const item = fakeIssueItems().find((it) => it.number === number) ?? fakeIssueItems()[0];
  const at = (minutes) => iso(now - minutes * 60e3);
  return {
    ...item,
    body: "It crashes on start. See #40 and `config.yaml`.\n\n```\npanic: no config\n```",
    role: "CONTRIBUTOR",
    created: at(3000),
    milestone: { title: "v1.2", url: "https://github.com/acme/widgets/milestone/3" },
    reactions: [{ content: "+1", count: 3 }, { content: "eyes", count: 1 }],
    comments: 2,
    timeline: [
      { kind: "labels", actor: { login: "alice" }, at: at(2900), added: issueLabels.slice(0, 2), removed: [{ name: "triage", color: "ededed" }] },
      { kind: "comment", actor: { login: "carol" }, at: at(2000), body: "I see it too on **main**.", role: "MEMBER", url: "https://github.com/acme/widgets/issues/41#issuecomment-1", reactions: [{ content: "heart", count: 2 }] },
      { kind: "renamed", actor: { login: "bob" }, at: at(1900), from: "Crash", to: item.title },
      { kind: "assign", actor: { login: "e2e" }, at: at(1800), who: "e2e", on: true },
      { kind: "mention", actor: { login: "alice" }, at: at(1500), ref: { repo: "acme/widgets", number: 43, title: "Fix the crash on start", state: "open", url: "https://github.com/acme/widgets/pull/43", pull: true } },
      { kind: "commit", actor: { login: "alice" }, at: at(1400), sha: "0123456789abcdef0123456789abcdef01234567", url: "https://github.com/acme/widgets/commit/0123456789abcdef0123456789abcdef01234567" },
      { kind: "closed", actor: { login: "bob" }, at: at(1000), reason: "not_planned" },
      { kind: "reopened", actor: { login: "carol" }, at: at(900) },
      { kind: "comment", actor: { login: "bob" }, at: at(60), body: "Reopened: it is not a duplicate of other/lib#7.", role: "CONTRIBUTOR" },
    ],
    pulls: [{ repo: "acme/widgets", number: 43, title: "Fix the crash on start", url: "https://github.com/acme/widgets/pull/43", state: "OPEN", draft: true }],
    participants: [{ login: "bob" }, { login: "alice" }, { login: "carol" }, { login: "e2e" }],
    me: "e2e",
    at: iso(now - 30e3),
    source: "read",
  };
}
async function fakeIssues({ requestId, request }) {
  const url = new URL(request.url);
  let body;
  if (request.method === "POST") {
    issueWrites++;
    body = { ok: true };
  } else if (url.pathname === "/api/issues/repos") {
    const dirs = (await sessions()).filter((s) => s.id === app.id || s.id === tree.id).map((s) => s.dir).filter(Boolean);
    const entry = { repo: "acme/widgets", folder: appDir, dirs: dirs.length ? dirs : [appDir], links: [{ branch: "feature-x", number: 41 }] };
    body = { repos: [entry], here: { dir: url.searchParams.get("dir") ?? appDir, repo: "acme/widgets", folder: appDir } };
  } else if (url.pathname === "/api/issues") {
    const q = url.searchParams.get("q") ?? "";
    const items = fakeIssueItems().filter((it) => (!/is:open/.test(q) || it.state === "open") && (!/assignee:@me/.test(q) || it.assignees.some((a) => a.login === "e2e")));
    body = { items, more: false, me: "e2e", at: iso(now - 90e3), source: "read" };
  } else body = fakeIssueDetail(Number(url.pathname.split("/").at(-1)));
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

async function dressRoster({ requestId, responseStatusCode, responseHeaders = [] }) {
  const reply = await send("Fetch.getResponseBody", { requestId });
  if (responseStatusCode !== 200 || !reply.result) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const body = reply.result.base64Encoded ? Buffer.from(reply.result.body, "base64").toString("utf8") : reply.result.body;
  let roster;
  try {
    roster = JSON.parse(body);
  } catch {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  for (const machine of roster.machines ?? []) {
    if (machine.id !== "local") continue;
    if (dressGone) machine.sessions = (machine.sessions ?? []).filter((s) => !(s.tabs ?? []).some((tab) => (tab.panes ?? []).some((pane) => pane.id === dressGone)));
    dressMachine(machine, { now, calm: calmLimits });
    for (const session of machine.sessions ?? []) {
      if (dressLongTabs && session.id === app.id) for (const [i, tab] of (session.tabs ?? []).slice(0, 2).entries()) Object.assign(tab, { named: true, label: LONG_TABS[pass.lang][i] });
      dressSession(session, { app, tree, notes, appDir, now, dress: DRESS, twinLang: dressTwinTabs ? pass.lang : null });
      if (session.id === app.id) {
        session.jira = [{ key: "APP-12", summary: "Draw every screen", status: "In Review", category: "indeterminate", url: "https://example.atlassian.net/browse/APP-12" }];
        if (dressJiraBranch) {
          session.branch = "feature/REM-1";
          session.jira = [{ key: "REM-1", summary: "Replace remuda's own task list with a read-only Jira mode", status: "In Progress", category: "indeterminate", url: `${jiraSite}/browse/REM-1` }];
        }
        // the ports its checkout serves, as the status bar's reading puts them on the roster: a plug on the card, a section of its hover card
        session.ports = [
          { port: 3000, process: "node", pid: 4121, address: "localhost:3000" },
          { port: 5432, process: "postgres", pid: 812, address: "localhost:5432" },
        ];
      }
      if (dressCounters) {
        if (session.id === app.id) {
          session.review = { ...(session.review ?? { changed: 0, fresh: 0 }), changed: 12, fresh: 12 };
          session.sync = { ahead: 12, behind: 3 };
        }
        if (session.id === tree.id) session.review = { ...(session.review ?? { changed: 0, fresh: 0 }), changed: 9, fresh: 9 };
      }
      if (session.id === app.id) session.ports = portsOfApp(); // the status bar counts them, the sidebar card draws them
      if (session.id === tree.id) session.ports = portsOfTree();
      for (const tab of session.tabs ?? []) for (const pane of tab.panes ?? []) {
        if (dressLongTitle && pane.id === paneA1) pane.title = LONG_TITLE;
        // the selected working agent has run a quarter of an hour longer, so a poll changes its age as it counts
        if (dressCounters && pane.id === paneA1) pane.radar = { ...pane.radar, since: now - 125 * 60e3 };
        // notes' shell keeps the line of an agent an idle sleep put to sleep: its logo, title, age, moon and unread dot
        if (dressAsleep && session.id === notes?.id && !pane.agent) pane.asleep = { agent: "claude", title: "Fix the flaky tests", at: iso(now - 25 * 60e3), unseen: true };
      }
    }
  }
  if (dressStopped) for (const machine of roster.machines ?? []) if (machine.id === "local") machine.stopped = STOPPED; // a reboot's stopped chats, for Resume after restart
  if (dressCreating) for (const machine of roster.machines ?? []) if (machine.id === "local") machine.creating = CREATING; // worktrees being made in the background, one failed
  if (dressNoReview) for (const machine of roster.machines ?? []) for (const session of machine.sessions ?? []) delete session.review;
  if (dressBareMachine) roster.machines = [...(roster.machines ?? []), { id: "e2e-bare", label: "Bare box", host: "bare", source: "", state: "connected", sessions: [] }];
  if (dressFleet) roster.machines = [...(roster.machines ?? []), ...FLEET];
  roster.feed = FEED.id; // the activity's newest id as this run sets it: a page that saw an older one reads the feed
  roster.feed_rev = FEED.rev; // moves with FEED.entries so an open activity panel reads them again
  if (dressBudget) roster.budgets = [{ id: "e2e-budget-1", limit: 20, period: "week", spent: 17, start: iso(now - 2 * 86400e3), collected: iso(now) }]; // a budget covering every folder, 85 % spent
  roster.jira = jiraSite; // the Jira mode is on the rail while the roster names the site
  roster.offers = [PLAN_OFFER.id]; // a schedule Claude's plan limit holds, offered on Codex (fakeOffers answers it)
  roster.server = SERVER_HOST; // the Server place a remuda -server draws: its host's vitals, the readings a Raspberry Pi gives
  const headers = responseHeaders.filter((h) => !/^(etag|content-length|content-encoding)$/i.test(h.name));
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(JSON.stringify(roster)).toString("base64") });
}

// CREATING is what the sidebar draws for the worktrees made in the background while dressCreating is on: one on its
// checkout step and one failed there; the buttons are never pressed (Retry would go to the server with a fake id)
let dressCreating = false;
const CREATING = [
  { id: "c-run", root: appDir, branch: "feature-z", step: "checkout", started: iso(now - 20e3) },
  { id: "c-fail", root: appDir, branch: "broken", step: "checkout", failed: true, error: "git worktree add: fatal: invalid reference: nope", started: iso(now - 90e3) },
];

// FLEET is what the blocked screen draws beside this machine: an unreachable machine, and a connected Pi with an agent
// asking and another carrying a 120-character title
const FLEET_PANE = (id, title, radar) => ({ id, title, agent: "claude", cwd: `/srv/${id}`, focused: true, status: radar.state === "blocked" ? "input" : "run", cols: 80, rows: 24, radar });
const FLEET_SESSION = (id, name, radar, title) => ({
  id,
  name,
  status: radar.state === "blocked" ? "input" : "run",
  active_tab_id: `${id}-t`,
  dir: `/srv/${id}`,
  folder: `/srv/${id}`,
  branch: "main",
  tabs: [{ id: `${id}-t`, label: "1", number: 1, named: false, status: radar.state === "blocked" ? "input" : "run", panes: [FLEET_PANE(`${id}-p`, title, radar)] }],
});
const FLEET = [
  { id: "e2e-away", label: "Away box", host: "away", source: "", state: "error", error: "ssh: connect to host away port 22: Operation timed out", sessions: [] },
  {
    id: "e2e-pi",
    label: "Pi box",
    host: "pi",
    source: "",
    state: "connected",
    sessions: [
      FLEET_SESSION("e2e-ask", "api", { state: "blocked", since: now - 2 * 60e3, last_active: now - 2 * 60e3 }, "Check the deploy"),
      FLEET_SESSION("e2e-long", "release-notes-and-the-long-road-home", { state: "working", since: now - 5 * 60e3, last_active: now }, "Prepare the release notes, the migration guide and the long list of every screen to check carefully before the final tag"),
    ],
  },
];

// STOPPED is what a reboot stopped on this machine while dressStopped is on: two chats in panes herdr does not have,
// each with the folder and the command that brings it back, and an agent herdr ran before a move to remuda-core;
// nothing is ever resumed (the dialog is left by Not now)
let dressStopped = false;
const STOPPED = [
  { pane: "w90:p1", agent: "claude", title: "api", dir: "/srv/api", command: "claude --resume 0e2e0000-aaaa-4bbb-8ccc-0123456789ab" },
  { pane: "w91:p1", agent: "codex", title: "web", dir: "/srv/web app", command: "codex resume 0e2e0000-dddd-4eee-8fff-0123456789ab" },
  { pane: "w92:p1", agent: "claude", title: "notes", dir: "/srv/notes", command: "claude --resume 0e2e0000-1111-4222-8333-0123456789ab", from: "herdr" },
];

// sleepScreens: the sleeping card and its Wake, the confirm a sleep of busy agents asks first (cancelled, so nothing
// sleeps), Resume after restart over a dressed reboot (left by Not now), and the switches in Settings
async function sleepScreens() {
  const menuItem = (en, ru) => `[...document.querySelectorAll("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]")].find((item) => item.textContent.includes(${JSON.stringify(pass.lang === "ru" ? ru : en)}))`;
  // the vitals' popover a screen before stands over the cards: Esc takes it down, as closeAll leaves popovers be
  const noPopover = async () => {
    for (let i = 0; i < 3 && (await present(".popover")); i++) {
      await key("Escape", "Escape");
      await sleep(150);
    }
  };
  await screen("card-asleep", {
    open: async () => {
      await noPopover();
      await sidebarOpen();
      if (!(await until(() => present(".ws-item.is-asleep"), 6))) return failed("the sleeping workspace's card is not drawn asleep");
      await hover(await mark(`document.querySelector(".ws-item.is-asleep .ws-main")`, "card"));
      await sleep(150);
      await tap(await mark(`document.querySelector(".ws-item.is-asleep .ws-menu-btn")`, "card-menu"));
      if (!(await until(() => evaluate(`!!${menuItem("Wake", "Разбудить")}`), 3))) failed("the sleeping workspace's menu offers no Wake");
      check(!(await evaluate(`!!${menuItem("Sleep…", "Усыпить…")}`)), "a sleeping workspace is offered Sleep again");
    },
    expect: [".ws-item.is-asleep", "[role=menu].menu"],
  });
  await screen("agent-asleep", {
    open: async () => {
      dressAsleep = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) return failed("the Agents page did not come back");
      await noPopover();
      await sidebarOpen();
      if (!(await until(() => present(".ws-agent-line.is-asleep"), 6))) return failed("the line of an agent an idle sleep put to sleep is not drawn");
      check(await present(".ws-agent-line.is-asleep .agent-shape.is-asleep.has-unseen"), "an asleep agent whose finish was unread wears no unread dot");
      const words = await evaluate(`document.querySelector(".ws-agent-line.is-asleep .ws-agent-words")?.textContent ?? ""`);
      check(words === "Fix the flaky tests", `the asleep agent's line does not say its title: ${words}`);
    },
    expect: [".ws-agent-line.is-asleep", ".agent-shape.is-asleep.has-unseen"],
  });
  await screen("sleep-confirm", {
    open: async () => {
      await noPopover();
      await sidebarOpen();
      await hover(await mark(firstCardOf("app") + "?.querySelector('.ws-main')", "card"));
      await sleep(150);
      await tap(await mark(firstCardOf("app") + "?.querySelector('.ws-menu-btn')", "card-menu"));
      if (!(await until(() => evaluate(`!!${menuItem("Sleep…", "Усыпить…")}`), 3))) throw new Error("the busy workspace's menu offers no Sleep…");
      await tap(await mark(menuItem("Sleep…", "Усыпить…"), "sleep-row"));
      if (!(await until(() => present(".confirm-text"), 3))) throw new Error("a sleep of busy agents went without a confirm");
      const text = await evaluate(`document.querySelector(".confirm-text")?.textContent ?? ""`);
      check(text.includes("Claude Code") && text.includes("Codex"), `the confirm does not name the two busy agents: ${text}`);
    },
    expect: [".confirm-text", ".modal .modal-actions .btn.danger"],
    close: async () => {
      await tap(await mark(`[...document.querySelectorAll('.modal')].pop()?.querySelector('.modal-actions .btn:not(.danger)')`, "confirm-cancel"));
      if (!(await until(async () => !(await present(".confirm-text")), 3))) failed("Cancel did not close the sleep's confirm");
      await closeAll();
    },
  });
  await screen("resume-toast", {
    open: async () => {
      dressStopped = true;
      await api("PUT", "/api/mutes", { machine: "local", dir: notesDir, until: iso(Date.now() + 3600e3) });
      await api("DELETE", "/api/mutes", { machine: "local", dir: notesDir });
      if (!(await until(() => present('[data-toast="recover-local"] .btn.primary'), 20))) failed("no toast offers the chats a reboot stopped");
    },
    expect: ['[data-toast="recover-local"]'],
    close: async () => {},
  });
  await screen("resume-after-restart", {
    open: async () => {
      if (await present('[data-toast="recover-local"] .btn.primary')) await tap('[data-toast="recover-local"] .btn.primary');
      else await palette("resume-after-restart:local");
      if (!(await until(async () => (await count(".resume-dialog .resume-row")) === 3, 6))) return failed(`Resume after restart lists ${await count(".resume-dialog .resume-row")} chats, not the three stopped`);
      check((await count(".resume-dialog .resume-row .badge")) === 1, "the agent herdr ran is not marked from herdr, or another one is");
      check(await evaluate(`[...document.querySelectorAll(".resume-dialog .resume-command")].some((c) => c.textContent === "cd '/srv/web app' && codex resume 0e2e0000-dddd-4eee-8fff-0123456789ab")`), "a row does not show the exact command, in its folder");
      check((await count(".resume-dialog .modal-actions .btn")) === 2, "with every chat ticked the dialog offers more than Not now and Resume all");
      await tap(".resume-dialog li:first-child .resume-row input");
      if (!(await until(async () => (await count(".resume-dialog .modal-actions .btn")) === 3, 3))) failed("unticking a chat does not offer Resume 1");
      check(await evaluate(`(() => { const box = document.querySelector(".resume-dialog").getBoundingClientRect(); return [...document.querySelectorAll(".resume-dialog .modal-actions .btn")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; }); })()`), "the dialog's buttons run past its edge");
      check(!(await evaluate(`document.querySelector(".resume-dialog .resume-auto input")?.checked`)), "Resume automatically next time starts on");
    },
    expect: [".resume-dialog .resume-command", ".resume-dialog .modal-actions .btn.primary"],
    close: async () => {
      await tap(".resume-dialog .modal-actions .btn:not(.primary)");
      if (!(await until(async () => !(await present(".resume-dialog")), 3))) failed("Not now did not close Resume after restart");
      if (!(await until(async () => !(await present('[data-toast="recover-local"]')), 3))) failed("the toast stays after Not now");
      dressStopped = false;
      await closeAll();
    },
  });
  await screen("settings-sleep", {
    open: async () => {
      await palette("settings:sleep");
      if (!(await until(() => present(".settings-dialog .sleep-settings input[type=checkbox]:not(:disabled)"), 6))) return failed("Settings shows no switches for sleep and resume");
      check(await evaluate(`!!document.querySelector('.settings-nav [data-section="sleep"][aria-selected="true"]')`), "the palette's row for a section does not open Settings on it");
      if (pass.phone) check(await present('.settings-body[data-view="section"]'), "a phone's palette row for a section does not open it on screen");
      check((await count(".settings-dialog .sleep-settings input[type=checkbox]:checked")) === 0, "the sleep and resume switches do not start off");
    },
    expect: [".settings-dialog .sleep-settings"],
  });
  await screen("wake-panel", {
    open: async () => {
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneN)}&lens=terminal` });
      if (!(await until(() => present(".wake-panel"), 10))) return failed("opening an asleep pane drew no waking panel");
      if (!(await until(() => present(".wake-panel .wake-actions .btn.primary"), 8))) return failed("a failed wake offers no Wake again");
      const text = await evaluate(`document.querySelector(".wake-panel")?.textContent ?? ""`);
      check(text.includes("Claude Code did not wake") || text.includes("Claude Code не проснулся"), `the waking panel does not say the agent did not wake: ${text}`);
      check(await evaluate(`[...document.querySelectorAll(".wake-panel .wake-actions .btn")].some((b) => /Open its shell|Открыть оболочку/.test(b.textContent || ""))`), "a failed wake offers no Open its shell");
    },
    expect: [".wake-panel", ".wake-panel .wake-actions .btn.primary"],
    close: async () => {
      await closeAll();
      dressAsleep = false;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await sleep(300);
    },
  });
  // REM-84: the wake notice over an opened shell is centred, up to 12 px short of each edge of its block, and Wake
  // stays on the words' row on a desk, dropping under the words on a phone whose failed wake's words need the room
  await screen("wake-notice", {
    open: async () => {
      dressAsleep = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneN)}&lens=terminal` });
      if (!(await until(() => present(".wake-panel .wake-actions .btn.primary"), 10))) return failed("opening an asleep pane drew no failed waking panel for the shell notice");
      await tap(".wake-panel .wake-actions .btn:not(.primary)");
      if (!(await until(() => present(".pane-body > .wake-notice .notice-body > .btn"), 6))) throw new Error("Open its shell drew no wake notice over the terminal");
      const r = await evaluate(`(() => {
        const n = document.querySelector(".pane-body > .wake-notice");
        const body = n?.querySelector(":scope > .notice-body");
        const text = body?.querySelector(":scope > .notice-text");
        const btn = body?.querySelector(":scope > .btn");
        const cb = n?.offsetParent;
        if (!n || !body || !text || !btn || !cb) return null;
        const N = n.getBoundingClientRect(), T = text.getBoundingClientRect(), U = btn.getBoundingClientRect(), C = cb.getBoundingClientRect();
        return { notice: [N.left, N.right, N.width], block: [C.left + cb.clientLeft, C.left + cb.clientLeft + cb.clientWidth, cb.clientWidth], text: [T.left, T.top, T.bottom], btn: [U.left, U.top] };
      })()`);
      if (!r) return failed("the wake notice could not be measured");
      const [nl, nr, nw] = r.notice;
      const [cl, cr, cw] = r.block;
      check(nl >= cl + 11 && nr <= cr - 11, `the wake notice does not lie 11 px inside its block: ${JSON.stringify(r)}`);
      check(Math.abs(nl - cl - (cr - nr)) <= 1.5, `the wake notice is not centred in its block: ${JSON.stringify(r)}`);
      if (!pass.phone) check(Math.abs(r.btn[1] - r.text[1]) <= 1, `at a desk the wake notice's Wake button left its words' row: ${JSON.stringify(r)}`);
      if (pass.phone) {
        check(nw >= cw - 24 - 1, `at a phone the wake notice is narrower than its block less 24 px: ${JSON.stringify(r)}`);
        check(r.btn[1] >= r.text[2] - 1, `at a phone the wake notice's Wake button is not under its words: ${JSON.stringify(r)}`);
        check(Math.abs(r.btn[0] - r.text[0]) <= 1, `at a phone the wake notice's Wake button does not start at the words' left edge: ${JSON.stringify(r)}`);
      }
    },
    expect: [".pane-body > .wake-notice"],
    close: async () => {
      await closeAll();
      dressAsleep = false;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await sleep(300);
    },
  });
}

// fakeWake answers the page's wake of a dressed asleep agent with a job that failed, so the waking panel shows why
// and both its buttons; nothing of the person's or the core's is woken
async function fakeWake({ requestId }) {
  await send("Fetch.fulfillRequest", {
    requestId,
    responseCode: 200,
    responseHeaders: [{ name: "Content-Type", value: "application/json" }],
    body: Buffer.from(JSON.stringify({ job: "e2e-wake-1", agents: 1 })).toString("base64"),
  });
}

async function fakeWakeJob({ requestId }) {
  const job = { id: "e2e-wake-1", machine: "local", title: "Wake Claude Code in notes", command: "", started: iso(now), ended: iso(now), done: true, ok: false, error: "Claude Code in notes is still asleep: it did not start", output: "" };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(job)).toString("base64") });
}

const DENIED = deniedCalls({ appDir, now });

// dressChat adds DENIED to the lens's answer for the dressed agent pane (a tail, last=N, carries none)
async function dressChat({ requestId, request, responseStatusCode, responseHeaders = [] }) {
  const url = new URL(request.url);
  // the fleet's Pi pane is a made-up machine: its chat is answered here, so nothing reaches the server for it
  if (dressFleet && url.searchParams.get("pane") === "e2e-long-p") {
    const chat = { session_id: "", sessions: [], turns: [] };
    await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(chat)).toString("base64") });
    return;
  }
  if (viewerChat && url.searchParams.get("pane") === paneA1) {
    // one subagent's Open reads it as a transcript on its own (REM-46)
    const chat = { session_id: "0e2e0000-bbbb-4ccc-8ddd-000000000003", sessions: [], turns: activityTurns(), subagents: [{ id: "agent-e2e01", tool_id: "toolu_rb_Agent_18.5", description: "Find where the widths are set", kind: "Explore", status: "done", tools: 2, took: 120 }] };
    await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(chat)).toString("base64") });
    return;
  }
  if (timelineChat && url.searchParams.get("pane") === paneA1) {
    const chat = { session_id: "0e2e0000-bbbb-4ccc-8ddd-000000000002", sessions: [], turns: activityTurns(), ...(url.searchParams.has("last") || !dressDenied ? {} : { denied: DENIED }) };
    await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(chat)).toString("base64") });
    return;
  }
  const reply = responseStatusCode === 200 && url.searchParams.get("pane") === paneA1 && !url.searchParams.has("last") ? await send("Fetch.getResponseBody", { requestId }) : null;
  if (!reply?.result) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const chat = JSON.parse(reply.result.base64Encoded ? Buffer.from(reply.result.body, "base64").toString("utf8") : reply.result.body);
  if (dressDenied) chat.denied = DENIED;
  if (undoChat) chat.turns = [...(chat.turns ?? []), ...UNDO_CHAT];
  if (promptsChat) {
    chat.turns = PROMPTS_CHAT;
    chat.session_id ||= PROMPTS_SESSION;
  }
  const headers = responseHeaders.filter((h) => !/^(etag|content-length|content-encoding)$/i.test(h.name));
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(JSON.stringify(chat)).toString("base64") });
}

// FEED is the activity the browser is shown: an id far past the server's own, its revision (so an open panel reads
// its entries again when a screen moves it) and the entries a screen puts in it
const FEED = { id: 900000, rev: 1, entries: [] };

// dressFeed answers the page's read of the activity with FEED's entries — none when a screen sets none — so an
// empty inbox and an alert can both be made to show
async function dressFeed({ requestId, responseHeaders = [] }) {
  const headers = responseHeaders.filter((h) => !/^(etag|content-length|content-encoding)$/i.test(h.name));
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(JSON.stringify({ entries: FEED.entries })).toString("base64") });
}

// ---- the screens ----

// alertScreens: an alert the activity records shows on the page while it is in front — the feed's newest id moved, a
// roster event (a mute set and lifted on the server) makes the page read it — and the alerts panel says what this
// browser is, and its test puts a toast up on the page itself
async function alertScreens() {
  const toastWith = (words) => `[...document.querySelectorAll('.toast')].find((t) => t.textContent.includes(${JSON.stringify(words)}))`;
  await screen("alert-toast", {
    open: async () => {
      FEED.id += 1;
      const asking = Object.keys(DRESS).find((id) => DRESS[id].status === "input"); // a question's toast stands only while its pane asks
      FEED.entries = [{ id: FEED.id, at: iso(Date.now()), kind: "input", machine: "local", pane: asking, title: "app needs you", body: "codex is waiting for an answer" }];
      await api("PUT", "/api/mutes", { machine: "local", dir: appDir, until: iso(Date.now() + 3600e3) });
      await api("DELETE", "/api/mutes", { machine: "local", dir: appDir });
      if (!(await until(() => evaluate(`!!${toastWith("app needs you")}`), 20))) failed(`an alert the activity recorded did not show on the page (the page: ${await evaluate(`document.visibilityState + ", focus " + document.hasFocus()`)})`);
      check(await evaluate(`!!${toastWith("app needs you")}?.querySelector('.btn.primary')`), "the alert on the page has no Open");
    },
    expect: [".toast"],
    close: async () => {
      FEED.entries = [];
      await evaluate(`${toastWith("app needs you")}?.querySelector('.icon-btn')?.click()`);
      await sleep(150);
    },
  });
  await screen("alerts-device", {
    open: async () => palette("alerts"),
    expect: [".alerts-device .alerts-device-lines li"],
    close: async () => {},
  });
  // the Sound row: the bell and the run picked from its choice, each sound's play button there and playing without a
  // console error (WebAudio in headless Chrome rings into nothing)
  await screen("alerts-sound", {
    open: async () => {
      const choice = ".alerts-opt:has(+ .alerts-sounds) .sel";
      await evaluate(`document.querySelector(${JSON.stringify(choice)})?.scrollIntoView({ block: "center" })`);
      await tap(choice);
      if (!(await until(() => present(".sel-pop .sel-opt"), 3))) throw new Error("the Sound row's choice did not open");
      await evaluate(`document.querySelectorAll('.sel-pop .sel-opt')[2]?.click()`);
      await until(() => evaluate(`localStorage.getItem("remuda.alerts.sounds") === '"bell"'`), 3);
      check((await evaluate(`localStorage.getItem("remuda.alerts.sounds")`)) === '"bell"', "the Sound row's pick, the bell and the run, was not kept");
      await tap('.alerts-sounds .btn[data-sound="bell"]');
      await tap('.alerts-sounds .btn[data-sound="run"]');
      await sleep(400);
    },
    expect: [".alerts-sounds .btn", ".alerts-opt:has(+ .alerts-sounds) .sel"],
    close: async () => {
      await evaluate(`localStorage.removeItem("remuda.alerts.sounds")`);
    },
  });
  await screen("alerts-test", {
    open: async () => {
      await tap(".alerts-test");
      if (!(await until(() => evaluate(`!!${toastWith("remuda ·")}`), 4))) failed("the panel's test put no toast up on the page");
    },
    expect: [".toast"],
    close: async () => {
      await evaluate(`${toastWith("remuda ·")}?.querySelector('.icon-btn')?.click()`);
      await closeAll();
    },
  });
}

// muteApp and unmuteApp change the roster on the server — a mute on the app folder shows in it — so the page reads
// the roster (with whatever the fixture puts in it) again, not a 304 from an unchanged body
async function muteApp() {
  await api("PUT", "/api/mutes", { machine: "local", dir: appDir, until: iso(Date.now() + 3600e3) });
}
async function unmuteApp() {
  await api("DELETE", "/api/mutes", { machine: "local", dir: appDir }).catch(() => {});
}

// usageSummaryScreens: the usage pill's number and bar wear the context's own tone, a separate marker carries the
// 86 % weekly window (not the context's 62 %), and a press opens the labelled summary — a budget covering the folder
// within it, "≈ $4.20" called an estimate, the report a press further — on a desk and under a finger (REM-55)
async function usageSummaryScreens() {
  const ru = pass.lang === "ru";
  const markWords = ru ? "нед 86%" : "wk 86%";
  const pop = ".popover.usage-summary";
  const summaryText = () => evaluate(`document.querySelector(${JSON.stringify(pop)})?.textContent ?? ""`);
  const pill = () =>
    evaluate(`(() => {
      const el = document.querySelector(".topbar .usage-pill");
      if (!el) return null;
      const ctx = el.querySelector(".usage-pill-ctx");
      const mark = el.querySelector(".usage-pill-mark");
      return { label: el.getAttribute("aria-label") ?? "", title: el.getAttribute("title"), ctxClass: ctx?.className ?? "", ctxText: ctx?.textContent ?? "", markClass: mark?.className ?? "", markText: mark?.querySelector(".usage-pill-mark-text")?.textContent ?? "" };
    })()`);

  await screen("usage-summary", {
    open: async () => {
      const before = await pill();
      if (!before) throw new Error("the header draws no usage pill on an agent pane");
      check(before.title === null, "the usage pill still wears a title tooltip");
      check(!/is-amber|is-red/.test(before.ctxClass), `the pill's context wears a limit's tone: ${before.ctxClass}`);
      check(before.ctxText === "62%", `the pill's context reads ${JSON.stringify(before.ctxText)}, not 62%`);
      check(/\bis-amber\b/.test(before.markClass), `the 86 % weekly window is not marked amber: ${before.markClass}`);
      check(before.markText === markWords, `the marker reads ${JSON.stringify(before.markText)}, not ${JSON.stringify(markWords)}`);
      check(
        before.label.includes(ru ? "контекст 62 %" : "context 62 %") && before.label.includes("86 %") && before.label.includes("≈ $4.20") && before.label.includes(ru ? "оценка" : "an estimate"),
        `the pill's accessible name misses a part: ${before.label}`,
      );
      check(await evaluate(`document.querySelector(".topbar .usage-pill-cost")?.textContent?.includes("≈ $4.20") === true`), "the pill's cost does not read ≈ $4.20");
      if (pass.phone) {
        // the marker keeps the icon's room with nothing marked: the pill does not change width
        const widths = await evaluate(`(() => {
          const el = document.querySelector(".topbar .usage-pill");
          const mark = el.querySelector(".usage-pill-mark");
          const was = mark.className;
          const beforeW = el.getBoundingClientRect().width;
          mark.className = "usage-pill-mark is-empty";
          const afterW = el.getBoundingClientRect().width;
          mark.className = was;
          return [beforeW, afterW];
        })()`);
        check(Math.abs(widths[0] - widths[1]) <= 0.5, `the pill shifts ${JSON.stringify(widths)} when its marker goes on a phone`);
      }
      await tap(".topbar .usage-pill");
      if (!(await until(() => present(pop), 4))) throw new Error("the usage pill opened no summary");
      const heads = await evaluate(`[...document.querySelectorAll(${JSON.stringify(pop + " h4")})].map((h) => h.textContent.trim())`);
      check(heads.length === 4, `the usage summary has ${heads.length} section headings, not its four`);
      const want = ru ? ["Контекст — этот агент", "Лимиты плана —", "Бюджеты — эта папка", "Стоимость — оценка"] : ["Context — this agent", "Plan limits —", "Budgets — this folder", "Cost — an estimate"];
      for (const words of want) check(heads.some((h) => h.includes(words)), `the usage summary has no heading ${JSON.stringify(words)}: ${JSON.stringify(heads)}`);
      const text = await summaryText();
      check(text.includes(ru ? "124k из 200k" : "124k of 200k") && text.includes("62 %"), "the context section does not say the tokens used of the window");
      check(text.includes("Claude") && text.includes("86 %") && text.includes("Codex") && text.includes("31 %"), "the plan limits miss a window of the machine's agents");
      check(/≈ \$4\.20/.test(text) && text.includes(ru ? "не счёт" : "not a bill"), "the summary does not state the estimate and that it is not a bill");
      check(text.includes(ru ? "Эту папку не покрывает ни один бюджет." : "No budget covers this folder."), "a folder with no budget does not say so");
      // a budget covering the folder: its spend, limit and percent stand in the summary, and the weekly window's 86 %
      // still holds the marker against its 85 %
      dressBudget = true;
      await muteApp();
      if (!(await until(async () => (await summaryText()).includes("85 %"), 10))) failed("a budget covering the folder did not reach the usage summary");
      const withBudget = await summaryText();
      check(withBudget.includes(ru ? "всё" : "everything") && withBudget.includes("$17.0") && withBudget.includes("$20.0"), `the budget row does not say its scope, spend and limit: ${withBudget.slice(0, 300)}`);
      check((await pill())?.markText === markWords, "a smaller budget displaced the weekly limit's marker");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(pop)), 3))) failed("Escape does not close the usage summary");
      if (!(await until(() => evaluate(`document.activeElement?.classList.contains("usage-pill") === true`), 3))) failed("Escape does not return the focus to the usage pill");
      // a press outside closes it as well (the layer takes outside presses once it has settled)
      await tap(".topbar .usage-pill");
      if (!(await until(() => present(pop), 4))) throw new Error("the usage pill did not reopen its summary");
      await sleep(150);
      const outside = pass.phone ? [pass.width - 4, Math.round(pass.height / 2)] : await centre(".pane-area");
      if (outside) await press(outside);
      if (!(await until(async () => !(await present(pop)), 3))) failed("a press outside does not close the usage summary");
      await tap(".topbar .usage-pill");
      if (!(await until(() => present(pop), 4))) throw new Error("the usage pill did not open its summary again");
    },
    expect: [pop, ".usage-summary-foot .btn"],
    close: async () => {
      dressBudget = false;
      if (await present(pop)) await key("Escape", "Escape");
      await unmuteApp();
      await closeAll();
    },
  });
  // the summary's foot opens Settings on the Usage section
  await screen("usage-summary-report", {
    open: async () => {
      await tap(".topbar .usage-pill");
      if (!(await until(() => present(pop), 4))) throw new Error("the usage pill opened no summary");
      await tap(".usage-summary-foot .btn");
      if (!(await until(() => present(".modal .usage-settings"), 6))) failed("Open the usage report did not open Settings on the Usage section");
    },
    expect: [".modal .usage-settings"],
  });
  // a pane whose agent has answered nothing yet: the pill is still there, reading —, while the machine's limits keep
  // their own marker, and the summary says in words that the context and cost are not known yet
  await screen("usage-summary-fresh", {
    open: async () => {
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA2)}&lens=terminal` });
      if (!(await until(() => present(".topbar .usage-pill"), 15))) throw new Error("the page came back without a usage pill on an agent pane");
      const fresh = await evaluate(`(() => {
        const el = document.querySelector(".topbar .usage-pill");
        return { ctx: el.querySelector(".usage-pill-ctx")?.textContent ?? "", cost: !!el.querySelector(".usage-pill-cost"), mark: el.querySelector(".usage-pill-mark")?.className ?? "", markText: el.querySelector(".usage-pill-mark-text")?.textContent ?? "" };
      })()`);
      check(fresh.ctx === "—", `a pane with no usage yet reads ${JSON.stringify(fresh.ctx)}, not —`);
      check(!fresh.cost, "a pane with no usage yet shows a cost");
      check(/\bis-amber\b/.test(fresh.mark) && fresh.markText === markWords, `the machine's weekly limit lost its marker on a pane without usage: ${fresh.mark} ${fresh.markText}`);
      await tap(".topbar .usage-pill");
      if (!(await until(() => present(pop), 4))) throw new Error("the usage pill without a context opened no summary");
      const text = await summaryText();
      check(text.includes(ru ? "Ещё не сообщено" : "Not reported yet") && text.includes(ru ? "Стоимости пока нет." : "No cost yet."), "the summary does not say in words that the context and cost are not known yet");
      check(text.includes("Claude") && text.includes("86 %"), "the summary of a pane without usage lost the machine's plan limits");
    },
    expect: [pop, ".usage-summary-foot .btn"],
    close: async () => {
      if (await present(pop)) await key("Escape", "Escape");
      await closeAll();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the fresh pane");
    },
  });
}

// activityScreens: the activity inbox groups by time or by agent (the per-device pref `activity.group`, By time at
// first), the head marks everything shown read, a group marks itself, a family with no entries empties to Empty with
// Show everything, the dialog keeps one height with its filters pinned — and a new alert while it stands open is one
// toast and one row (REM-55)
async function activityScreens() {
  const ru = pass.lang === "ru";
  const modal = ".activity-dialog";
  const asking = Object.keys(DRESS).find((id) => DRESS[id].status === "input");
  const at = (min) => iso(Date.now() - min * 60e3);
  const entries = [
    { id: FEED.id - 20, at: at(2), kind: "done", machine: "local", pane: paneA1, title: "app finished", body: "claude is done after 2m", unread: true },
    { id: FEED.id - 19, at: at(5), kind: "input", machine: "local", pane: asking, title: "app needs you", body: "codex is waiting for an answer", unread: true, pending: "asking" },
    { id: FEED.id - 18, at: at(8), kind: "done", machine: "local", pane: paneA1, title: "app finished again", unread: false },
    { id: FEED.id - 17, at: at(9), kind: "budget", machine: "local", title: "Budget reached", body: "$21.00 of $20.00 this week", unread: true },
    { id: FEED.id - 16, at: at(11), kind: "done", machine: "local", pane: "ghost-pane-1", title: "A closed pane finished", unread: true },
    { id: FEED.id - 15, at: at(12), kind: "input", machine: "local", pane: asking, title: "app needs you", body: "codex asks another", unread: false, pending: "asking" },
  ];

  await screen("activity-empty", {
    open: async () => {
      FEED.entries = [];
      await palette("activity");
      if (!(await until(() => present(`${modal} .empty-state`), 6))) throw new Error("the empty activity inbox draws no Empty");
      const title = await evaluate(`document.querySelector(${JSON.stringify(`${modal} .empty-state .empty-title`)})?.textContent ?? ""`);
      check(title === (ru ? "Здесь пока пусто" : "Nothing here yet"), `the empty inbox's title reads ${JSON.stringify(title)}`);
      check((await count(`${modal} .activity-row`)) === 0, "an empty inbox draws rows");
    },
    expect: [`${modal} .empty-state`],
  });
  await screen("activity-inbox", {
    open: async () => {
      FEED.entries = entries;
      await palette("activity");
      if (!(await until(async () => (await count(`${modal} .activity-row`)) === entries.length, 8))) throw new Error(`the activity inbox does not list its ${entries.length} entries`);
      // by time at first: the days stand, the filters, the head's visible Mark all as read and the ⋯ menu
      check((await count(`${modal} .activity-day`)) >= 1, "the activity inbox draws no day group");
      check((await count(`${modal} .activity-chip`)) > 0, "the activity inbox draws no filter chips");
      check((await count(`${modal} .activity-mark`)) === entries.length, "a row has no visible read/unread button");
      const markAll = await evaluate(`[...document.querySelectorAll(${JSON.stringify(`${modal} .modal-head-controls .btn`)})].some((b) => b.textContent.includes(${JSON.stringify(ru ? "Отметить всё прочитанным" : "Mark all as read")}) && !b.disabled)`);
      check(markAll, "the head has no enabled Mark all as read button");
      const dialogHeight = () => evaluate(`Math.round(document.querySelector(${JSON.stringify(modal)})?.getBoundingClientRect().height ?? 0)`);
      const fixed = await dialogHeight();
      check(Math.abs(fixed - Math.round(pass.height * 0.84)) <= 2, `the activity dialog's height is ${fixed} px, not the 84dvh it keeps`);
      check(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(`${modal} .activity-filter`)})).position === "sticky"`), "the activity filters do not stay pinned while the list scrolls");
      const inboxMenu = `${modal} .modal-head-controls .icon-btn[aria-label=${JSON.stringify(ru ? "Действия с входящими" : "Inbox actions")}]`;
      await tap(inboxMenu);
      if (!(await until(() => present("[role=menu]"), 4))) throw new Error("the inbox actions menu did not open");
      const items = await evaluate(`[...document.querySelectorAll("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]")].map((i) => i.textContent.trim())`);
      check(items.length === 1 && items[0].includes(ru ? "Очистить прочитанные…" : "Clear read…"), `the inbox actions menu lists ${JSON.stringify(items)}, not Clear read… alone`);
      await key("Escape", "Escape");
      await sleep(200);
      // a family with no entries empties the list, kept at one height, and Show everything brings every row back
      await tap(`${modal} .activity-chip[data-family="machines"]`);
      if (!(await until(async () => (await count(`${modal} .activity-row`)) === 0 && (await present(`${modal} .empty-state.small`)), 5))) failed("a chip with no entries does not show the small Empty");
      check((await dialogHeight()) === fixed, "filtering the activity inbox changed the dialog's height");
      await tap(`${modal} .empty-state.small .btn`);
      if (!(await until(async () => (await count(`${modal} .activity-row`)) === entries.length, 5))) failed("Show everything from the empty filter did not bring the rows back");
      // by agent: one section per pane, what names no pane last, the closed pane not openable; the pref is kept
      const grouping = `${modal} .activity-filter-tools .sel[aria-label^=${JSON.stringify(ru ? "Группировать события" : "Group the events")}]`;
      await tap(grouping);
      if (!(await until(() => present(".sel-pop .sel-opt"), 4))) throw new Error("the grouping Select did not open");
      await evaluate(`[...document.querySelectorAll(".sel-pop .sel-opt")].find((o) => o.textContent.includes(${JSON.stringify(ru ? "По агенту" : "By agent")}))?.click()`);
      if (!(await until(async () => (await count(`${modal} .activity-group`)) === 4, 5))) failed(`By agent draws ${await count(`${modal} .activity-group`)} groups, not its four`);
      check((await count(`${modal} .activity-row`)) === entries.length, "By agent loses or doubles rows");
      check((await evaluate(`localStorage.getItem("remuda.activity.group")`)) === '"agent"', "the grouping choice is not kept per device");
      const heads = await evaluate(`[...document.querySelectorAll(${JSON.stringify(`${modal} .activity-group-open`)})].map((b) => ({ text: b.textContent.trim(), disabled: b.disabled }))`);
      check(heads.length === 4 && heads[heads.length - 1].text.includes(ru ? "Не привязано к агенту" : "Not tied to an agent"), `the last agent group is not the one naming no pane: ${JSON.stringify(heads)}`);
      check(heads.some((h) => h.text.includes(ru ? "Закрытая панель" : "Closed pane") && h.disabled), `a group of a gone pane is not named and disabled as a closed pane: ${JSON.stringify(heads)}`);
      check(heads.filter((h) => !h.disabled).length === 2, `the two live panes do not both open: ${JSON.stringify(heads)}`);
      // Mark read on a group marks its entries and drops its unread count
      const badgesBefore = await count(`${modal} .activity-group-head .badge`);
      const marksBefore = await count(`${modal} .activity-group-mark`);
      await tap(`${modal} .activity-group-mark`);
      if (!(await until(async () => (await count(`${modal} .activity-group-mark`)) === marksBefore - 1, 4))) failed("a group's Mark read did not clear its unread entries");
      check((await count(`${modal} .activity-group-head .badge`)) === badgesBefore - 1, "a group's unread badge stayed after Mark read");
      // a new alert while the inbox stands open: one toast and one row, nothing delivered twice
      FEED.id += 1;
      FEED.rev += 1;
      FEED.entries = [...entries, { id: FEED.id, at: iso(Date.now()), kind: "input", machine: "local", pane: asking, title: "app needs you", body: "codex is waiting for an answer", unread: true, pending: "asking" }];
      await muteApp();
      if (!(await until(async () => (await count(`${modal} .activity-row`)) === entries.length + 1, 10))) failed("one new alert while the inbox is open did not add exactly one row");
      const toastWith = `[...document.querySelectorAll('.toast')].find((t) => t.textContent.includes("app needs you"))`;
      if (!(await until(() => evaluate(`!!${toastWith}`), 10))) failed("a new alert while the inbox is open showed no toast");
      check((await evaluate(`[...document.querySelectorAll('.toast')].filter((t) => t.textContent.includes("app needs you")).length`)) === 1, "a new alert put more than one toast on the page");
      check((await count(`${modal} .activity-row`)) === entries.length + 1, "the new alert is listed more than once");
      await evaluate(`${toastWith}?.querySelector('.icon-btn')?.click()`);
      // the grouping survives a reload: the panel opens again on By agent with its sections
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the page did not come back for the grouping reload");
      await palette("activity");
      if (!(await until(async () => (await count(`${modal} .activity-group`)) >= 1, 6))) failed("after a reload the activity panel did not open on By agent, the grouping it kept");
      check((await evaluate(`localStorage.getItem("remuda.activity.group")`)) === '"agent"', "the grouping pref did not survive the reload");
    },
    expect: [`${modal} .activity-group-head`],
    close: async () => {
      FEED.entries = [];
      await setPref("activity.group", "time");
      await unmuteApp();
      await closeAll();
    },
  });
}

const sidebarOpen = async () => {
  if (pass.phone && !(await present(".sidebar.open"))) {
    await tap(".burger");
    if (!(await until(() => present(".sidebar.open"), 1.5))) await tap(".burger");
    if (!(await until(() => present(".sidebar.open"), 3))) throw new Error("the sidebar drawer did not open");
    await sleep(300);
  }
};
// tapUntil presses a button and, when what it opens is not there yet, once more: a phone's drawer still sliding in
// under load can take the first tap on its way
const tapUntil = async (selector, opened) => {
  await tap(selector);
  if (await until(() => present(opened), 2)) return;
  await tap(selector);
  await until(() => present(opened), 3);
};
// settingsSection picks a section of the open Settings: a column at a desk; on a phone back to the index first, then
// the section takes the screen
const settingsSection = async (id) => {
  const tab = `.settings-nav [data-section="${id}"]`;
  if (await present(".settings-back")) {
    await tap(".settings-back");
    if (!(await until(() => present('.settings-body[data-view="index"]'), 3))) failed("Back does not show the settings index");
  }
  await tap(tab);
  if (!(await until(() => evaluate(`!!document.querySelector(${JSON.stringify(`${tab}[aria-selected="true"]`)})`), 3))) failed(`Settings does not open its ${id} section`);
  if (pass.phone && !(await until(() => present('.settings-body[data-view="section"]'), 3))) failed(`Settings does not show the ${id} section on a phone`);
};
// setPref writes a pref the way another tab of the page would, so every hook of it reads it again at once
const setPref = (key, value) =>
  evaluate(`(() => { localStorage.setItem(${JSON.stringify(`remuda.${key}`)}, ${JSON.stringify(JSON.stringify(value))}); dispatchEvent(new StorageEvent("storage", { key: ${JSON.stringify(`remuda.${key}`)} })); })()`);
// installInputRecorder watches for anything that would type into an agent or a terminal while a screen navigates the
// queue: a non-GET request to a route that types or answers, or a terminal input frame; restoreInputRecorder puts
// fetch and WebSocket.send back and hands back what it saw
const installInputRecorder = () =>
  evaluate(`(() => {
    window.__input = [];
    window.__origFetch = window.fetch;
    window.__origSend = WebSocket.prototype.send;
    const watched = ["/api/submit", "/api/keys", "/api/question/answer", "/api/queue/", "/api/term/input"];
    window.fetch = function (...args) {
      const url = String(args[0]?.url ?? args[0] ?? "");
      const method = String(args[1]?.method ?? "GET").toUpperCase();
      if (method !== "GET" && watched.some((p) => url.includes(p))) window.__input.push(method + " " + url);
      return window.__origFetch.apply(this, args);
    };
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string") {
        try {
          if (JSON.parse(data)?.type === "input") window.__input.push("ws input");
        } catch {}
      }
      return window.__origSend.apply(this, arguments);
    };
    return true;
  })()`);
const restoreInputRecorder = () =>
  evaluate(`(() => {
    const sent = window.__input ?? [];
    if (window.__origFetch) window.fetch = window.__origFetch;
    if (window.__origSend) WebSocket.prototype.send = window.__origSend;
    delete window.__origFetch;
    delete window.__origSend;
    delete window.__input;
    return sent;
  })()`);
const folderHead = (name) => `[...document.querySelectorAll('.ws-folder-head')].find((h) => h.querySelector('.ws-folder-name')?.textContent === ${JSON.stringify(name)})`;
const firstCardOf = (folder) => `${folderHead(folder)}?.parentElement.querySelector('.ws-item')`;
const mark = async (expression, attr) => {
  const found = await evaluate(`(() => { document.querySelectorAll('[data-e2e]').forEach((e) => e.removeAttribute('data-e2e')); const el = ${expression}; if (!el) return false; el.setAttribute('data-e2e', ${JSON.stringify(attr)}); return true; })()`);
  if (!found) throw new Error(`no ${attr} on the screen`);
  return `[data-e2e="${attr}"]`;
};
// cardScreens are a workspace card's badges — the note, the plug, the pull request in its state's colour and the ones
// counted beside it — its hover card at a desk, its Details popover on a phone, and the Note dialog
async function cardScreens() {
  const card = (n) => `${folderHead("app")}?.parentElement.querySelectorAll('.ws-item')[${n}]`;
  await screen("card-badges", {
    open: async () => {
      await sidebarOpen();
      const badges = await evaluate(`(() => { const tail = ${card(0)}?.querySelector('.ws-tail'); return tail ? { note: !!tail.querySelector('.ws-note'), plug: !!tail.querySelector('.ws-ports'), pr: tail.querySelector('.ws-pr')?.className ?? "", num: tail.querySelector('.ws-pr-num')?.textContent ?? "", ready: !!tail.querySelector('.ws-pr-ready:not(.is-vacant)'), more: tail.querySelector('.ws-pr-more')?.textContent ?? "" } : null; })()`);
      if (!badges) throw new Error("the repository's card has no badges");
      check(badges.note && badges.plug, `the card shows no note or no plug: ${JSON.stringify(badges)}`);
      check(/tone-green/.test(badges.pr) && badges.num === "#16" && badges.ready, `the asking agent's request is not green and ready: ${JSON.stringify(badges)}`);
      check(badges.more === "+1", `the other request is not counted beside it: ${JSON.stringify(badges)}`);
      check(/tone-violet/.test(await evaluate(`${card(1)}?.querySelector('.ws-pr')?.className ?? ""`)), "the worktree's merged request is not violet");
    },
    expect: [".ws-tail .ws-pr"],
    close: async () => {},
  });
  if (!pass.phone)
    await screen("card-hover", {
      open: async () => {
        await sidebarOpen();
        const at = await centre(await mark(`${card(0)}?.querySelector('.ws-main')`, "hovered"));
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] - 20, y: at[1] });
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0] - 10, y: at[1] });
        if (!(await until(() => present(".hover-card .hc-note"), 4))) throw new Error("resting on the card opened no hover card");
        const sections = await evaluate(`[...document.querySelectorAll('.hover-card .hc-label')].length`);
        check(sections === 4, `the hover card has ${sections} sections, not the note, the requests, the issues and the ports`);
        check((await count(".hover-card .hc-port")) === 2, "the hover card lists no live ports");
        check(await evaluate(`document.querySelector('.hover-card .hc-note')?.textContent === ${JSON.stringify(NOTE_TEXT)}`), "the hover card's note is not the one kept");
        check(await present(".hover-card .hc-foot"), "the hover card says nothing of how fresh the requests are");
      },
      expect: [".hover-card .hc-item .pr-state"],
      close: async () => {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pass.width - 5, y: pass.height - 5 });
        if (!(await until(async () => !(await present(".hover-card")), 2))) failed("the hover card stays once the pointer left it");
      },
    });
  else
    await screen("card-details", {
      open: async () => {
        await sidebarOpen();
        await tap(await mark(`${card(0)}?.querySelector('.ws-menu-btn')`, "card-menu"));
        if (!(await until(() => present("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]"), 3))) throw new Error("the card's menu did not open");
        await tap("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]"); // Details, the first row on a touch screen
        if (!(await until(() => present(".hover-card .hc-note"), 4))) throw new Error("Details opened no popover");
      },
      expect: [".hover-card .hc-port", ".hover-card .hc-item"],
      close: async () => {
        await key("Escape", "Escape");
        if (!(await until(async () => !(await present(".hover-card")), 2))) failed("Esc left the Details popover open");
        await closeAll();
      },
    });
  await screen("note-dialog", {
    open: async () => {
      await palette("note");
      if (!(await until(() => present(".note-dialog textarea"), 4))) throw new Error("the palette's Note opened no dialog");
      check(await evaluate(`document.querySelector('.note-dialog textarea')?.value === ${JSON.stringify(NOTE_TEXT)}`), "the dialog does not hold the note kept");
    },
    expect: [".note-dialog .note-where", ".note-dialog .btn.primary"],
  });
}

// onAgents comes back to the Agents mode on the seeded agent's pane
// sceneScreens are the Scenes dialog with the seeded morning and evening, each one's form, and a run of each: what it
// will do first, then its outcome as the fake answers it
// repoScreens draws the Repositories place on every pass: this machine's e2e repository with two machines dressed in
// beside it (fakeRepos), a row's menu in the order its arrows suggest, Fetch all counting through a faked answer, and a
// push the secret check holds — every action answered in the browser, so nothing reaches a remote
async function repoScreens() {
  const openPlace = async () => {
    await palette("repos");
    // the rows of the first read stand in for the loading ones: this machine's e2e repository and GOG's dressed in
    const read = () => evaluate(`(() => { const names = [...document.querySelectorAll(".settings-dialog .repos-settings .repo-row:not(.is-loading) .repo-name")].map((el) => el.textContent); return names.includes("app") && names.includes("web"); })()`);
    if (!(await until(read, 15))) throw new Error("the Repositories place does not list this machine's repository and GOG's");
  };
  const row = async (name) => {
    const found = await evaluate(`(() => { const row = [...document.querySelectorAll(".repo-row")].find((r) => r.querySelector(".repo-name")?.textContent === ${JSON.stringify(name)}); row?.setAttribute("data-e2e", ${JSON.stringify(name)}); return !!row; })()`);
    if (!found) throw new Error(`no row ${name}`);
    // a second press closes a menu still opening, so each try waits for it
    for (let i = 0; i < 2 && !(await present(".menu .menu-item")); i++) {
      await tap(`.repo-row[data-e2e=${JSON.stringify(name)}]`);
      await until(() => present(".menu .menu-item"), 3);
    }
    if (!(await present(".menu .menu-item"))) throw new Error(`${name}'s menu did not open`);
  };
  const firstItem = () => evaluate(`document.querySelector(".menu .menu-item .menu-text")?.firstChild?.textContent ?? ""`);
  await screen("repos", {
    open: async () => {
      await openPlace();
      check((await count(".repo-row .repo-ahead")) >= 2 && (await count(".repo-row .repo-behind")) >= 2, "the rows say nothing of ↑ and ↓");
      check((await present(".repo-word.is-unpushed")) && (await present(".repo-word.is-local")) && (await present(".repo-word.is-gone")), "a branch on no remote, a repository with none or an upstream gone is not said");
      check(await present(".repos-machine-words.is-away"), "the machine away is not said so");
      const apps = await evaluate(`[...document.querySelectorAll(".repo-row .repo-name")].filter((el) => el.textContent === "app").length`);
      check(apps === 1, `the e2e repository and its worktree are listed ${apps} times, not once`);
      check(!(await present(".repo-word.is-error")), "a workspace's folder outside git is listed as a repository");
    },
    expect: [".settings-dialog .repos-settings .repos-machine-head", ".repo-dirty", ".repos-group-head"],
  });
  await screen("repos-menu", {
    open: async () => {
      await openPlace();
      await row("web");
      check((await firstItem()) === "Pull", `a row behind its upstream offers ${await firstItem()} first, not Pull`);
    },
    expect: [".menu .menu-item"],
  });
  await screen("repos-fetch-all", {
    open: async () => {
      await openPlace();
      repoFetches = 0;
      await tap(".settings-dialog .repos-settings .repos-fetch-all");
      if (!(await until(() => evaluate(`/\\d+\\/\\d+/.test(document.querySelector(".repos-fetch-all")?.textContent ?? "")`), 3))) failed("Fetch all shows no count while it runs");
    },
    expect: [".repos-fetch-all"],
    close: async () => {
      if (!(await until(() => present('[data-toast="notice"]'), 10))) failed("Fetch all said nothing once it ended");
      check(repoFetches === 6, `Fetch all fetched ${repoFetches} repositories, not the 6 with a remote (the five faked and the app, whose origin is a bare repository)`);
      check(await evaluate(`[...document.querySelectorAll('[data-toast="notice"]')].some((t) => t.textContent.includes("docs"))`), "the failed fetch is not named in the toast");
      // a failed fetch's toast is an error one and stays until put away; on a phone it lies across the rows the next
      // screens press, so it is dismissed as a person would
      await dismissNotice();
      await closeAll();
    },
  });
  await screen("repos-held-push", {
    open: async () => {
      await openPlace();
      await row("api");
      const pushed = await evaluate(`(() => { const item = [...document.querySelectorAll(".menu .menu-item")].find((i) => i.querySelector(".menu-text")?.firstChild?.textContent === "Push"); item?.setAttribute("data-e2e", "push"); return !!item; })()`);
      if (!pushed) throw new Error("api's menu has no Push");
      await tap('.menu .menu-item[data-e2e="push"]');
    },
    expect: [".modal.push-held .push-held-finding", ".modal.push-held .btn.danger"],
  });
}

// fakeRepos dresses the place's answer: this machine's real rows, then GOG with a row in every state and Pi away
const fakeRepo = (name, parent, extra = {}) => ({ path: `/home/me/${parent.slice(2)}/${name}`, name, parent, workspace: parent === "~/code", branch: "main", upstream: "origin/main", ahead: 0, behind: 0, dirty: 0, remote: true, fetched: iso(now - 3 * 3600e3), ...extra });
const FAKE_REPOS = [
  {
    id: "gog",
    label: "GOG",
    scan: { folder: "/home/me/code", depth: 3 },
    scan_where: "~/code",
    repos: [
      fakeRepo("api", "~/code", { ahead: 2, dirty: 3, staged: 1 }),
      fakeRepo("docs", "~/code", { ahead: 1, behind: 2 }),
      fakeRepo("web", "~/code", { behind: 4 }),
      fakeRepo("cli", "~/code/tools", { branch: "feature/flags", upstream: undefined }),
      fakeRepo("notes", "~/code/tools", { remote: false, upstream: undefined, fetched: undefined }),
      fakeRepo("scratch", "~/code/tools", { branch: "gone", upstream: "origin/gone", gone: true }),
    ],
  },
  { id: "pi", label: "Pi", away: "ssh: connect to host pi port 22: Operation timed out", repos: [] },
];
let repoFetches = 0;
async function dressRepos({ requestId, responseStatusCode, responseHeaders = [] }) {
  const reply = await send("Fetch.getResponseBody", { requestId });
  if (responseStatusCode !== 200 || !reply.result) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const listed = JSON.parse(reply.result.base64Encoded ? Buffer.from(reply.result.body, "base64").toString("utf8") : reply.result.body);
  listed.machines = [...(listed.machines ?? []).filter((m) => !FAKE_REPOS.some((fake) => fake.id === m.id)), ...FAKE_REPOS];
  const headers = responseHeaders.filter((h) => !/^(etag|content-length|content-encoding)$/i.test(h.name));
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: headers, body: Buffer.from(JSON.stringify(listed)).toString("base64") });
}
// fakeRepoAction answers a fetch (slowly, so Fetch all's count shows; docs failing), a pull and a push the secret check holds
async function fakeRepoAction({ requestId, request }) {
  const action = new URL(request.url).pathname.split("/").pop();
  const { dir = "" } = JSON.parse(request.postData ?? "{}");
  const repo = FAKE_REPOS.flatMap((m) => m.repos).find((r) => r.path === dir);
  let body = { scan: null };
  if (action === "fetch") {
    repoFetches++;
    await sleep(2500);
    body = repo?.name === "docs" ? { action, state: "failed", remote: "origin", output: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" } : { action, state: "done", remote: "origin", repo: { ...repo, fetched: iso(Date.now()) } };
  } else if (action === "pull") body = { action, state: "done", remote: "origin", count: repo?.behind ?? 0, repo: { ...repo, behind: 0 } };
  else if (action === "push") body = { action, state: "held", reason: "secrets", remote: "origin", branch: repo?.branch, scan: { findings: [{ file: "deploy.go", line: 3, rule: "aws-access-key", excerpt: 'const deployKey = "AKIA••••••••"', commit: "0b6fea3" }], files: 1, commits: 1, push: true, at: iso(now) } };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

async function sceneScreens() {
  // a long line of a scene's words is cut at its column, never pushing the dialog into a sideways scroll
  const flat = async () => check(await evaluate(`[...document.querySelectorAll(".modal")].every((m) => m.scrollWidth <= m.clientWidth + 1)`), "the dialog scrolls sideways");
  const openScenes = async () => {
    await palette("scenes");
    if (!(await until(async () => (await count(".modal .scene-row")) === 2, 10))) failed(`the scenes dialog lists ${await count(".modal .scene-row")} scenes, not 2`);
    await flat();
  };
  await screen("scenes", { open: openScenes, expect: [".modal .scene-row"] });
  await screen("scene-morning", {
    open: async () => {
      await openScenes();
      await tap(".modal .scene-row:nth-child(1) > .btn:nth-of-type(2)");
      check((await count(".modal .scene-step")) === 1, "the morning's second step is not listed under its open first one");
      await flat();
    },
    expect: [".modal .scene-form", ".modal .scene-step-form", ".modal .scene-layout"],
  });
  await screen("scene-evening", {
    open: async () => {
      await openScenes();
      await tap(".modal .scene-row:nth-child(2) > .btn:nth-of-type(2)");
      await flat();
    },
    expect: [".modal .scene-tidy", ".modal .scene-check .scene-number"],
  });
  await screen("scene-run-morning", {
    open: async () => {
      await palette(`scene:${morningScene}`);
      if (!(await until(async () => (await count(".modal .scene-picks .pick-row")) === 2, 10))) failed("the morning's run does not list its two steps");
      await flat();
    },
    expect: [".modal .scene-picks", ".modal .modal-actions .btn.primary"],
  });
  await screen("scene-run-morning-outcome", {
    open: async () => {
      await palette(`scene:${morningScene}`);
      await until(async () => (await count(".modal .scene-picks .pick-row")) === 2, 10);
      await tap(".modal .modal-actions .btn.primary");
      if (!(await until(async () => (await count(".modal .scene-outcome.is-ok")) === 1 && (await count(".modal .scene-outcome.is-bad")) === 1, 10))) failed("the morning's outcome is not one started and one refused");
      await flat();
    },
    expect: [".modal .scene-outcomes", ".modal .scene-outcome .btn"],
  });
  await screen("scene-run-evening", {
    open: async () => {
      await palette(`scene:${eveningScene}`);
      if (!(await until(async () => (await count(".modal .scene-picks .pick-row")) === 4, 10))) failed("the evening's plan does not list its four actions");
      await flat();
    },
    expect: [".modal .scene-picks", ".modal .notice"],
  });
  await screen("scene-run-evening-outcome", {
    open: async () => {
      await palette(`scene:${eveningScene}`);
      await until(async () => (await count(".modal .scene-picks .pick-row")) === 4, 10);
      await tap(".modal .modal-actions .btn.primary");
      if (!(await until(async () => (await count(".modal .scene-outcome")) === 4, 10))) failed("the evening's outcome does not list its four actions");
      await flat();
    },
    expect: [".modal .scene-outcome.is-ok", ".modal .scene-outcome.is-bad", ".modal .scene-outcome.is-quiet"],
  });
}

// issueScreens draws the GitHub issues panel on fakeIssues' answers: the table with its filters, a row's status menu,
// one issue's timeline, the comment box's preview, and Start opening the New worktree dialog on the issue
async function issueScreens() {
  const rows = ".issues-panel .issue-row[data-issue]";
  const openIssues = async () => {
    await palette("issues");
    if (!(await until(async () => (await count(rows)) === 25, 10))) failed(`the issues panel lists ${await count(rows)} rows, not a page of 25`);
  };
  const openIssue = async (number) => {
    await openIssues();
    await tap(`.issues-panel .issue-row[data-issue="${number}"] .issue-title`);
    if (!(await until(() => present(".issues-panel .issue-viewer .issue-card"), 6))) failed(`issue #${number} did not open`);
  };
  await screen("issues", {
    open: async () => {
      await openIssues();
      check(await evaluate(`document.querySelector(".issues-panel .issue-crumb.is-last")?.textContent === "acme/widgets"`), "the breadcrumb does not name acme/widgets");
      check(await present('.issues-panel .issue-row[data-issue="41"] .btn.primary.issue-go'), "the issue the worktree's branch is linked to offers no Open");
      check(await present('.issues-panel .issue-row[data-issue="40"] .btn.issue-go:not(.primary)'), "an issue no workspace works on offers no Start");
      check(await present(".issues-panel .issue-row .issue-label"), "no label is drawn");
      check(await present(".issues-panel .issue-pager"), "thirty-two open issues have no second page");
    },
    expect: [rows, ".issues-panel .issue-search input", ".issues-panel .issue-repo-btn"],
  });
  await screen("issues-repos", {
    open: async () => {
      await openIssues();
      await tap(".issues-panel .issue-repo-btn");
      if (!(await until(async () => (await count(".popover.issue-repos .issue-repos-row")) === 2, 4))) failed(`the repository picker offers ${await count(".popover.issue-repos .issue-repos-row")} rows, not Follow the pane and acme/widgets`);
    },
    expect: [".popover.issue-repos input", ".popover.issue-repos .issue-repos-heading"],
  });
  await screen("issues-filters", {
    open: async () => {
      await openIssues();
      await tap(".issues-panel .issue-chips .btn:nth-child(2)");
      if (!(await until(() => evaluate(`document.querySelector(".issues-panel .issue-search input")?.value === "is:issue is:open assignee:@me"`), 4))) failed("Assigned to me did not write assignee:@me into the search");
      if (!(await until(async () => (await count(rows)) === 8, 6))) failed(`Assigned to me lists ${await count(rows)} issues, not 8`);
      await tap(".issues-panel .issue-filters");
    },
    expect: ["[role=menu].menu .menu-item.checked", "[role=menu].menu .menu-heading"],
  });
  await screen("issues-status-menu", {
    open: async () => {
      await openIssues();
      await tap('.issues-panel .issue-row[data-issue="40"] .issue-state-btn');
      if (!(await until(async () => (await count("[role=menu].menu .menu-item")) === 2, 3))) failed("an open issue's status menu does not offer the two closes");
    },
    expect: ["[role=menu].menu"],
  });
  await screen("issues-viewer", {
    open: async () => {
      await openIssue(41);
      check((await count(".issues-panel .issue-event")) === 7, `the timeline draws ${await count(".issues-panel .issue-event")} events, not 7`);
      check((await count(".issues-panel .issue-card")) === 3, `the timeline draws ${await count(".issues-panel .issue-card")} cards, not the issue and its two comments`);
      check(await present(".issues-panel .issue-viewer-sub .issue-state.is-filled"), "the issue's state is no filled pill");
      check(await present(".issues-panel .issue-side .issue-label"), "the right column has no labels");
      check(await present(".issues-panel .issue-event-line s"), "the rename shows no old title struck through");
    },
    expect: [".issues-panel .issue-timeline", ".issues-panel .issue-composer", ".issues-panel .issue-side"],
  });
  await screen("issues-preview", {
    open: async () => {
      await openIssue(41);
      await evaluate(`document.querySelector(".issues-panel .issue-composer-text")?.focus()`);
      await send("Input.insertText", { text: "Fixed in #43, **thanks**." });
      await tap(".issues-panel .issue-composer-tabs button:nth-child(2)");
      if (!(await until(() => present(".issues-panel .issue-composer-preview .md a"), 4))) failed("the preview does not draw the comment's Markdown with #43 as a link");
    },
    expect: [".issues-panel .issue-composer-preview strong"],
  });
  await screen("issues-start", {
    open: async () => {
      await openIssues();
      await tap('.issues-panel .issue-row[data-issue="40"] .issue-go');
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".modal input")].some((i) => i.value === "dev/feat/40")`), 4))) failed("Start did not open the New worktree dialog on the issue's branch");
      check(await evaluate(`[...document.querySelectorAll(".modal textarea")].some((t) => t.value.startsWith("You are being given background only."))`), "the agent's first prompt is not the issue as background only");
    },
    expect: [".modal"],
  });
  check(issueWrites === 0, `the issue screens wrote ${issueWrites} times to GitHub`);
}

const onAgents = async () => {
  if (await present(".pane-area .pane-body")) return;
  await palette("mode:herdr");
  if (!(await until(() => present(".pane-area .pane-body"), 6))) throw new Error("the Agents mode did not come back");
};

// ---- the Changes lens on the repository's real work ----

const check = (ok, problem) => ok || failed(problem);
// probeTargets checks what a finger hits on each shown, enabled control a selector names: the w×h box centred on the
// control's centre ("own" is its width less a pixel each side), sampled at its four edge midpoints (1 px in), four
// diagonal points a quarter of the way from the centre and its centre — corners stay off the sample set since a rounded
// control's corners take no pointer — must hit the control itself; a control whose centre another element covers, or
// whose box its own scroller clips, is skipped (the containment checks speak for it); with scroll each control is
// brought into view first
async function probeTargets(selector, w, h, scroll = false) {
  return evaluate(`(() => {
    const W = innerWidth, H = innerHeight, problems = [];
    const name = (el) => {
      const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
      const label = el.getAttribute("aria-label") || (el.innerText || "").trim().split("\\n")[0].slice(0, 40);
      return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (label ? " «" + label + "»" : "");
    };
    const shown = (el) => {
      if (!el.isConnected || el.disabled || el.closest("[hidden], [inert]")) return false;
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
      ${scroll ? 'el.scrollIntoView({ block: "center", inline: "nearest" });' : ""}
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx < 0 || cx > W || cy < 0 || cy > H) continue;
      const at = (x, y) => (x < 0 || x > W || y < 0 || y > H ? null : document.elementFromPoint(x, y));
      const sees = (hit) => !!hit && (hit === el || el.contains(hit));
      if (!sees(at(cx, cy))) continue;
      const bw = ${JSON.stringify(w)} === "own" ? Math.max(0, r.width - 2) : ${JSON.stringify(w)};
      const bh = ${JSON.stringify(h)};
      // the box has to be in view: cut by its own scroller (a list scrolled past it) it is not judged, cut by the screen it fails
      let l = -Infinity, t = -Infinity, rr = Infinity, bb = Infinity;
      for (let a = el.parentElement; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const q = a.getBoundingClientRect();
        const margin = s.overflowX === "clip" || s.overflowY === "clip" ? Math.max(0, parseFloat(s.overflowClipMargin) || 0) : 0;
        l = Math.max(l, q.left + a.clientLeft - margin); t = Math.max(t, q.top + a.clientTop - margin);
        rr = Math.min(rr, q.left + a.clientLeft + a.clientWidth + margin); bb = Math.min(bb, q.top + a.clientTop + a.clientHeight + margin);
      }
      const x0 = cx - bw / 2, x1 = cx + bw / 2, y0 = cy - bh / 2, y1 = cy + bh / 2;
      if (x0 < l - 1 || x1 > rr + 1 || y0 < t - 1 || y1 > bb + 1) continue;
      const points = [[cx, cy], [x0 + 1, cy], [x1 - 1, cy], [cx, y0 + 1], [cx, y1 - 1], [cx - bw / 4, cy - bh / 4], [cx + bw / 4, cy - bh / 4], [cx - bw / 4, cy + bh / 4], [cx + bw / 4, cy + bh / 4]];
      let bad = false;
      for (const [x, y] of points) {
        if (bad) break;
        const hit = at(x, y);
        if (sees(hit)) continue;
        problems.push(name(el) + " takes no " + Math.round(bw) + "×" + bh + " to a finger: sample at " + Math.round(x) + "," + Math.round(y) + " " + (hit ? "hits " + name(hit) : "is outside the screen"));
        bad = true;
      }
    }
    return problems;
  })()`);
}
const count = (selector) => evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
const LENS = ".lens-pane:not([hidden]) .review";
// the Changes lens: the list stands in the nav column on a wide lens and in the head's picker (a portal under the
// body, so outside the lens's own element) on a narrow one; the selected file's diff is in the detail beside it
const narrowLens = () => present(`${LENS}.is-narrow`);
const listShown = async () => {
  if (!(await narrowLens())) return;
  if (await present(".review-picker")) return;
  await menuClose();
  await tap(`${LENS} .review-picker-pick`);
  if (!(await until(() => present(".review-picker"), 4))) throw new Error("the file picker did not open");
};
const listHidden = async () => {
  if (!(await present(".review-picker"))) return;
  await key("Escape", "Escape");
  if (!(await until(async () => !(await present(".review-picker")), 3))) failed("Esc did not close the file picker");
};
const listBox = async () => ((await present(`${LENS} .review-nav`)) ? `${LENS} .review-nav` : ".review-picker");
const fileRow = async (path) => {
  await listShown();
  const box = await listBox();
  return `[...document.querySelectorAll(${JSON.stringify(`${box} .review-file`)})].find((f) => f.querySelector('.review-path')?.textContent === ${JSON.stringify(path)})`;
};
// fileHeadAt marks a file's row head in the list and answers its selector, opening the narrow lens's picker first
const fileHeadAt = async (path, attr = `file-${path}`) => mark(`${await fileRow(path)}?.querySelector('.review-file-head')`, attr);
// pick chooses a file: a row click, the picker closing on a narrow lens, its diff read into the detail
const pick = async (path) => tap(await fileHeadAt(path, `pick-${path}`));
const shownPaths = async () => {
  await listShown();
  return evaluate(`[...document.querySelectorAll(${JSON.stringify(`${await listBox()} .review-file`)})].map((f) => f.querySelector('.review-path')?.textContent).sort()`);
};
const diffRows = () => count(`${LENS} .review-detail .review-diff .fv-line:not(.hunk)`);
// the head's ··· menu: its rows by their data-item, opened, read and closed without picking
const changesMenuOpen = () => present('.menu .menu-item[data-item="look-again"]');
const menuOpen = async () => {
  if (await changesMenuOpen()) return;
  if (await present(".review-picker")) await listHidden();
  for (let attempt = 0; attempt < 3; attempt++) {
    await tap(`${LENS} .review-more`);
    if (await until(changesMenuOpen, 2.5)) {
      await sleep(200); // the menu's grow settles before a row is pressed
      return;
    }
    if (await present(".menu .menu-item")) await menuClose();
    await sleep(150);
  }
  throw new Error(`the Changes menu did not open: ${JSON.stringify(await menuItems())}`);
};
const menuClose = async () => {
  if (!(await present(".menu .menu-item"))) return;
  await key("Escape", "Escape");
  await until(async () => !(await present(".menu .menu-item")), 3);
};
const menuItems = () => evaluate(`[...document.querySelectorAll('.menu .menu-item')].map((item) => item.dataset.item ?? "")`);
const menuChoice = async (id) => {
  await menuOpen();
  const item = `.menu .menu-item[data-item="${id}"]`;
  if (!(await until(() => present(item), 3))) {
    const state = await evaluate(`({ items: [...document.querySelectorAll('.menu .menu-item')].map((i) => i.dataset.item ?? ''), menus: [...document.querySelectorAll('.menu')].map((m) => { const r = m.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }), active: document.activeElement ? document.activeElement.tagName + '.' + String(document.activeElement.className) : null })`);
    throw new Error(`the Changes menu has no ${id}: ${JSON.stringify(state)}`);
  }
  const info = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(item)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    const menu = el.closest(".menu");
    const name = (n) => (n ? n.tagName.toLowerCase() + (typeof n.className === "string" && n.className ? "." + n.className.trim().split(/\\s+/).join(".") : "") : null);
    return { at: [Math.round(x), Math.round(y)], box: [Math.round(r.top), Math.round(r.bottom)], disabled: el.getAttribute("aria-disabled"), hit: name(hit), inEl: !!hit && (el === hit || el.contains(hit)), menu: menu ? [Math.round(menu.getBoundingClientRect().top), Math.round(menu.getBoundingClientRect().bottom), menu.scrollTop, menu.scrollHeight, menu.clientHeight] : null };
  })()`);
  await tap(item);
  const closed = await until(async () => !(await present(".menu .menu-item")), 3);
  if (!closed) failed(`the ${id} row did not take the press: ${JSON.stringify(info)}`);
  await sleep(80);
};
const menuChecked = async (id) => {
  await menuOpen();
  const state = await evaluate(`document.querySelector('.menu .menu-item[data-item="${id}"]')?.getAttribute("aria-checked") ?? null`);
  await menuClose();
  return state;
};
// chooseScope switches what the lens compares: the head's scope menu on a wide lens, the ··· menu on a narrow one
const chooseScope = async (which) => {
  if (await narrowLens()) return menuChoice(which);
  await tap(`${LENS} .review-scope-pick`);
  const item = `.menu .menu-item[data-item="${which}"]`;
  if (!(await until(() => present(item), 3))) throw new Error(`the scope menu has no ${which}`);
  await sleep(200);
  await tap(item);
  await sleep(120);
};
// inView says the element's whole rect is inside the window and, unless winOnly, inside the detail's box — by rects,
// never scrolling
let viewNote = "";
const inView = async (expression, attr, winOnly = false) => {
  const sel = await mark(expression, attr);
  const out = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return { ok: false, text: "no element" };
    const r = el.getBoundingClientRect();
    const b = document.querySelector(${JSON.stringify(`${LENS} .review-detail`)})?.getBoundingClientRect();
    const inWindow = r.width > 0 && r.height > 0 && r.top >= -0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5;
    const inBox = !b || (r.top >= b.top - 0.5 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5 && r.bottom <= b.bottom + 0.5);
    const text = JSON.stringify({ rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], box: b ? [Math.round(b.top), Math.round(b.bottom)] : null, win: [innerWidth, innerHeight] });
    return { ok: inWindow && (${winOnly} || inBox), text };
  })()`);
  viewNote = out.text;
  return out.ok;
};
// resizeTo is a phone's viewport shrinking or turning: the lens re-measures on its own, and a lens under SHORT_BELOW
// of its own height wears .is-short
const resizeTo = async (w, h) => {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
  const ready = await until(() => evaluate(`(() => { if (Math.abs(innerWidth - ${w}) > 1 || Math.abs(innerHeight - ${h}) > 1) return false; const l = document.querySelector(${JSON.stringify(LENS)}); if (!l) return false; const r = l.getBoundingClientRect(); return l.classList.contains("is-short") === (r.height > 0 && r.height < 340); })()`), 6);
  if (!ready) failed(`the lens did not re-measure at ${w} × ${h}`);
  await sleep(250);
};
// pairShown says the picked file's first removed and added lines are whole in the detail's view, below the risk strip
// and above the draft foot
const pairShown = async (label) => {
  const del = await inView(`document.querySelector('${LENS} .review-detail .review-diff .fv-line.del')`, `${label}-del`);
  check(del, `the first removed line is not wholly inside the detail's view: ${viewNote}`);
  const add = await inView(`document.querySelector('${LENS} .review-detail .review-diff .fv-line.add')`, `${label}-add`);
  check(add, `the first added line is not wholly inside the detail's view: ${viewNote}`);
  const bounds = await evaluate(`(() => {
    const l = document.querySelector(${JSON.stringify(LENS)});
    const detail = l?.querySelector(".review-detail");
    const d = detail?.querySelector(".review-diff .fv-line.del");
    const a = detail?.querySelector(".review-diff .fv-line.add");
    const risks = l?.querySelector(".review-risks");
    const foot = l?.querySelector(".review-draft-bar");
    if (!d || !a || !risks) return null;
    const strip = risks.getBoundingClientRect().bottom, floor = foot ? foot.getBoundingClientRect().top : innerHeight;
    const db = d.getBoundingClientRect(), ab = a.getBoundingClientRect();
    return { ok: db.top >= strip - 0.5 && db.bottom <= floor + 0.5 && ab.top >= strip - 0.5 && ab.bottom <= floor + 0.5, text: JSON.stringify({ strip: Math.round(strip), foot: Math.round(floor), del: [Math.round(db.top), Math.round(db.bottom)], add: [Math.round(ab.top), Math.round(ab.bottom)] }) };
  })()`);
  check(!!bounds?.ok, `the first pair is not between the risk strip and the foot: ${bounds?.text ?? "no pair"}`);
};
// secretShown says the possible-secret warning is whole in the window
const secretShown = async (label) => {
  const ok = await inView(`document.querySelector('${LENS} .review-secret')`, `${label}-secret`, true);
  check(ok, `the possible-secret warning is not wholly inside the window: ${viewNote}`);
};
// pageStill says the document has not scrolled and overflows neither way
const pageStill = () => evaluate(`(() => { const doc = document.scrollingElement; return !!doc && doc.scrollTop === 0 && doc.scrollLeft === 0 && doc.scrollWidth <= innerWidth && doc.scrollHeight <= innerHeight; })()`);
// focusOutside says the focus is not in the detail (a pick leaves it where it was)
const focusOutside = () => evaluate(`!document.activeElement?.closest?.(".review-detail")`);
// noToken says the lens never shows the token the fixture's settings file carries
const noToken = () => evaluate(`!document.querySelector(${JSON.stringify(LENS)})?.innerText.includes(${JSON.stringify(shuffledKey(40))})`);
// rowTag reads what a file's row says in a tag (opening a narrow lens's picker for the moment, then closing it)
const rowTag = async (path, cls) => {
  const row = await fileRow(path);
  const text = await evaluate(`(${row})?.querySelector(${JSON.stringify(cls)})?.textContent?.trim() ?? ""`);
  await listHidden();
  return text;
};
// the Viewed count of the foot's progress: 4 is the fixture's whole work
const viewedWords = (n) => (pass.lang === "ru" ? `Просмотрено ${n} из 4` : `Viewed ${n} of 4`);

// SWEEP_THEMES are the twenty-two flavours the code sweep walks; the page's stylesheet must declare each of them
const SWEEP_THEMES = {
  dark: ["frappe", "macchiato", "mocha", "dracula", "nord", "gruvbox-dark", "tokyo-night", "rose-pine", "one-dark", "kanagawa", "graphite"],
  light: ["daylight", "latte", "solarized-light", "gruvbox-light", "rose-pine-dawn", "tokyo-night-day", "github-light", "one-light", "everforest-light", "ayu-light", "flexoki-light"],
};
// SWEEP_SHOTS are the flavours the sweep keeps a screenshot of, in all three views
const SWEEP_SHOTS = ["graphite", "daylight", "latte", "frappe", "nord", "tokyo-night", "github-light", "rose-pine-dawn"];

// codeContrastSweep is the browser evidence for the code inks and the lifted rows of lib/legible.ts: the source column
// of src/app.go — two columns, one column and the file viewer's File tab — measured in every one of the twenty-two
// themes, the readings written as JSON and the seven named themes shot in all three views. The first desk pass alone
// runs it; the pass's own prefs and view are put back afterwards
async function codeContrastSweep() {
  where = `${pass.name} › code-contrast`;
  consoleErrors = [];
  const began = Date.now();
  try {
    const declared = await evaluate(`(() => {
      const ids = new Set();
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch { continue; }
        for (const rule of rules) for (const match of (rule.selectorText ?? "").matchAll(/:root\\[data-flavor="([a-z0-9-]+)"\\]/g)) ids.add(match[1]);
      }
      return [...ids].sort();
    })()`);
    const want = [...SWEEP_THEMES.dark, ...SWEEP_THEMES.light].sort();
    if (JSON.stringify(declared) !== JSON.stringify(want)) failed(`the stylesheet declares the flavours ${declared.join(", ")}, not ${want.join(", ")}`);
    const read = `(k) => localStorage.getItem("remuda." + k)`;
    const before = await evaluate(`(() => { const read = ${read}; return { theme: read("theme"), dark: read("theme.dark"), light: read("theme.light"), split: read("review.split") }; })()`);
    const restore = (key, raw) =>
      evaluate(`(() => { if (${JSON.stringify(raw)} === null) localStorage.removeItem("remuda." + ${JSON.stringify(key)}); else localStorage.setItem("remuda." + ${JSON.stringify(key)}, ${JSON.stringify(raw)}); dispatchEvent(new StorageEvent("storage", { key: "remuda." + ${JSON.stringify(key)} })); })()`);
    const dressed = (flavor) =>
      until(() => evaluate(`document.documentElement.dataset.flavor === ${JSON.stringify(flavor)} && (document.getElementById("remuda-legible")?.textContent ?? "").includes(${JSON.stringify(`data-flavor="${flavor}"`)})`), 4);
    const wear = async (flavor) => {
      const side = SWEEP_THEMES.dark.includes(flavor) ? "dark" : "light";
      await setPref("theme", side);
      await setPref(side === "dark" ? "theme.dark" : "theme.light", flavor);
      if (!(await dressed(flavor))) failed(`${flavor} never dressed the page`);
      await evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
    };
    const path = () => evaluate(`document.querySelector(${JSON.stringify(`${LENS} .review-detail-path`)})?.textContent ?? ""`);
    if (!(await until(() => present(`${LENS} .review-detail .review-diff`), 6))) throw new Error("the Changes lens shows no diff");
    if (!(await path()).includes("src/app.go")) throw new Error(`the sweep expects src/app.go selected, not ${await path()}`);
    const report = [];
    const sweep = async (view, ready) => {
      if (!(await ready())) failed(`the ${view} view never came up`);
      for (const ids of Object.values(SWEEP_THEMES)) {
        for (const flavor of ids) {
          await wear(flavor);
          const { problems, readings } = await evaluate(CODE);
          for (const problem of problems) failed(`${view}: ${problem}`);
          for (const reading of readings) report.push({ flavor: reading.flavor, view, role: reading.role, row: reading.row, changed: reading.changed, fg: reading.fg, bg: reading.bg, ratio: Math.round(reading.ratio * 1000) / 1000 });
          if (!SWEEP_SHOTS.includes(flavor)) continue;
          const shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
          writeFileSync(`${out}/display/${pass.name}-code-${flavor}-${view}.jpg`, Buffer.from(shot.result.data, "base64"));
        }
      }
    };
    const two = () => until(() => evaluate(`!!document.querySelector('${LENS} .review-detail .review-diff.columns')`), 4);
    const one = () =>
      until(() => evaluate(`(() => { const diff = document.querySelector('${LENS} .review-detail .review-diff'); return !!diff && !diff.classList.contains("columns"); })()`), 4);
    await setPref("review.split", true);
    await sweep("columns", two);
    await setPref("review.split", false);
    await sweep("one-column", one);
    await tap(`${LENS} .review-detail-head .review-open`);
    await sweep("file", () => until(() => present(".fv .fv-gutter .fv-line.is-changed"), 6));
    await key("Escape", "Escape");
    if (!(await until(async () => !(await present(".fv")), 3))) failed("Esc did not close the file viewer");
    await restore("review.split", before.split);
    await restore("theme.dark", before.dark);
    await restore("theme.light", before.light);
    await restore("theme", before.theme);
    const own = pass.look["theme.dark"] ?? pass.look["theme.light"];
    if (!(await dressed(own))) failed(`the pass's theme ${own} did not come back after the sweep`);
    writeFileSync(`${out}/display/code-contrast-${pass.name}.json`, JSON.stringify(report, null, 2));
  } catch (error) {
    failed(error.message);
  }
  for (const error of consoleErrors) failed(`console error: ${error.slice(0, 300)}`);
  const mine = failures.filter((f) => f.startsWith(where + ":"));
  say(`${where} (${((Date.now() - began) / 1000).toFixed(1)} s)${mine.length ? ` — FAILED\n${mine.map((f) => `    ${f.slice(where.length + 2)}`).join("\n")}` : ""}`);
}

// FOCUS_SIZES are the three desk screens REM-70 checks the quiet Chat and Changes at
const FOCUS_SIZES = [[1280, 720], [1440, 900], [1920, 1080]];
const setDesktop = async (w, h) => {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(450);
};

// chatFocusScreens holds the chat at the three desk sizes: one head per answer on one row, no foot or action row,
// no figures on the live turn, the retry said once, paths relative to the folder, the ⋯ menu by keyboard, visible
// without hover, open across two polls without a remount, skipped by find, and still under reduced motion
async function chatFocusScreens() {
  promptsChat = true;
  for (const [w, h] of FOCUS_SIZES) {
    await screen(`chat-focus-${w}x${h}`, {
      open: async () => {
        await setDesktop(w, h);
        if (!(await present(".lens-pane:not([hidden]) .chat-log"))) await palette("lens:chat");
        if (!(await until(() => present('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"]'), 15))) throw new Error("the finished answer is not on screen");
        if (!(await until(() => present('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p2a"] .tool-spin'), 10))) failed("the live turn draws no running call");
        await fitCheck(w);
        // the reading column: at most 880 px wide and centred in the log
        const column = await evaluate(`(() => {
          const log = document.querySelector(".lens-pane:not([hidden]) .chat-log");
          const turn = log?.querySelector('.turn[data-ids~="e2e-p1a"]');
          if (!log || !turn) return null;
          const s = getComputedStyle(log), r = turn.getBoundingClientRect(), b = log.getBoundingClientRect();
          const left = b.left + parseFloat(s.paddingLeft);
          const right = b.left + log.clientWidth - parseFloat(s.paddingRight);
          return { width: r.width, centre: (r.left + r.right) / 2, contentCentre: (left + right) / 2 };
        })()`);
        check(!!column && column.width <= 881, `the reading column is ${column?.width} px wide, not at most 880`);
        check(!!column && Math.abs(column.centre - column.contentCentre) <= 2, `the reading column is off centre: ${JSON.stringify(column)}`);
        say(`${pass.name} › chat-focus-${w}x${h}: reading column ${Math.round(column?.width ?? 0)} px`);
        if (!(await present('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"] > .turn-head'))) {
          failed("the finished answer draws no head (the pages before REM-70 show the foot)");
          return;
        }
        // one head per answer, its parts on one row; nothing of the old foot or action row
        const heads = await evaluate(`(() => {
          const turns = [...document.querySelectorAll(".lens-pane:not([hidden]) .chat-log .turn-assistant")];
          return turns.map((turn) => {
            const found = [...turn.children].filter((kid) => kid.classList.contains("turn-head"));
            const head = found[0];
            if (!head) return { heads: 0 };
            const kids = [...head.children].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
            const mids = kids.map((k) => { const r = k.getBoundingClientRect(); return r.top + r.height / 2; });
            return { heads: found.length, kids: kids.length, spread: kids.length ? Math.max(...mids) - Math.min(...mids) : 99 };
          });
        })()`);
        check(heads.length >= 2 && heads.every((x) => x.heads === 1), `an answer does not have one head: ${JSON.stringify(heads)}`);
        check(heads.every((x) => x.kids > 0 && x.spread <= 2), `a head's parts do not stand on one row: ${JSON.stringify(heads)}`);
        check((await count(".lens-pane:not([hidden]) .turn-spent, .lens-pane:not([hidden]) .turn-actions, .lens-pane:not([hidden]) .turn-forward, .lens-pane:not([hidden]) .turn-undo")) === 0, "an old foot or action row is still drawn");
        // the finished answer: vendor mark and name, its figures; the live one: no figures, the progress line's ↓
        const finished = await evaluate(`(() => {
          const turn = document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"]');
          const head = turn?.querySelector(":scope > .turn-head");
          return { speaker: head?.querySelector(".turn-speaker")?.textContent ?? "", logo: !!head?.querySelector(".radar-logo"), meta: head?.querySelector(".turn-meta")?.textContent ?? "", wrong: head?.querySelector(".turn-wrong")?.textContent ?? "" };
        })()`);
        const figures = pass.lang === "ru" ? "4 мин 12 с · ↓ 9.1k · 38k токенов · $0.42" : "4 min 12 s · ↓ 9.1k · 38k tokens · $0.42";
        check(finished.speaker === "Claude Code" && finished.logo, `the finished answer's head reads ${JSON.stringify(finished.speaker)} with logo ${finished.logo}`);
        check(finished.meta === figures, `the finished answer's figures read ${JSON.stringify(finished.meta)}, not ${JSON.stringify(figures)}`);
        check(finished.wrong === "", `a turn whose failure was fixed on retry shows red words: ${JSON.stringify(finished.wrong)}`);
        const live = await evaluate(`(() => {
          const turn = document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p2a"]');
          return { meta: !!turn?.querySelector(":scope > .turn-head .turn-meta"), progress: document.querySelector(".lens-pane:not([hidden]) .chat-progress")?.textContent ?? "" };
        })()`);
        check(!live.meta, "the live turn's head shows figures");
        check(live.progress.includes("↓"), `the progress line carries no ↓: ${JSON.stringify(live.progress)}`);
        // the retry outcome is said once: the fold's summary
        const fixed = await evaluate(`(() => {
          const turn = document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"]');
          const words = ${JSON.stringify(pass.lang === "ru" ? "исправлен" : "fixed on retry")};
          const hits = [...(turn?.querySelectorAll("*") ?? [])].filter((el) => (el.textContent ?? "").includes(words) && ![...el.children].some((kid) => (kid.textContent ?? "").includes(words)));
          const fold = turn?.querySelector(".tool-fold .tool-recovered");
          return { count: hits.length, fold: !!fold && hits.length === 1 && hits[0] === fold, tag: turn?.querySelectorAll(".tool-fixed").length ?? -1, classes: hits.map((el) => el.className) };
        })()`);
        check(fixed.count === 1 && fixed.fold && fixed.tag === 0, `the retry outcome is not said once, in the fold: ${JSON.stringify(fixed)}`);
        // tool paths relative to the pane's folder; the full path stays the title
        const read = await evaluate(`(() => {
          const turn = document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p2a"]');
          const button = turn?.querySelector(".tool-call button.tool-target");
          return button ? { text: button.textContent, title: button.getAttribute("title") ?? "" } : null;
        })()`);
        const full = (read?.title ?? "").split("\n")[0];
        check(read?.text === "README.md", `the live turn's Read line reads ${JSON.stringify(read?.text)}, not README.md`);
        check(full.startsWith("/") && full.endsWith("/README.md"), `the Read line's title does not hold the full path: ${JSON.stringify(read?.title)}`);
        // the answer's ⋯: by the keyboard, in words, its pin a checkbox, Esc returning the focus
        const more = await mark(`document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"] > .turn-head .turn-more')`, "turn-more");
        await evaluate(`document.querySelector(${JSON.stringify(more)})?.focus()`);
        check(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(more)})`), "the answer's ⋯ cannot take the focus");
        await activate();
        if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("Enter on the ⋯ opened no menu");
        const rows = await evaluate(`[...document.querySelectorAll(".menu .menu-item")].map((row) => ({ id: row.dataset.item ?? "", checked: row.getAttribute("aria-checked"), text: row.textContent ?? "" }))`);
        const ids = rows.map((r) => r.id);
        const pinRow = rows.find((r) => r.id === "pin");
        check(ids.includes("forward") && ids.includes("link") && ids.includes("pin"), `the answer's ⋯ holds ${ids.join(", ")}, not forward, link and pin`);
        check(!!pinRow && (pinRow.checked === "true" || pinRow.checked === "false"), `the pin row is not a checkbox: ${JSON.stringify(pinRow)}`);
        check(rows.find((r) => r.id === "forward")?.text.includes(pass.lang === "ru" ? "Переслать другому агенту…" : "Forward to another agent…") === true, `the forward row is not in words: ${JSON.stringify(rows.find((r) => r.id === "forward")?.text)}`);
        await key("Escape", "Escape");
        if (!(await until(async () => !(await present(".menu .menu-item")), 2))) failed("Esc did not close the answer's ⋯ menu");
        check(await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(more)})`), "Esc did not return the focus to the answer's ⋯");
        // the person's ⋯ holds only link and pin
        await tap(await mark(`document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p2"] .turn-user-row .turn-more')`, "user-more"));
        if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("the person's ⋯ opened no menu");
        const userIds = await evaluate(`[...document.querySelectorAll(".menu .menu-item")].map((row) => row.dataset.item ?? "")`);
        check(userIds.length === 2 && userIds.includes("link") && userIds.includes("pin"), `the person's ⋯ holds ${userIds.join(", ")}, not link and pin`);
        await key("Escape", "Escape");
        if (!(await until(async () => !(await present(".menu .menu-item")), 2))) failed("Esc did not close the person's ⋯ menu");
        // no hover-only actions: every ⋯ stands and takes 24×24 without the pointer over it
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
        await sleep(120);
        const always = await evaluate(`(() => { const all = [...document.querySelectorAll(".lens-pane:not([hidden]) .chat-log .turn-more")]; return { n: all.length, ok: all.every((b) => { const s = getComputedStyle(b); return s.opacity === "1" && s.visibility === "visible" && s.display !== "none"; }) }; })()`);
        check(always.n > 0 && always.ok, `a ⋯ is hidden until hovered: ${JSON.stringify(always)}`);
        for (const problem of await probeTargets(".lens-pane:not([hidden]) .chat-log .turn-more", 24, 24, true)) failed(problem);
        // no remount across two polls while the menu is open, and the scroll stays where it was
        await evaluate(`(() => {
          const turn = document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"]');
          window.__turnFocus = turn;
          turn?.querySelector(":scope > .turn-head .turn-more")?.scrollIntoView({ block: "center" });
        })()`);
        await sleep(500);
        const before = await evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-log").scrollTop`);
        await tap(await mark(`document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"] > .turn-head .turn-more')`, "poll-more"));
        if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("the ⋯ menu did not open for the poll check");
        const openedAt = await evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-log").scrollTop`);
        check(Math.abs(openedAt - before) <= 1, `opening the ⋯ moved the log's scroll by ${openedAt - before} px`);
        await sleep(4500);
        const held = await evaluate(`(() => {
          const log = document.querySelector(".lens-pane:not([hidden]) .chat-log");
          const turn = document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"]');
          return { same: !!turn && window.__turnFocus === turn, scroll: log?.scrollTop ?? -1, open: !!document.querySelector(".menu .menu-item") };
        })()`);
        check(held.same, "a poll while the menu was open remounted the turn");
        check(held.open, "a poll while the menu was open closed it");
        check(Math.abs(held.scroll - openedAt) <= 1, `a poll moved the log's scroll by ${held.scroll - openedAt} px`);
        await key("Escape", "Escape");
        if (!(await until(async () => !(await present(".menu .menu-item")), 2))) failed("Esc did not close the menu after the polls");
        // find never marks text inside a turn's head
        await palette("find");
        if (!(await until(() => present(".find-bar input"), 4))) throw new Error("the find bar did not open");
        // the palette gives the focus back to the button that opened it; a press on the field puts it there for typing
        if (!(await evaluate(`document.activeElement?.matches?.(".find-bar input") === true`))) await tap(".find-bar input");
        if (!(await until(() => evaluate(`document.activeElement?.matches?.(".find-bar input") === true`), 2))) failed("the find bar's field did not take the focus");
        await send("Input.insertText", { text: "Claude" });
        await sleep(300);
        const found = await evaluate(`(() => {
          const registry = typeof CSS !== "undefined" && CSS.highlights ? CSS.highlights.get("remuda-find") : null;
          if (!registry) return null;
          const ranges = [...registry];
          const inHead = ranges.filter((range) => { const node = range.startContainer; const el = node.nodeType === 1 ? node : node.parentElement; return !!el?.closest?.(".turn-head"); }).length;
          return { ranges: ranges.length, inHead };
        })()`);
        check(found !== null, "no find highlight registry in this browser");
        check(!!found && found.inHead === 0, `find marked ${found?.inHead ?? "?"} of ${found?.ranges ?? "?"} matches inside a turn's head`);
        await key("Escape", "Escape");
        if (!(await until(async () => !(await present(".find-bar")), 3))) failed("Esc did not close the find bar");
        // under reduced motion the menu's opening runs no animation
        if (w === 1440) {
          await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
          try {
            await tap(await mark(`document.querySelector('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-p1a"] > .turn-head .turn-more')`, "still-more"));
            if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("the ⋯ menu did not open under reduced motion");
            await sleep(180);
            const moving = await runningAnimations();
            check(moving.length === 0, `opening a turn's menu under reduced motion runs ${moving.length} animations: ${moving.slice(0, 3).join("; ")}`);
            await key("Escape", "Escape");
            if (!(await until(async () => !(await present(".menu .menu-item")), 2))) failed("Esc did not close the menu under reduced motion");
          } finally {
            await send("Emulation.setEmulatedMedia", { features: [] });
          }
        }
      },
      expect: [".lens-pane:not([hidden]) .turn-head", ".lens-pane:not([hidden]) .turn-user-row .turn-more"],
      close: async () => {
        await send("Emulation.setEmulatedMedia", { features: [] }).catch(() => {});
        await setDesktop(pass.width, pass.height);
      },
    });
  }
}

// REM-75: the selected file's low second-opinion note — the desk's changes-focus and the phone's changes-note-320x568
// open and close it and measure the detail's own scroll; the harness never scrolls the note into view before a press
const LOW_NOTE = `[...document.querySelectorAll('${LENS} .review-detail .review-diff .review-opinion')].find((note) => note.classList.contains("sev-low"))`;
const LOW_SUMMARY = `${LOW_NOTE}?.querySelector(".review-opinion-text > summary")`;
// settle waits two animation frames: the layout and the paint after a toggle or a scroll have happened
const settle = () => evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
const px = (n) => Math.round(n * 10) / 10;
// noteState reads where the low note, its row and the detail stand: the detail's scroll and range, the note's open and
// focus, whether the summary's text is cut, whether the note and its row sit whole inside the detail's client box,
// how far the open summary runs past the detail's foot, and the page's own scroll
const noteState = () =>
  evaluate(`(() => {
    const detail = document.querySelector('${LENS} .review-detail');
    const note = ${LOW_NOTE};
    const summary = ${LOW_SUMMARY};
    if (!detail || !note || !summary) return null;
    const dr = detail.getBoundingClientRect();
    const viewTop = dr.top + detail.clientTop, viewBottom = viewTop + detail.clientHeight;
    const sr = summary.getBoundingClientRect();
    const row = note.parentElement?.querySelector(":scope > .fv-pair, :scope > .fv-line");
    const rr = row?.getBoundingClientRect();
    return {
      size: innerWidth + "x" + innerHeight,
      top: detail.scrollTop,
      max: detail.scrollHeight - detail.clientHeight,
      open: !!note.querySelector(".review-opinion-text")?.open,
      focused: document.activeElement === summary,
      cut: summary.scrollWidth > summary.clientWidth + 1,
      anchorTop: rr ? rr.top - viewTop : null,
      anchorIn: !!rr && rr.top >= viewTop - 0.5 && rr.bottom <= viewBottom + 0.5,
      summaryIn: sr.top >= viewTop - 0.5 && sr.bottom <= viewBottom + 0.5,
      summaryShown: sr.bottom > viewTop && sr.top < viewBottom,
      overflow: Math.round((sr.bottom - viewBottom) * 10) / 10,
      split: !!detail.querySelector(".review-diff.columns"),
      page: document.scrollingElement.scrollTop,
      file: document.querySelector('${LENS} .review-detail-path')?.textContent ?? "",
    };
  })()`);
// noteCycles is the pass's recorded open-and-close cycles, written to display/note-cycles-<pass>.json for the trace
const noteCycles = [];
const recordCycle = (row) => {
  noteCycles.push(row);
  writeFileSync(`${out}/display/note-cycles-${pass.name}.json`, JSON.stringify(noteCycles.filter((r) => r.pass === pass.name), null, 2));
};
// bringNoteIntoView is the person scrolling the detail to the note: the cycle's base is read after it, and neither
// press below ever scrolls the note itself
const bringNoteIntoView = async () => {
  const moved = await evaluate(`(() => { const s = ${LOW_SUMMARY}; if (!s) return false; s.scrollIntoView({ block: "nearest" }); return true; })()`);
  if (!moved) failed("the low second-opinion note is not on the screen");
  await settle();
};
// setLowNote opens or closes the low note as a person does: a press where the note stands, or Enter on its focused summary
const setLowNote = async (open, input, label) => {
  if ((await noteState())?.open === open) return;
  if (input === "keyboard") {
    const focused = await evaluate(`(() => { const s = ${LOW_SUMMARY}; if (!s) return false; s.focus({ preventScroll: true }); return document.activeElement === s; })()`);
    if (!focused) failed(`the low note's summary could not take the focus (${label})`);
    await activate();
  } else {
    await tap(await mark(LOW_SUMMARY, "low-note"), { scroll: false });
  }
  if (!(await until(async () => (await noteState())?.open === open, 3))) failed(`a ${input} press did not ${open ? "open" : "close"} the low note (${label})`);
  await settle();
};
// noteCycle opens the low note and closes it again with the given input: the detail's scroll is read before, while open
// and after; it stays within 1 px of the base, the note's row in view at its place, the file kept, the page still and,
// at a desk, the focus on the summary
const noteCycle = async (label, input) => {
  if ((await noteState())?.open) await setLowNote(false, input, label);
  await bringNoteIntoView();
  const base = await noteState();
  if (!base) return failed(`the low second-opinion note is not on the screen (${label})`);
  await setLowNote(true, input, label);
  const opened = await noteState();
  await setLowNote(false, input, label);
  const closed = await noteState();
  const mode = base.split ? "two columns" : "one column";
  const where = `(${label}, ${input}, ${mode})`;
  recordCycle({ pass: pass.name, size: base.size, mode, input, label, base: px(base.top), opened: px(opened.top), closed: px(closed.top), max: px(closed.max), overflow: opened.overflow });
  check(!opened.cut, `the opened low note cuts its text ${where}`);
  check(Math.abs(opened.top - base.top) <= 1, `opening a second-opinion note moved the detail's scroll by ${px(opened.top - base.top)} px ${where}`);
  check(Math.abs(closed.top - opened.top) <= 1, `closing a second-opinion note moved the detail's scroll by ${px(closed.top - opened.top)} px ${where}`);
  check(Math.abs(closed.top - base.top) <= 1, `an open-and-close of a second-opinion note moved the detail's scroll by ${px(closed.top - base.top)} px ${where}`);
  check(closed.anchorIn && Math.abs(closed.anchorTop - base.anchorTop) <= 1, `the note's row moved by ${px(closed.anchorTop - base.anchorTop)} px or left the view ${where}`);
  check(/app\.go/.test(closed.file), `opening and closing a second-opinion note changed the selected file ${where}`);
  check(await pageStill(), `the page scrolled during a second-opinion note's cycle ${where}`);
  if (!pass.phone) check(closed.focused, `closing a second-opinion note took the focus off its summary ${where}`);
};
// noteAtEnd closes the open low note with the detail at the end of its scroll range: the view keeps the largest place
// the shorter content allows — where it was, or the new end. At a desk the note is in view there and its row and the
// note stay in view; on a short phone view the note may stand above the end of the file, and then what the person
// sees there — the element in the middle of the detail's view — is the anchor that keeps its place, and the note is
// closed from its summary's focus, without scrolling, since a press cannot reach what is off the view
// the anchor wears its own attribute, never data-e2e: mark() clears every data-e2e before the close press
const ANCHOR = "[data-note-anchor]";
const anchorState = () =>
  evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(ANCHOR)});
    const detail = document.querySelector('${LENS} .review-detail');
    if (!el || !detail) return null;
    const dr = detail.getBoundingClientRect();
    const viewTop = dr.top + detail.clientTop, viewBottom = viewTop + detail.clientHeight;
    const r = el.getBoundingClientRect();
    return { top: r.top - viewTop, in: r.bottom > viewTop && r.top < viewBottom };
  })()`);
const anchorAtView = async () => {
  const tagged = await evaluate(`(() => {
    document.querySelectorAll(${JSON.stringify(ANCHOR)}).forEach((e) => e.removeAttribute("data-note-anchor"));
    const detail = document.querySelector('${LENS} .review-detail');
    if (!detail) return false;
    const dr = detail.getBoundingClientRect();
    const left = dr.left + detail.clientLeft + detail.clientWidth / 2, viewTop = dr.top + detail.clientTop;
    for (const part of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      const hit = document.elementFromPoint(left, viewTop + detail.clientHeight * part);
      if (hit && detail.contains(hit)) {
        hit.setAttribute("data-note-anchor", "note-end");
        return true;
      }
    }
    return false;
  })()`);
  return tagged ? anchorState() : null;
};
const noteAtEnd = async (label) => {
  await bringNoteIntoView();
  await setLowNote(true, "pointer", label);
  await evaluate(`(() => { const d = document.querySelector('${LENS} .review-detail'); if (d) d.scrollTop = d.scrollHeight; return true; })()`);
  await settle();
  const before = await noteState();
  if (!before) return failed(`the low second-opinion note is not on the screen (${label}, end of file)`);
  const mode = before.split ? "two columns" : "one column";
  const where = `(${label}, end of file, ${mode})`;
  if (!before.summaryShown) {
    if (!pass.phone) {
      check(false, `at the end of the file the open low note is out of view ${where}`);
      return;
    }
  }
  const anchor = before.summaryShown ? null : await anchorAtView();
  if (!before.summaryShown) check(!!anchor?.in, `nothing of the detail shows at its end to anchor the close ${where}`);
  // a note off the view cannot be pressed: its summary takes the focus without scrolling and Enter closes it there
  const input = before.summaryShown ? "pointer" : "keyboard";
  await setLowNote(false, input, `${label}, end of file`);
  const after = await noteState();
  const want = Math.min(before.top, after.max);
  recordCycle({ pass: pass.name, size: after.size, mode, input, label: "end of file", base: px(before.top), opened: px(before.top), closed: px(after.top), max: px(after.max), overflow: before.overflow, noteShown: before.summaryShown });
  check(Math.abs(after.top - want) <= 1, `closing the low note at the end of the file left the detail at ${px(after.top)}, not ${px(want)} ${where}`);
  check(await pageStill(), `the page scrolled while closing the low note at the end of the file ${where}`);
  if (before.summaryShown) {
    check(after.summaryIn && after.anchorIn, `closing the low note at the end of the file put it or its row out of view ${where}`);
  } else {
    const kept = await anchorState();
    check(!!kept && !!anchor && kept.in && Math.abs(kept.top - anchor.top) <= 1, `closing the low note at the end of the file moved the code in view by ${kept && anchor ? px(kept.top - anchor.top) : "?"} px or out of view ${where}`);
  }
};

// changesFocusScreens holds the Changes lens on src/app.go at the three desk sizes: the first rows of the hunks and
// the settings warning in view, the one-line opinion and collision notes, the selected file kept while notes open —
// and the low note's open and close leaving the detail where the person put it: by pointer and keys, in both column
// modes, at the file's end, across a poll, under reduced motion and after picking the file again —
// a draft is added and the inspector opens, and the held commit button quiet
async function changesFocusScreens() {
  for (const [w, h] of FOCUS_SIZES) {
    await screen(`changes-focus-${w}x${h}`, {
      open: async () => {
        await setDesktop(w, h);
        if (!(await present(`${LENS} .review-detail-head`))) await palette("lens:changes");
        if (!(await until(() => present(`${LENS} .review-detail .review-hunk`), 10))) throw new Error("the Changes lens shows no diff");
        const shown = await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`);
        if (!shown.includes("src/app.go")) {
          await listShown();
          await pick("src/app.go");
          if (!(await until(() => evaluate(`(document.querySelector('${LENS} .review-detail-path')?.textContent ?? "").includes("src/app.go")`), 6))) throw new Error("src/app.go was not selected");
        }
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed(`src/app.go shows ${await count(`${LENS} .review-detail .review-hunk`)} hunks, not 2`);
        await sleep(300);
        await fitCheck(w);
        const stillApp = () => evaluate(`(document.querySelector('${LENS} .review-detail-path')?.textContent ?? "").includes("app.go")`);
        const detailScroll = () => evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`);
        const columns = () => count(`${LENS} .review-detail .review-diff.columns`);
        // the first removed and added rows of each hunk the size asks for, and the warning, wholly in view:
        // both hunks at 1920 and at 1440 in the reference-text passes; the larger-text pass at 1440 needs one column
        // for both (in two it shows the first hunk's pair and the warning), and every pass at 1280 shows the first pair
        const inMode = async (label) => {
          const both = w >= 1920 || (w >= 1440 && (pass.lang !== "ru" || label === "one column"));
          const hunks = both ? [0, 1] : [0];
          for (const index of hunks) {
            for (const kind of ["del", "add"]) {
              const ok = await inView(`document.querySelectorAll('${LENS} .review-detail .review-hunk')[${index}]?.querySelector('.fv-line.${kind}')`, `hunk-${index}-${kind}`);
              if (ok) continue;
              const heights = await evaluate(`(() => {
                const q = (s) => document.querySelector('${LENS} ' + s)?.getBoundingClientRect().height ?? -1;
                const notes = [...document.querySelectorAll('${LENS} .review-detail .review-diff .review-opinion')].map((n) => {
                  const s = n.querySelector("summary");
                  return { sev: [...n.classList].filter((c) => c.startsWith("sev-")).join(" ") || "none", h: Math.round(n.getBoundingClientRect().height * 10) / 10, open: !!n.querySelector("details")?.open, sumH: s?.clientHeight ?? -1, sumW: s?.clientWidth ?? -1, line: s ? parseFloat(getComputedStyle(s).lineHeight) : -1 };
                });
                const why = document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-why');
                return { detail: document.querySelector('${LENS} .review-detail')?.clientHeight ?? -1, collision: Math.round(q('.review-detail .review-file-collision') * 10) / 10, why: why ? Math.round(why.getBoundingClientRect().height * 10) / 10 : -1, notes, hunk0: Math.round(q('.review-detail .review-hunk') * 10) / 10 };
              })()`);
              check(false, `the first ${kind} row of hunk ${index + 1} is not wholly in view (${label}): ${viewNote} heights ${JSON.stringify(heights)}`);
            }
          }
          const strip = await inView(`document.querySelector('${LENS} .review-secret')`, "focus-secret", true);
          check(strip, `the settings warning is not in view (${label}): ${viewNote}`);
        };
        const before = (await columns()) === 1 ? "two columns" : "one column";
        await inMode(before);
        // the other column mode, when the lens is wide enough to offer it
        if (!(await narrowLens())) {
          await menuChoice("columns");
          const after = (await columns()) === 1 ? "two columns" : "one column";
          check(after !== before, "the columns switch did not change the diff's mode");
          await sleep(250);
          await fitCheck(w);
          await inMode(after);
          await menuChoice("columns");
          if (!(await until(async () => ((await columns()) === 1) === (before === "two columns"), 3))) failed("the columns switch did not restore the diff's mode");
          await sleep(250);
        }
        // the second opinion's notes: one line closed, open on a press, the buttons on the same row, high open
        const notes = () =>
          evaluate(`(() => {
            const list = [...document.querySelectorAll('${LENS} .review-detail .review-diff .review-opinion')];
            return list.map((note) => {
              const details = note.querySelector(".review-opinion-text");
              const summary = details?.querySelector("summary");
              const style = summary ? getComputedStyle(summary) : null;
              const button = note.querySelector(".btn");
              const dismiss = note.querySelector(".icon-btn");
              const rect = summary?.getBoundingClientRect();
              return {
                sev: [...note.classList].filter((c) => c.startsWith("sev-")).join(" "),
                open: !!details?.open,
                height: summary?.clientHeight ?? -1,
                line: style ? parseFloat(style.lineHeight) : -1,
                scroll: summary?.scrollWidth ?? -1,
                client: summary?.clientWidth ?? -1,
                btnTop: button?.getBoundingClientRect().top ?? null,
                xTop: dismiss?.getBoundingClientRect().top ?? null,
                bottom: rect?.bottom ?? null,
                text: summary?.textContent ?? "",
              };
            });
          })()`);
        const firstNotes = await notes();
        check(firstNotes.length >= 3, `the diff carries ${firstNotes.length} second-opinion notes, not 3`);
        const high = firstNotes.find((n) => n.sev.includes("sev-high"));
        const low = firstNotes.find((n) => n.sev.includes("sev-low"));
        check(!!high && high.open, `the high note does not start open: ${JSON.stringify(high)}`);
        check(!!low && !low.open, `the low note starts open: ${JSON.stringify(low)}`);
        for (const note of firstNotes) {
          if (!note.open) check(note.height > 0 && note.height <= note.line * 1.5 + 0.5, `a closed note is ${note.height} px tall, not one line of ${note.line}`);
          else check(note.scroll <= note.client + 1, `an open note's text is cut: ${note.scroll} in ${note.client}`);
          check(note.btnTop !== null && note.xTop !== null && note.bottom !== null && note.btnTop < note.bottom && note.xTop < note.bottom, `a note's buttons are not on its row: ${JSON.stringify(note)}`);
        }
        // the notes' controls only exist once the notes are compact lines
        const compact = firstNotes.length > 0 && firstNotes.every((n) => n.height >= 0);
        if (!compact) {
          failed("a second-opinion note draws no opening line (the page shows a whole card)");
          return;
        }
        // REM-75: the low note opens and closes where it stands, its whole text wrapping inside the note, and the
        // detail's scroll stays within 1 px of where the person had it — by pointer, again, and by Enter
        await noteCycle("reference", "pointer");
        await noteCycle("again", "pointer");
        await noteCycle("keys", "keyboard");
        await noteAtEnd("reference");
        // the other column mode, when the lens is wide enough to offer it: the same cycles on the other tree
        if (!(await narrowLens())) {
          await menuChoice("columns");
          check((await columns()) === (before === "two columns" ? 0 : 1), "the columns switch did not change the diff's mode for the note's cycles");
          await sleep(250);
          await noteCycle("reference", "pointer");
          await noteCycle("again", "pointer");
          await noteCycle("keys", "keyboard");
          await noteAtEnd("reference");
          await menuChoice("columns");
          if (!(await until(async () => ((await columns()) === 1) === (before === "two columns"), 3))) failed("the columns switch did not restore the diff's mode after the note's cycles");
          await sleep(250);
        }
        if (w === 1280) {
          // a poll while the note is open neither remounts nor closes it and moves nothing; closing returns to the base
          await bringNoteIntoView();
          const base = await noteState();
          await setLowNote(true, "pointer", "after a poll");
          const held = await noteState();
          await evaluate(`window.__lowSummary = ${LOW_SUMMARY}`);
          const reads = opinionReads;
          await evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);
          if (!(await until(() => opinionReads > reads, 6))) failed("the second opinion was not read again on visibilitychange");
          await settle();
          const polled = await noteState();
          const mode = base.split ? "two columns" : "one column";
          check(await evaluate(`window.__lowSummary === ${LOW_SUMMARY}`), "a poll remounted the low note");
          check(!!polled && polled.open, `a poll closed the low note (after a poll, ${mode})`);
          check(!!polled && Math.abs(polled.top - held.top) <= 1, `a poll moved the detail's scroll by ${px((polled?.top ?? 0) - held.top)} px (after a poll, ${mode})`);
          await setLowNote(false, "pointer", "after a poll");
          const closed = await noteState();
          recordCycle({ pass: pass.name, size: held.size, mode, input: "pointer", label: "after a poll", base: px(base.top), opened: px(held.top), closed: px(closed.top), max: px(closed.max), overflow: held.overflow });
          check(Math.abs(closed.top - base.top) <= 1, `closing the low note after a poll left the detail ${px(closed.top - base.top)} px from its base (after a poll, ${mode})`);
        }
        if (w === 1440) {
          await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
          try {
            await noteCycle("reduced motion", "pointer");
          } finally {
            await send("Emulation.setEmulatedMedia", { features: [] });
          }
        }
        // the collision note: one line above the diff, the landing order behind its disclosure
        const collision = await evaluate(`(() => {
          const note = document.querySelector('${LENS} .review-detail .review-file-collision');
          const why = note?.querySelector(".review-file-collision-why");
          const line = note?.querySelector(".review-file-collision-line");
          const order = note?.querySelector(".review-file-collision-order");
          if (!note || !why || !line || !order) return null;
          const s = getComputedStyle(note);
          return { height: note.getBoundingClientRect().height, lineHeight: parseFloat(s.lineHeight), pad: parseFloat(s.paddingTop) + parseFloat(s.paddingBottom), expanded: why.getAttribute("aria-expanded"), orderHidden: order.hidden, text: line.textContent ?? "" };
        })()`);
        check(!!collision && /6.12/.test(collision.text) && /main/.test(collision.text) && /feature-x/.test(collision.text), `the collision line reads ${JSON.stringify(collision?.text)}`);
        check(!!collision && collision.expanded === "false" && collision.orderHidden === true, `the collision order starts open: ${JSON.stringify(collision)}`);
        check(!!collision && collision.height <= collision.lineHeight * 1.6 + collision.pad + 1.5, `the closed collision note is not one line: ${JSON.stringify(collision)}`);
        const beforeOrder = await detailScroll();
        await evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-why')?.click()`);
        if (!(await until(() => evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-order')?.hidden === false`), 3))) failed("Who lands first did not show the order");
        check(await evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-why')?.getAttribute("aria-expanded") === "true"`), "Who lands first does not say it is open");
        const order = await evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-order')?.textContent ?? ""`);
        check(/lands first|вливается первым|Сначала влейте/i.test(order), `the collision order reads ${JSON.stringify(order)}`);
        check(await stillApp(), "opening the collision order changed the selected file");
        const afterOrder = await detailScroll();
        check(afterOrder >= beforeOrder - 1, `opening the collision order moved the detail's scroll up by ${beforeOrder - afterOrder} px`);
        check(beforeOrder === 0 || afterOrder > 0, "opening the collision order reset the detail's scroll to its top");
        await evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-why')?.click()`);
        if (!(await until(() => evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision .review-file-collision-order')?.hidden === true`), 3))) failed("a second press did not hide the order");
        // a draft comment under the first added line keeps the selected file and the scroll where they were
        await tap(await mark(`document.querySelector('${LENS} .review-detail .review-diff .fv-line.commentable.add')`, "focus-added-line"));
        if (!(await until(() => present(`${LENS} .review-detail .review-comment textarea`), 3))) throw new Error("no comment box under the line");
        await send("Input.insertText", { text: "Keep the greeting in one place." });
        const beforeSubmit = await detailScroll();
        await evaluate(`document.querySelector('${LENS} .review-detail .review-comment button[type=submit]')?.click()`);
        if (!(await until(() => present(`${LENS} .review-detail .review-note`), 3))) failed("the comment did not join the draft");
        check(await stillApp(), "adding a draft comment changed the selected file");
        check(Math.abs((await detailScroll()) - beforeSubmit) <= 1, `adding a draft comment moved the detail's scroll by ${(await detailScroll()) - beforeSubmit} px`);
        await tap(`${LENS} .review-detail .review-note .icon-btn`);
        if (!(await until(async () => !(await present(`${LENS} .review-detail .review-note`)), 3))) failed("removing the draft comment did not take it off the row");
        check(await stillApp(), "removing a draft comment changed the selected file");
        // the commit button is quiet while the agent at work holds it, and its reason stands as words
        const commit = await evaluate(`(() => {
          const go = document.querySelector('${LENS} .commit-go'), mode = document.querySelector('${LENS} .commit-mode'), hint = document.querySelector('${LENS} .commit-hint');
          return go && mode ? { go: go.className, mode: mode.className, disabled: go.disabled, hint: hint?.textContent ?? "" } : null;
        })()`);
        check(!!commit && !/(^|\s)primary(\s|$)/.test(commit.go) && !/(^|\s)primary(\s|$)/.test(commit.mode), `a held commit button is still filled: ${JSON.stringify(commit)}`);
        check(!!commit && commit.disabled === true && /Claude Code/.test(commit.hint), `the held commit button or its reason is missing: ${JSON.stringify(commit)}`);
        // the inspector open beside the lens: no page scroll, the closed notes still one line, the file kept
        if (w === 1440) {
          if (await present(".footprint")) await tap(".panel-toggle");
          if (!(await until(async () => !(await present(".footprint")), 3))) throw new Error("the inspector stayed open before its focus check");
          await tap(".panel-toggle");
          if (!(await until(() => present(".pane-body > .footprint"), 5))) throw new Error("the Files button opened no inspector");
          await sleep(300);
          await fitCheck(1440);
          check(await stillApp(), "opening the inspector changed the selected file");
          check((await count(`${LENS} .review-detail .review-hunk`)) >= 2, "the selected file's hunks left with the inspector open");
          const closed = (await notes()).filter((n) => !n.open);
          check(closed.length > 0 && closed.every((n) => n.height > 0 && n.height <= n.line * 1.5 + 0.5), `a closed note is not one line with the inspector open: ${JSON.stringify(closed)}`);
          await tap(".panel-toggle");
          if (!(await until(async () => !(await present(".footprint")), 4))) failed("the Files button did not close the inspector again");
        }
        // picking another file and coming back still settles src/app.go's first change into view
        if (w === 1280) {
          await pick("docs/notes.md");
          if (!(await until(() => evaluate(`(document.querySelector('${LENS} .review-detail-path')?.textContent ?? "").includes("docs/notes.md")`), 6))) failed("docs/notes.md was not selected before picking src/app.go again");
          await pick("src/app.go");
          if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go shows no two hunks after picking it again");
          await pairShown("focus-repick");
          check(await pageStill(), "the page scrolled after picking src/app.go again");
        }
        // leave the detail at its top for the screen's shot: the collision note and the first pair together
        await evaluate(`(() => { const d = document.querySelector('${LENS} .review-detail'); if (d) d.scrollTop = 0; })()`);
        await sleep(150);
      },
      expect: [`${LENS} .review-detail .review-hunk`, `${LENS} .review-detail .review-opinion`, `${LENS} .review-detail .review-file-collision`],
      close: async () => {
        await send("Emulation.setEmulatedMedia", { features: [] }).catch(() => {});
        await setDesktop(pass.width, pass.height);
      },
    });
  }
}

// changesScreens draws the lens on every pass: the list and the selected file's diff beside it on a desk, behind the
// picker on a phone, with the words marked and coloured; the risk strip above the diff; the two columns at a desk;
// an unfold, a long line, a comment in the draft, the Viewed toggle, the collisions and the second opinion opened on
// demand, the verdicts, the secret check — nothing sent, nothing marked reviewed
async function changesScreens() {
  await onAgents();
  await screen("changes-lens", {
    open: async () => {
      await palette("lens:changes");
      if (!(await until(() => present(`${LENS} .review-detail-head`), 10))) throw new Error("the Changes lens did not select a file");
      check((await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("docs/notes.md"), "the first listed file is not selected on opening the lens");
      check(!(await evaluate(`!!document.activeElement?.closest?.('.review')`)), "opening the lens moved the focus into it");
      await listShown();
      const box = await listBox();
      if (!(await until(async () => (await count(`${box} .review-file`)) === CHANGED.length, 8))) failed(`the lens lists ${await count(`${box} .review-file`)} files, not ${CHANGED.length}`);
      const paths = await shownPaths();
      check(JSON.stringify(paths) === JSON.stringify(CHANGED), `the lens lists ${paths.join(", ")}`);
      check((await count(`${box} .review-file.fresh`)) === CHANGED.length, "a file never looked at is not marked fresh");
      check((await count(`${box} .review-file.on`)) === 1 && (await evaluate(`(${await fileRow("docs/notes.md")})?.classList.contains("on") ?? false`)), "the first file is not the one marked selected");
      check(await evaluate(`(() => { const sub = document.querySelector(${JSON.stringify(`${box} .review-sub`)}); return !!sub && sub.scrollWidth <= sub.clientWidth + 1 && /4/.test(sub.textContent); })()`), "the line under the branch does not say the 4 files whole");
      // git's groups: the staged edit and deletion, the edit not staged, the new file; the commit not on origin/main
      const groups = { staged: await inGroup("staged"), unstaged: await inGroup("unstaged"), untracked: await inGroup("untracked") };
      check(JSON.stringify(groups) === JSON.stringify({ staged: 2, unstaged: 1, untracked: 1 }), `the groups hold ${JSON.stringify(groups)}`);
      check((await count(`${box} .review-group.is-outgoing .review-outgoing`)) === 1, "the commit not on origin/main is not listed");
      // the agent dressed at work in the repository holds every write back, and the commit box says why
      check(await evaluate(`(() => { const acts = [...document.querySelectorAll(${JSON.stringify(`${box} .review-act`)})]; return acts.length > 0 && acts.every((b) => b.getAttribute("aria-disabled") === "true"); })()`), "a write is offered while the agent works there");
      check(/Claude Code/.test(await evaluate(`document.querySelector(${JSON.stringify(`${box} .commit-hint`)})?.textContent ?? ""`)), "the commit box does not name the agent at work");
      // the head is one row of controls, and the ··· menu holds the view's switches and the folder's actions
      check(await evaluate(`(() => { const head = document.querySelector('${LENS} .review-head'); if (!head) return false; const s = getComputedStyle(head); const pad = parseFloat(s.paddingTop) + parseFloat(s.paddingBottom); const probe = document.createElement('div'); probe.style.height = 'var(--ctl-lg)'; document.body.append(probe); const ctl = probe.getBoundingClientRect().height; probe.remove(); const kids = [...head.children].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); const mids = kids.map((k) => { const r = k.getBoundingClientRect(); return r.top + r.height / 2; }); return kids.length > 0 && head.getBoundingClientRect().height <= ctl + pad + 1 && Math.max(...mids) - Math.min(...mids) <= 2; })()`), "the head's controls do not stand on one row");
      await menuOpen();
      const items = await menuItems();
      const narrow = await narrowLens();
      const want = [...(narrow ? ["scope-uncommitted", "scope-base"] : ["columns"]), "tree", "look-again", "undo", "second-opinion", "mark-reviewed"];
      check(want.every((id) => items.includes(id)), `the ··· menu holds ${items.join(", ")}`);
      if (narrow) check(!items.includes("columns"), "a narrow lens offers the two columns switch");
      await menuClose();
      if (!narrow) {
        await tap(`${LENS} .review-scope-pick`);
        if (!(await until(() => present('.menu .menu-item[data-item="scope-base"]'), 3))) failed("the scope menu does not offer vs base");
        await menuClose();
      }
    },
    expect: [`${LENS} .review-head`, `${LENS} .review-secret`, `${LENS} .review-detail .review-hunk`],
    close: async () => {},
  });
  await screen("changes-diff", {
    open: async () => {
      await pick("src/app.go");
      if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed(`src/app.go shows ${await count(`${LENS} .review-detail .review-hunk`)} hunks, not 2`);
      check((await count(`${LENS} .review-detail .review-diff .fv-mark`)) > 0, "no changed words are marked");
      check((await count(`${LENS} .review-detail .review-diff [class*="hl-"]`)) > 0, "the Go code is not coloured");
      const narrow = await narrowLens();
      check((await count(`${LENS} .review-detail .review-diff.columns`)) === (narrow ? 0 : 1), narrow ? "a narrow lens draws the diff in two columns" : "a wide lens opens the diff in one column");
      check((await present(`${LENS} .review-nav`)) === !narrow, narrow ? "a narrow lens shows the list column" : "a wide lens hides the list column");
      check(!(await present(".review-picker")), "the file picker stayed over the diff after a pick");
      // REM-49 AC-001/002: the selected file's first changed lines are in view without scrolling, the warning too
      const delIn = await inView(`document.querySelector('${LENS} .review-detail .fv-line.del')`, "first-del");
      check(delIn, `the first removed line is not wholly inside the detail's view: ${viewNote}`);
      const addIn = await inView(`document.querySelector('${LENS} .review-detail .fv-line.add')`, "first-add");
      check(addIn, `the first added line is not wholly inside the detail's view: ${viewNote}`);
      const stripIn = await inView(`document.querySelector('${LENS} .review-secret')`, "secret-first", true);
      check(stripIn, `the possible-secret warning is not in the window with the selected file: ${viewNote}`);
      // REM-66 AC-003: where the pair already stands in view, the pick scrolls nothing
      check((await evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`)) === 0, "the pick scrolled a detail whose first pair is already in view");
    },
    expect: [`${LENS} .review-detail .review-hunk`, `${LENS} .review-secret`],
    close: async () => {},
  });
  if (!pass.phone) await changesFocusScreens();
  if (pass.phone) {
    // REM-66 AC-001/002/009/011: a file picked from the list shows its first removed and added lines whole and the
    // warning in sight at every phone width, with no gesture, no page scroll and no focus moved into the detail
    for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932]]) {
      await screen(`changes-first-${w}x${h}`, {
        open: async () => {
          await resizeTo(w, h);
          await pick("docs/notes.md");
          if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("docs/notes.md"), 6))) failed("docs/notes.md was not selected");
          await pick("src/app.go");
          if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go shows no two hunks");
          if (w === 320) check(!(await evaluate(`document.querySelector(${JSON.stringify(LENS)})?.classList.contains("is-short") ?? true`)), "the 320 × 568 lens wears is-short");
          if (w === 320) {
            // REM-76: the draft bar's verdict buttons wrap inside the bar's width at 320 px, whole on the screen
            const verdicts = await evaluate(`(() => {
              const buttons = [...document.querySelectorAll(${JSON.stringify(`${LENS} .review-draft-bar .review-verdicts .btn`)})];
              return { count: buttons.length, inside: buttons.every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5; }), whole: buttons.every((b) => b.scrollWidth <= b.clientWidth + 1) };
            })()`);
            check(verdicts.count === 2 && verdicts.inside, "at 320 px the draft bar's verdict buttons run past the screen");
            check(verdicts.count === 2 && verdicts.whole, "at 320 px a verdict button cuts its words");
          }
          await pairShown(`first-${w}`);
          await secretShown(`first-${w}`);
          check(await focusOutside(), "the pick put the focus in the detail");
          check(await pageStill(), "the page scrolled or overflows after the pick");
          check(await noToken(), "the lens shows the token's value");
        },
        expect: [`${LENS} .review-detail .review-hunk`],
        close: async () => {},
      });
    }
    // REM-75: a touch cycle on the low second-opinion note at the narrowest phone, and its close at the file's end
    await screen("changes-note-320x568", {
      open: async () => {
        await resizeTo(320, 568);
        if (!(await evaluate(`(document.querySelector('${LENS} .review-detail-path')?.textContent ?? "").includes("src/app.go")`))) {
          await pick("src/app.go");
        }
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go shows no two hunks on the phone");
        await noteCycle("phone", "pointer");
        await noteAtEnd("phone");
      },
      expect: [`${LENS} .review-detail .review-opinion`],
      close: async () => {},
    });
    // REM-66 AC-004/006: picked at 390 × 844, shrinking to 320 × 568 brings the pair in view; once the person scrolls
    // the detail, a resize leaves their scroll alone
    await screen("changes-first-resized", {
      open: async () => {
        await resizeTo(390, 844);
        await pick("docs/notes.md");
        if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("docs/notes.md"), 6))) failed("docs/notes.md was not selected");
        await pick("src/app.go");
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go shows no two hunks");
        check((await evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`)) === 0, "the 390 × 844 pick scrolled a detail whose pair already stands in view");
        await resizeTo(320, 568);
        await pairShown("resized");
        await secretShown("resized");
        check(await pageStill(), "the page scrolled or overflows after the shrink");
        const at = await evaluate(`(() => { const r = document.querySelector('${LENS} .review-detail')?.getBoundingClientRect(); return r ? [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] : null; })()`);
        const before = await evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`);
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at[0], y: at[1], deltaX: 0, deltaY: -70 });
        await sleep(300);
        const scrolled = await evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`);
        check(scrolled >= 0 && scrolled !== before, `the wheel did not scroll the detail: ${before} → ${scrolled}`);
        await resizeTo(375, 812);
        const taller = await evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`);
        await resizeTo(320, 568);
        const back = await evaluate(`document.querySelector('${LENS} .review-detail')?.scrollTop ?? -1`);
        // the browser itself may clamp or anchor the scroll as the viewport grows; the app must never put it back where
        // the auto-scroll left it
        check(back !== before, `resizing after the person scrolled put the detail back where the auto-scroll left it: ${before} → ${scrolled} → ${taller} → ${back}`);
      },
      expect: [`${LENS} .review-detail .review-hunk`],
      close: async () => {},
    });
    // REM-66 AC-005: picked on a short lens (a phone on its side) and turned to portrait with no touch on the detail
    await screen("changes-rotated", {
      open: async () => {
        await resizeTo(568, 320);
        check(await evaluate(`document.querySelector(${JSON.stringify(LENS)})?.classList.contains("is-short") === true`), "the 568 × 320 lens is not short");
        await pick("docs/notes.md");
        if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("docs/notes.md"), 6))) failed("docs/notes.md was not selected");
        await pick("src/app.go");
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go shows no two hunks");
        await resizeTo(320, 568);
        check(!(await evaluate(`document.querySelector(${JSON.stringify(LENS)})?.classList.contains("is-short") ?? true`)), "the 320 × 568 lens stayed short");
        await pairShown("rotated");
        await secretShown("rotated");
      },
      expect: [`${LENS} .review-detail .review-hunk`],
      close: async () => {},
    });
    // REM-66 AC-007/008: a phone on its side scrolls the whole lens as one — both hunks, details, a draft and the
    // verdicts all reachable, the page itself still and the token never shown
    for (const [w, h] of [[568, 320], [844, 390]]) {
      await screen(`changes-landscape-${w}x${h}`, {
        open: async () => {
          await resizeTo(w, h);
          check(await evaluate(`(() => { const l = document.querySelector(${JSON.stringify(LENS)}); return !!l && l.classList.contains("is-short") && l.classList.contains("is-narrow") && !l.querySelector(".review-nav"); })()`), `the ${w} × ${h} lens is not one short column`);
          await pick("src/app.go");
          if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go shows no two hunks");
          check(await evaluate(`(() => { const l = document.querySelector(${JSON.stringify(LENS)}); return !!l && l.scrollHeight > l.clientHeight; })()`), "the short lens does not scroll as one");
          check(await pageStill(), "the page overflowed on the short lens");
          check(await noToken(), "the lens shows the token's value");
          const secret = `${LENS} .review-secret`;
          await tap(`${secret} .review-secret-fix`);
          if (!(await until(() => present(`${secret} .review-secret-details`), 3))) failed("How to fix did not unfold the advice on the short lens");
          await tap(`${secret} .review-secret-fix`);
          if (!(await until(async () => !(await present(`${secret} .review-secret-details`)), 3))) failed("How to fix did not fold the advice away");
          const collisions = `${LENS} .review-risk-toggle.is-collisions`;
          await tap(collisions);
          if (!(await until(() => present(`${LENS} .review-risk-panel .review-collision`), 4))) failed("the collisions panel did not open on the short lens");
          check((await count(`${LENS} .review-risk-panel .review-collision`)) === 2, "the collisions panel does not list two");
          await tap(collisions);
          if (!(await until(async () => !(await present(`${LENS} .review-risk-panel .review-collision`)), 3))) failed("the collisions panel did not close");
          const line = await mark(`document.querySelector('${LENS} .review-detail .review-diff .fv-line.commentable.add')`, "short-add");
          await tap(line);
          if (!(await until(() => present(`${LENS} .review-detail .review-comment textarea`), 3))) throw new Error("no comment box under the added line");
          await send("Input.insertText", { text: "Say hello on the short lens." });
          await tap(`${LENS} .review-detail .review-comment button[type=submit]`);
          if (!(await until(() => present(`${LENS} .review-detail .review-note`), 3))) failed("the comment did not join the draft on the short lens");
          await tap(`${LENS} .review-detail .review-note .icon-btn`);
          if (!(await until(async () => !(await present(`${LENS} .review-detail .review-note`)), 3))) failed("the draft comment was not removed on the short lens");
          const end = await evaluate(`(() => {
            const l = document.querySelector(${JSON.stringify(LENS)});
            l.scrollTop = l.scrollHeight;
            const d = l.querySelector(".review-detail");
            const lines = [...d.querySelectorAll(".fv-line")];
            const last = lines[lines.length - 1]?.getBoundingClientRect();
            const foot = l.querySelector(".review-draft-bar");
            const floor = foot ? foot.getBoundingClientRect().top : innerHeight;
            const verdicts = [...l.querySelectorAll(".review-verdicts .btn")];
            return {
              inside: !!last && last.top >= 0 && last.bottom <= innerHeight + 0.5 && last.bottom <= floor + 0.5,
              verdicts: verdicts.length === 2 && verdicts.every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight + 0.5; }),
              text: JSON.stringify({ last: last ? [Math.round(last.top), Math.round(last.bottom)] : null, floor: Math.round(floor), win: [innerWidth, innerHeight] }),
            };
          })()`);
          check(end.inside, `the last line is not reachable clear of the foot on the short lens: ${end.text}`);
          check(end.verdicts, `the verdicts are not reachable on the short lens: ${end.text}`);
        },
        expect: [`${LENS} .review-detail .review-hunk`],
        close: async () => {},
      });
    }
    // the phone pass goes back to its own size and file, as the screens after these expect; a pick that cannot happen
    // is recorded and the pass goes on — the rest of the screens and the flows after the passes still run (REM-76)
    try {
      await resizeTo(pass.width, pass.height);
      await pick("src/app.go");
      if (!(await until(async () => (await count(`${LENS} .review-detail .review-hunk`)) >= 2, 6))) failed("src/app.go was not back on the detail after the phone sizes");
    } catch (error) {
      failed(error.message);
    }
  }
  await screen("changes-viewed", {
    open: async () => {
      // REM-49 AC-012: the Viewed toggle counts per file on this device; the saved baseline stays untouched
      const toggle = `${LENS} .review-viewed`;
      const progress = `${LENS} .review-progress`;
      if (!(await until(() => present(toggle), 4))) throw new Error("the selected file offers no Viewed toggle");
      check(await evaluate(`document.querySelector('${toggle}')?.getAttribute("aria-pressed") === "false"`), "a file not marked is shown as viewed");
      check((await present(progress)) && (await evaluate(`document.querySelector(${JSON.stringify(progress)})?.textContent ?? ""`)).includes(viewedWords(0)), "the foot does not say no file is viewed yet");
      await tap(toggle);
      if (!(await until(() => evaluate(`document.querySelector('${toggle}')?.getAttribute("aria-pressed") === "true"`), 3))) failed("the Viewed toggle did not turn on");
      if (!(await until(async () => (await evaluate(`document.querySelector(${JSON.stringify(progress)})?.textContent ?? ""`)).includes(viewedWords(1)), 3))) failed("the foot does not count the marked file");
      check(await evaluate(`(() => { const row = ${await fileRow("src/app.go")}; return !!row && row.querySelector('.review-viewed-mark') !== null; })()`), "the file's row does not wear the viewed mark");
      await listHidden();
      check(await evaluate(`Object.keys(localStorage).some((k) => k.startsWith("remuda.review.viewed:") && JSON.parse(localStorage.getItem(k))["src/app.go"])`), "the viewed mark is not kept on this device");
      const summary = await api("GET", `/api/review?dir=${encodeURIComponent(appDir)}&machine=local`);
      check(!summary.baseline, "marking a file viewed moved the saved baseline");
      await tap(toggle);
      if (!(await until(() => evaluate(`document.querySelector('${toggle}')?.getAttribute("aria-pressed") === "false"`), 3))) failed("the Viewed toggle did not turn off");
      if (!(await until(async () => (await evaluate(`document.querySelector(${JSON.stringify(progress)})?.textContent ?? ""`)).includes(viewedWords(0)), 3))) failed("the foot still counts the unmarked file");
    },
    expect: [`${LENS} .review-viewed`, `${LENS} .review-progress`],
    close: async () => {},
  });
  await screen("changes-reading", {
    open: async () => {
      // REM-49 AC-016: while the list is read again the writes stay held
      holdReview = 2500;
      try {
        await menuChoice("look-again");
        await menuOpen();
        if (!(await until(() => evaluate(`(() => { const item = document.querySelector('.menu .menu-item[data-item="mark-reviewed"]'); return !!item && (item.getAttribute("aria-disabled") === "true" || item.hasAttribute("data-disabled")); })()`), 2))) failed("Mark reviewed was not held while the list is read again");
        await menuClose();
        check(await evaluate(`[...document.querySelectorAll('${LENS} .review-verdicts .btn')].every((b) => b.disabled)`), "a verdict was offered while the list is read again");
        if (!(await until(() => evaluate(`[...document.querySelectorAll('${LENS} .review-verdicts .btn')].every((b) => !b.disabled)`), 8))) failed("the verdicts did not come back once the list was read again");
      } finally {
        holdReview = 0;
      }
    },
    expect: [`${LENS} .review-draft-bar .review-verdicts`],
    close: async () => {},
  });
  await screen("changes-columns", {
    open: async () => {
      if (await narrowLens()) {
        // REM-49 AC-003: a narrow lens is always one column: no switch, the stored pref changes nothing, s does nothing
        check(!(await present(`${LENS} .review-nav`)), "a narrow lens still shows the list column");
        await setPref("review.split", true);
        await sleep(200);
        check((await count(`${LENS} .review-detail .review-diff.columns`)) === 0, "a narrow lens drew two columns from the stored pref");
        await key("s", "KeyS");
        await sleep(200);
        check((await count(`${LENS} .review-detail .review-diff.columns`)) === 0, "s turned a narrow lens into two columns");
        await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: pass.height, deviceScaleFactor: 1, mobile: true });
        if (!(await until(async () => (await present(`${LENS} .review-nav`)) && (await count(`${LENS} .review-detail .review-diff.columns`)) === 1, 4))) failed("widening the lens did not bring the list and the stored two columns back");
        await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
        if (!(await until(async () => (await present(`${LENS}.is-narrow`)) && !(await present(`${LENS} .review-nav`)) && (await count(`${LENS} .review-detail .review-diff.columns`)) === 0, 4))) failed("narrowing the lens again did not give way to one column");
      } else {
        check((await count(`${LENS} .review-detail .review-diff.columns`)) === 1, "a wide lens did not open in two columns");
        await menuChoice("columns");
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-diff.columns`)) === 0, 3))) failed("the columns switch did not switch to one column");
        await key("s", "KeyS");
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-diff.columns`)) === 1, 3))) failed("s did not bring the two columns back");
      }
    },
    expect: [`${LENS} .review-detail .review-hunk`],
    close: async () => {
      // the phone pass's metrics are put back to its own size even if a check above failed
      if (pass.phone) await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
    },
  });
  // the 22-theme sweep of the source column, on the first desk pass alone
  if (pass === PASSES.find((p) => !p.phone)) await codeContrastSweep();
  await screen("changes-unfold", {
    open: async () => {
      const before = await diffRows();
      await tap(await mark(`document.querySelectorAll('${LENS} .review-detail .review-hunk')[1]?.querySelector('.hunk-unfold button')`, "unfold"));
      if (!(await until(async () => (await diffRows()) > before, 5))) failed(`no line unfolded above the second hunk: ${before} rows still`);
    },
    expect: [`${LENS} .review-hunk`],
    close: async () => {},
  });
  await screen("changes-scroll", {
    open: async () => {
      // REM-49 AC-006: n walks to the second hunk; the detail scrolls to its last line, clear of its edge and the foot
      await key("ArrowDown", "ArrowDown");
      await key("n", "KeyN");
      if (!(await until(() => evaluate(`(() => { const hunks = [...document.querySelectorAll('${LENS} .review-detail .review-hunk')]; return hunks.length >= 2 && hunks[1].contains(document.activeElement); })()`), 3))) failed("n did not move the focus to the second hunk");
      await evaluate(`(() => { const d = document.querySelector('${LENS} .review-detail'); d.scrollTop = d.scrollHeight; return true; })()`);
      await sleep(200);
      const fit = await evaluate(`(() => { const d = document.querySelector('${LENS} .review-detail'); const bar = document.querySelector('${LENS} .review-draft-bar'); const lines = [...d.querySelectorAll('.fv-line')]; const last = lines[lines.length - 1]?.getBoundingClientRect(); const db = d.getBoundingClientRect(); const foot = bar?.getBoundingClientRect(); const doc = document.scrollingElement; const over = [...document.querySelectorAll("body *")].filter((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > innerHeight + 0.5; }).map((el) => { const r = el.getBoundingClientRect(); return el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).slice(0, 3).join(".") : "") + "@" + Math.round(r.top) + "-" + Math.round(r.bottom) + ":" + getComputedStyle(el).position + (el.closest(".review-detail") ? ":detail" : "") + (el.closest(".lens-pane[hidden]") ? ":hidden" : ""); }).slice(0, 8); return { inside: !!last && last.bottom <= db.bottom + 0.5, clear: !!last && !!foot && last.bottom <= foot.top + 0.5, noX: doc.scrollWidth <= innerWidth, noY: doc.scrollHeight <= innerHeight, scrolled: d.scrollTop > 0, docH: doc.scrollHeight, winH: innerHeight, bodyH: document.body.scrollHeight, rootH: document.documentElement.scrollHeight, rootOverflow: getComputedStyle(document.documentElement).overflowY, bodyOverflow: getComputedStyle(document.body).overflowY, over }; })()`);
      check(fit.scrolled, "the detail did not scroll to its end");
      check(fit.inside && fit.clear, `the last line is not clear of the detail's edge and the foot: ${JSON.stringify(fit)}`);
      check(fit.noX && fit.noY, `the page overflows: ${JSON.stringify(fit)}`);
    },
    expect: [`${LENS} .review-detail .review-hunk`],
    close: async () => {},
  });
  await screen("changes-long", {
    open: async () => {
      // REM-49 AC-007 and AC-010: a long line scrolls inside its one-column diff (the two columns wrap their lines),
      // the page keeps its width, and a file with no collision shows no collision note
      if (!(await narrowLens()) && (await count(`${LENS} .review-detail .review-diff.columns`)) === 1) {
        await menuChoice("columns");
        if (!(await until(async () => (await count(`${LENS} .review-detail .review-diff.columns`)) === 0, 3))) failed("the columns switch did not switch to one column for the long line");
      }
      await pick("src/new.ts");
      if (!(await until(() => present(`${LENS} .review-detail .review-diff .fv-line.add`), 6))) throw new Error("src/new.ts shows no diff");
      const wide = await evaluate(`(() => { const diff = document.querySelector('${LENS} .review-detail .review-diff'); const doc = document.scrollingElement; return { scroll: diff.scrollWidth, client: diff.clientWidth, page: doc.scrollWidth, win: innerWidth }; })()`);
      check(wide.scroll > wide.client + 1, `the long line does not scroll inside its diff: ${JSON.stringify(wide)}`);
      check(wide.page <= wide.win, `the long line widened the page: ${JSON.stringify(wide)}`);
      check(!(await present(`${LENS} .review-detail .review-file-collision`)), "a file with no collision shows a collision note");
    },
    expect: [`${LENS} .review-detail .review-diff`],
    close: async () => {
      // the desk goes back to its two columns for the screens after
      if (!(await narrowLens()) && (await count(`${LENS} .review-detail .review-diff.columns`)) === 0) {
        await menuChoice("columns");
        await until(async () => (await count(`${LENS} .review-detail .review-diff.columns`)) === 1, 3);
      }
    },
  });
  await screen("changes-comment", {
    open: async () => {
      await pick("src/app.go");
      if (!(await until(() => present(`${LENS} .review-detail .review-diff .fv-line.commentable.add`), 6))) throw new Error("src/app.go shows no added line");
      await tap(await mark(`document.querySelector('${LENS} .review-detail .review-diff .fv-line.commentable.add')`, "added-line"));
      if (!(await until(() => present(`${LENS} .review-detail .review-comment textarea`), 3))) throw new Error("no comment box under the line");
      await send("Input.insertText", { text: "Say hello to the world in one place only." });
      await tap(`${LENS} .review-detail .review-comment button[type=submit]`);
      if (!(await until(() => present(`${LENS} .review-detail .review-note`), 3))) failed("the comment did not join the draft");
      check((await rowTag("src/app.go", ".review-tag-comments")) === "1", "the file's row does not count its comment");
      check(await present(`${LENS} .review-draft-bar .review-draft-count svg`), "the draft bar does not say there is a comment");
      // REM-49 AC-008: another file selected and back, the note is still under its row
      await pick("docs/notes.md");
      if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("docs/notes.md"), 6))) failed("docs/notes.md was not selected");
      await pick("src/app.go");
      if (!(await until(() => present(`${LENS} .review-detail .review-hunk .review-note`), 6))) failed("the draft note did not stay under its row after another file and back");
    },
    expect: [`${LENS} .review-draft-bar`],
    close: async () => {
      await tap(`${LENS} .review-detail .review-note .icon-btn`);
      await until(async () => !(await present(`${LENS} .review-detail .review-note`)), 3);
    },
  });
  await screen("changes-collisions", {
    open: async () => {
      // REM-49 AC-010: the collisions open on demand, and the selected file's note says which base lines and which checkout
      if (!(await until(() => present(`${LENS} .review-detail .review-file-collision`), 6))) throw new Error("no collision note above src/app.go");
      const note = await evaluate(`document.querySelector('${LENS} .review-detail .review-file-collision')?.textContent ?? ""`);
      check(/6.12/.test(note) && /main/.test(note) && /feature-x/.test(note), `the collision note does not name the lines, the base and the peer: ${note}`);
      // REM-70: the note is one line, and its disclosure reads which workspace lands first
      const why = `${LENS} .review-detail .review-file-collision .review-file-collision-why`;
      if (!(await until(() => present(why), 3))) throw new Error("no Who lands first in the collision note");
      check(await evaluate(`document.querySelector(${JSON.stringify(why)})?.getAttribute("aria-expanded") === "false"`), "the collision order starts open");
      check(await evaluate(`document.querySelector(${JSON.stringify(`${LENS} .review-detail .review-file-collision .review-file-collision-order`)})?.hidden === true`), "the collision order shows while its disclosure is closed");
      const noteLine = await evaluate(`(() => { const box = document.querySelector(${JSON.stringify(`${LENS} .review-detail .review-file-collision`)}); const line = box?.querySelector(".review-file-collision-line"); if (!box || !line) return null; const s = getComputedStyle(box); return { height: box.getBoundingClientRect().height, lineHeight: parseFloat(s.lineHeight), pad: parseFloat(s.paddingTop) + parseFloat(s.paddingBottom) }; })()`);
      check(!!noteLine && noteLine.height <= noteLine.lineHeight * 1.6 + noteLine.pad + 1.5, `the closed collision note is not one line: ${JSON.stringify(noteLine)}`);
      await tap(why);
      if (!(await until(() => evaluate(`document.querySelector(${JSON.stringify(`${LENS} .review-detail .review-file-collision .review-file-collision-order`)})?.hidden === false`), 3))) failed("Who lands first did not show the order");
      check(await evaluate(`document.querySelector(${JSON.stringify(why)})?.getAttribute("aria-expanded") === "true"`), "the order toggle does not say it is open");
      const order = await evaluate(`document.querySelector(${JSON.stringify(`${LENS} .review-detail .review-file-collision .review-file-collision-order`)})?.textContent ?? ""`);
      check(/lands first|вливается первым|Сначала влейте/i.test(order), `the opened collision order reads ${JSON.stringify(order)}`);
      await tap(why);
      if (!(await until(() => evaluate(`document.querySelector(${JSON.stringify(`${LENS} .review-detail .review-file-collision .review-file-collision-order`)})?.hidden === true`), 3))) failed("Who lands first did not hide the order again");
      const toggle = `${LENS} .review-risk-toggle.is-collisions`;
      if (!(await until(() => present(toggle), 4))) throw new Error("the risk strip does not count the collisions");
      check(/\b2\b/.test(await evaluate(`document.querySelector('${toggle}')?.textContent ?? ""`)), "the collision toggle does not count two");
      check(await evaluate(`document.querySelector('${toggle}')?.getAttribute("aria-expanded") === "false"`), "the collisions panel starts open");
      check(!(await present(`${LENS} .review-collision`)), "the collisions show while their disclosure is closed");
      await tap(toggle);
      if (!(await until(() => present(`${LENS} .review-collision`), 4))) failed("the collisions panel did not open");
      check(await evaluate(`document.querySelector('${toggle}')?.getAttribute("aria-expanded") === "true"`), "the collision toggle does not say it is open");
      check((await count(`${LENS} .review-risk-panel .review-collision`)) === 2, `the collisions panel lists ${await count(`${LENS} .review-risk-panel .review-collision`)} collisions, not 2`);
      check(/feature-x/.test(await evaluate(`document.querySelector('${LENS} .review-risk-panel .review-collision')?.textContent ?? ""`)), "a collision does not name the other workspace");
    },
    expect: [`${LENS} .review-risk-panel .review-collision`],
    close: async () => {
      await tap(`${LENS} .review-risk-toggle.is-collisions`);
      await until(async () => !(await present(`${LENS} .review-collision`)), 3);
    },
  });
  await screen("changes-opinion", {
    open: async () => {
      // REM-49 AC-011: the second opinion stands in the risk strip as one line until opened; a comment adopted joins the draft
      const toggle = `${LENS} .review-risk-toggle.is-opinion`;
      if (!(await until(() => present(toggle), 6))) throw new Error("the risk strip does not name the second opinion");
      const words = await evaluate(`document.querySelector('${toggle}')?.textContent ?? ""`);
      check(/Codex/.test(words) && /\b4\b/.test(words), `the second opinion's disclosure does not name the reviewer and how many comments stand: ${words}`);
      check(await evaluate(`document.querySelector('${toggle}')?.getAttribute("aria-expanded") === "false"`), "the second opinion's disclosure starts open");
      check(!(await present(`${LENS} .opinion-block`)), "the opinion block shows while its disclosure is closed");
      await tap(toggle);
      if (!(await until(() => present(`${LENS} .opinion-block`), 6))) throw new Error("no second opinion block");
      check((await count(`${LENS} .opinion-apart .review-opinion`)) === 1, "the comment on a file the lens does not list is not listed apart");
      check((await count(`${LENS} .review-detail .review-diff .review-opinion`)) === 3, `src/app.go carries ${await count(`${LENS} .review-detail .review-diff .review-opinion`)} of its 3 comments`);
      check((await count(`${LENS} .review-detail .review-orphans .review-opinion`)) === 1, "the comment on a line the diff does not show is not listed under it");
      check((await rowTag("src/app.go", ".review-tag-opinion")) === "3", "the file's row does not count the second opinion's comments");
      await tap(await mark(`document.querySelector('${LENS} .review-detail .review-hunk .review-opinion .btn')`, "adopt"));
      if (!(await until(() => present(`${LENS} .review-detail .review-hunk .review-note`), 4))) failed("an adopted comment did not join the draft under its row");
      check((await rowTag("src/app.go", ".review-tag-comments")) === "1", "an adopted comment did not join the draft");
      if (!(await until(async () => (await count(`${LENS} .review-detail .review-diff .review-opinion`)) === 2, 3))) failed("an adopted comment stayed among the second opinion's");
    },
    expect: [`${LENS} .opinion-block`],
    close: async () => {
      await tap(`${LENS} .review-detail .review-note .icon-btn`);
      await until(async () => !(await present(`${LENS} .review-detail .review-note`)), 3);
      await tap(`${LENS} .review-risk-toggle.is-opinion`);
      await until(async () => !(await present(`${LENS} .opinion-block`)), 3);
    },
  });
  await screen("changes-opinion-dialog", {
    open: async () => menuChoice("second-opinion"),
    expect: [".modal .sel", ".modal .deny-switch"],
  });
  // undoing the agent's last turn: every kind of file, the commit offered as a revert, the push it already went out in
  await screen("changes-undo", {
    open: async () => {
      await menuChoice("undo");
      if (!(await until(async () => (await count(".modal .undo-files .pick-row")) === 5, 6))) failed(`the undo lists ${await count(".modal .undo-files .pick-row")} files, not 5`);
      check(await present(".modal .undo-revert input:checked"), "the turn's commit is not offered as a revert");
      check(await present(".modal .notice.warn"), "the dialog does not say the commit was pushed already");
      check(await evaluate(`document.querySelector('.modal .btn.danger')?.disabled === false`), "Undo this turn is held back");
    },
    expect: [".modal .undo-files", ".modal .undo-commit-list"],
  });
  await screen("changes-verdict", {
    open: async () => {
      const foot = await evaluate(`[...document.querySelectorAll('${LENS} .review-verdicts .btn')].map((b) => b.textContent.trim())`);
      check(JSON.stringify(foot) === JSON.stringify(pass.lang === "ru" ? ["Отклонить…", "Одобрить…"] : ["Reject…", "Approve…"]), `the verdict buttons read ${JSON.stringify(foot)}`);
      await tap(`${LENS} .review-verdicts .btn:not(.primary)`);
    },
    expect: [".modal textarea"],
  });
  await screen("changes-secrets", {
    open: async () => {
      check(await present(`${LENS} .review-secret`), "the strip does not warn of the token in .claude/settings.local.json");
      await tap(`${LENS} .review-verdicts .btn.primary`);
      if (!(await until(() => present(".modal .verdict-ask"), 3))) throw new Error("the approval offers no commit");
      await tap(await mark(`document.querySelectorAll('.modal .verdict-ask')[1]`, "ask-commit"));
      if (!(await until(() => present(".modal .secret-check.is-found"), 6))) throw new Error("the secret check did not report its findings");
      check((await count(".modal .secret-finding")) === 2, `the dialog lists ${await count(".modal .secret-finding")} findings, not 2`);
      check(await evaluate(`document.querySelector('.modal button[type=submit]')?.disabled === true`), "Approve & commit is not held back by the findings");
      check(await present(".modal .review-send-anyway"), "no Send anyway beside the held button");
      check(await evaluate(`document.querySelectorAll('.modal .secret-finding:disabled').length === 1`), "the keystore, which has no row, is offered as a jump");
      const inside = `(() => { const box = document.querySelector('.modal').getBoundingClientRect(); return [...document.querySelectorAll('.modal .modal-actions .btn')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; }); })()`;
      check(await evaluate(inside), "Cancel, Send anyway and the held approval run past the dialog's edge");
    },
    expect: [".modal .secret-check"],
    close: async () => {},
  });
  // Send anyway asks first, naming how many: the confirm is only looked at, never answered — nothing is sent
  await screen("changes-send-anyway", {
    open: async () => {
      await tap(".modal .review-send-anyway");
      if (!(await until(() => present(".confirm-text"), 3))) throw new Error("Send anyway went without a confirm");
      check(/\b2\b/.test(await evaluate(`document.querySelector('.confirm-text')?.textContent ?? ""`)), "the confirm does not say how many findings");
    },
    expect: [".confirm-text"],
    close: async () => {
      await tap(await mark(`[...document.querySelectorAll('.modal')].pop()?.querySelector('.modal-actions .btn:not(.danger)')`, "confirm-cancel"));
      if (!(await until(async () => !(await present(".confirm-text")), 3))) failed("Cancel did not close the confirm");
    },
  });
  await screen("changes-secret-row", {
    open: async () => {
      // REM-49 AC-015: a finding's click gives the dialog's place to its row, selected in the detail, centred and focused
      await tap(".modal .secret-finding:not(:disabled)");
      if (!(await until(async () => !(await present(".modal")), 3))) failed("a finding's click did not give the dialog's place to its row");
      if (!(await until(async () => !(await present(".review-picker")), 3))) failed("the file picker stayed over the diff");
      if (!(await until(() => present(`${LENS} .review-detail .fv-line.secret`), 6))) failed("the finding's row is not marked in the diff");
      if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("src/app.go"), 4))) failed("the finding did not select src/app.go");
      if (!(await until(() => evaluate(`!!document.activeElement?.classList?.contains("fv-line") && document.activeElement.classList.contains("secret")`), 4))) failed("the finding did not put the focus on its secret line");
      check(await inView(`document.activeElement`, "secret-line"), "the secret line is not wholly inside the detail's view");
      check((await rowTag("src/app.go", ".review-tag-secret")) === "1", "the file's row does not count its secret");
    },
    expect: [`${LENS} .fv-line.secret`],
  });
  await screen("changes-secret-strip", {
    open: async () => {
      // REM-49 AC-009: title and line, today's advice unfolded by How to fix, dismissed until the notes change — never the secret
      if (!(await until(() => present(`${LENS} .review-secret`), 4))) throw new Error("the possible-secret warning is not in the strip");
      const strip = `${LENS} .review-secret`;
      const words = await evaluate(`document.querySelector('${strip}')?.textContent ?? ""`);
      check((await evaluate(`document.querySelector(${JSON.stringify(`${strip} .review-secret-title`)})?.textContent ?? ""`)).length > 0, "the warning has no title");
      check(/\.claude\/settings\.local\.json:\d+/.test(words), `the warning does not name the settings file and line: ${words}`);
      check(!(await present(`${strip} .review-secret-details`)), "the warning's advice shows before it is asked for");
      check(await evaluate(`document.querySelector(${JSON.stringify(`${strip} .review-secret-fix`)})?.getAttribute("aria-expanded") === "false"`), "How to fix starts open");
      await tap(`${strip} .review-secret-fix`);
      if (!(await until(() => present(`${strip} .review-secret-details`), 3))) failed("How to fix did not unfold the advice");
      check(/git rm --cached/.test(await evaluate(`document.querySelector(${JSON.stringify(`${strip} .review-secret-details`)})?.textContent ?? ""`)), "the unfolded advice does not say what to do");
      check(!(await evaluate(`document.querySelector('${LENS}')?.innerText.includes(${JSON.stringify(shuffledKey(40))}) ?? false`)), "the lens shows the token's value");
      await tap(`${strip} .icon-btn`);
      if (!(await until(async () => !(await present(strip)), 3))) failed("Dismiss did not set the warning aside");
    },
    expect: [`${LENS} .review-detail-head`],
    close: async () => {},
  });
  await screen("changes-file", {
    open: async () => {
      await tap(`${LENS} .review-detail-head .review-open`);
      if (!(await until(async () => (await count(".fv .fv-code:not(.fv-diff) .hl-keyword")) > 0, 5))) failed("the file viewer does not colour the Go file");
    },
    expect: [".fv .fv-head"],
    settle: 600,
    close: async () => {},
  });
  await screen("changes-file-diff", {
    open: async () => {
      await tap(".fv .fv-tabs button:last-child");
      if (!(await until(async () => (await count(".fv .fv-diff .fv-line.add .hl-string")) > 0, 5))) failed("the file viewer's Changes tab does not colour the added line");
    },
    expect: [".fv .fv-diff"],
    close: async () => {
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".fv")), 3))) failed("Esc did not close the file viewer");
    },
  });
  await stagingScreens();
  await palette("lens:terminal");
}

// a row of a group by its key, its own button for an action, and the files a group lists — the list is shown first on
// a narrow lens, where its rows stand in the picker
const inGroup = async (group) => {
  await listShown();
  return count(`${await listBox()} .review-group.is-${group} .review-file`);
};
const rowOf = async (key) => {
  await listShown();
  return `${await listBox()} .review-file[data-key=${JSON.stringify(key)}]`;
};
const actionOf = async (key, action) => `${await rowOf(key)} .review-act.is-${action}`;
const gitStatus = () => execFileSync("git", ["status", "--porcelain=v1"], { cwd: appDir, encoding: "utf8" });
// pressRow presses a row's button: the pointer over the row first, where its counts give way to its buttons
async function pressRow(key, action) {
  await listShown();
  await hover(`${await rowOf(key)} .review-file-row`);
  await tap(await actionOf(key, action));
}

// stagingScreens are the lens as a client of the repository: the tree, the commits not on origin/main and the scope
// against the base on the seeded work; then, with the agents in the repository dressed at rest, a file staged through
// the lens and back (the e2e's own throwaway repository, put back each pass), the commit box held by the secret check,
// and a conflict through a faked summary; the agents are dressed at work again afterwards
async function stagingScreens() {
  await screen("changes-tree", {
    open: async () => {
      await menuChoice("tree");
      await listShown();
      const box = await listBox();
      if (!(await until(async () => (await count(`${box} .review-folder`)) === 3, 3))) failed(`the tree shows ${await count(`${box} .review-folder`)} folders, not docs/ and src/ twice`);
      check((await count(`${box} .review-file`)) === CHANGED.length, "a folder of the tree hides its files");
    },
    expect: [".review-folder"],
    close: async () => {
      await listHidden();
      await menuChoice("tree");
      if (!(await until(async () => (await menuChecked("tree")) === "false", 3))) failed("the tree switch did not turn off");
    },
  });
  await screen("changes-outgoing", {
    open: async () => {
      await listShown();
      const box = await listBox();
      check(/origin\/main/.test(await evaluate(`document.querySelector(${JSON.stringify(`${box} .review-group.is-outgoing .review-group-title`)})?.textContent ?? ""`)), "the group does not name origin/main");
      await tap(`${box} .review-outgoing-head`);
      if (!(await until(async () => (await count(`${box} .review-outgoing.open .review-file`)) === 1, 6))) throw new Error("the commit's files did not open");
      await tap(await mark(`document.querySelector(${JSON.stringify(`${box} .review-outgoing.open .review-file-head`)})`, "commit-file"));
      if (!(await until(() => present(`${LENS} .review-detail .review-hunk`), 6))) failed("the commit's file did not open on its diff");
      if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).includes("README.md"), 4))) failed("the commit's file is not the one selected");
    },
    expect: [`${LENS} .review-detail .review-hunk`],
    close: async () => {
      // the picker closed on the pick and took the commit's unfolded state with it; at a desk it stays to be folded
      if (await present(".review-outgoing.open .review-outgoing-head")) await tap(".review-outgoing.open .review-outgoing-head");
      await sleep(200);
    },
  });
  await screen("changes-base", {
    open: async () => {
      await listHidden();
      await chooseScope("scope-base");
      await listShown();
      const box = await listBox();
      if (!(await until(async () => (await count(`${box} .review-group.is-base .review-file`)) === CHANGED.length + 1, 8))) failed(`vs base lists ${await count(`${box} .review-group.is-base .review-file`)} files, not ${CHANGED.length + 1}`);
      check(/origin\/main/.test(await evaluate(`document.querySelector(${JSON.stringify(`${box} .review-base-line`)})?.textContent ?? ""`)), "the list does not name the base");
      check(!(await present(".review-act")) && !(await present(".commit-box")), "the base scope offers a write");
      check((await evaluate(`document.querySelector('${LENS} .review-detail-path')?.textContent ?? ""`)).length > 0, "the base scope selected no file");
    },
    expect: [".review-base-line"],
    close: async () => {
      await listHidden();
      await chooseScope("scope-uncommitted");
      await listShown();
      await until(async () => (await count(`${await listBox()} .review-group.is-unstaged`)) > 0, 5);
      await listHidden();
    },
  });
  const atWork = { ...DRESS };
  for (const paneId of Object.keys(DRESS)) if (DRESS[paneId].radar?.state === "working" || DRESS[paneId].radar?.state === "blocked") DRESS[paneId] = { ...DRESS[paneId], radar: { ...DRESS[paneId].radar, state: "idle" } };
  try {
    await screen("changes-stage", {
      open: async () => {
        await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=changes` });
        if (!(await until(() => present(`${LENS} .review-head`), 15))) throw new Error("the lens did not come back on the repository's work");
        await listShown();
        if (!(await until(async () => (await inGroup("unstaged")) === 1, 8))) throw new Error("the lens did not come back on the repository's work");
        const stage = await actionOf("unstaged:src/app.go", "stage");
        if (!(await until(() => evaluate(`(() => { const button = document.querySelector(${JSON.stringify(stage)}); return !!button && button.getAttribute("aria-disabled") !== "true"; })()`), 6))) throw new Error("Stage is held back with no agent at work");
        await pressRow("unstaged:src/app.go", "stage");
        if (!(await until(async () => (await inGroup("staged")) === 3 && !(await present(".review-group.is-unstaged")), 8))) failed("src/app.go did not move to Staged");
        check(/^M {2}src\/app\.go$/m.test(gitStatus()), `git does not have src/app.go staged: ${gitStatus()}`);
      },
      expect: [".review-group.is-staged"],
      close: async () => {
        await pressRow("staged:src/app.go", "unstage");
        if (!(await until(async () => (await inGroup("unstaged")) === 1, 8))) failed("Unstage did not put src/app.go back");
      },
    });
    await screen("changes-commit", {
      open: async () => {
        await listShown();
        const box = await listBox();
        await evaluate(`document.querySelector(${JSON.stringify(`${box} .commit-message`)})?.focus()`); // the toast of the stage just undone may still lie over the box on a phone
        await send("Input.insertText", { text: "Say hello to the world" });
        if (!(await until(() => present(`${box} .commit-box .secret-check.is-found`), 8))) failed("the secret check does not stand before the commit");
        check(await evaluate(`document.querySelector(${JSON.stringify(`${box} .commit-go`)})?.disabled === true`), "Commit is not held back by the findings");
        check(await present(`${box} .commit-anyway`), "no Commit anyway… beside the held button");
        await evaluate(`document.querySelector(${JSON.stringify(`${box} .commit-box`)})?.scrollIntoView({ block: "center" })`);
      },
      expect: [".commit-box .secret-check"],
      close: async () => {
        const box = await listBox();
        // the message taken out again, so the next pass's box starts empty: React hears the field's own input event
        await evaluate(`(() => { const field = document.querySelector(${JSON.stringify(`${box} .commit-message`)}); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ""); field.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await until(async () => !(await present(".commit-box .secret-check")), 3);
      },
    });
    await screen("changes-conflict", {
      open: async () => {
        fakeConflict = true;
        await listHidden();
        await menuChoice("look-again");
        await listShown();
        const box = await listBox();
        if (!(await until(async () => (await count(`${box} .review-group.is-conflict .review-file`)) === 1, 6))) throw new Error("the faked conflict is not listed apart");
        check(await present(".review-group.is-conflict .review-conflict-kind"), "the conflict does not say its kind");
        check(await evaluate(`document.querySelector(${JSON.stringify(`${box} .commit-go`)})?.disabled === true`), "Commit is offered over a conflict");
        await tap(await fileHeadAt("src/clash.go"));
        if (!(await until(() => present(`${LENS} .review-detail .conflict-view .fv-line.yours`), 6))) failed("the conflict's blocks are not drawn");
        check(await present(`${LENS} .review-detail .conflict-view .fv-line.marker`), "the markers are not on their band");
        check((await count(`${LENS} .review-detail .conflict-view.columns`)) === (pass.phone ? 0 : 1), "yours and incoming are not side by side at a desk");
        await evaluate(`document.querySelector('${LENS} .review-detail .conflict-view')?.scrollIntoView({ block: "center" })`);
      },
      expect: [`${LENS} .conflict-view`],
      close: async () => {
        fakeConflict = false;
        await listHidden();
        await menuChoice("look-again");
        await listShown();
        await until(async () => !(await present(".review-group.is-conflict")), 5);
        await listHidden();
      },
    });
  } finally {
    DRESS = atWork;
    await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=changes` });
    await until(() => present(`${LENS} .review-head`), 15);
  }
}


// ---- the project's files: the files rail's tree, a row's menu, the file viewer's changed lines ----

const RAIL = ".footprint";
const treeRow = (path) => `[...document.querySelectorAll('${RAIL} .tree-open')].find((b) => b.title.split("\\n")[0] === ${JSON.stringify(path)})?.closest('.tree-row')`;
const treeMenu = async (path) => {
  await hover(await mark(`${treeRow(path)}?.querySelector('.tree-open')`, "tree-row"));
  await tap(await mark(`${treeRow(path)}?.querySelector('.tree-more')`, "tree-more"));
  if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error(`the menu of ${path} did not open`);
};

// filesScreens draws the Project tab of the files rail on the repository, with git's marks, a folder opened, a row's
// menu, Send to agent (nothing sent) and the light theme's icons — the rail is a desk's — then, on every pass, the file
// viewer's changed lines with the old ones shown in place, opened from the tree at a desk and from the Changes lens on a phone
async function filesScreens() {
  await onAgents();
  if (!pass.phone) {
    await screen("files-tree", {
      open: async () => {
        await palette("lens:chat");
        if (!(await present(".footprint"))) await tap(".panel-toggle");
        if (!(await until(() => present(`${RAIL} .footprint-tabs`), 5))) throw new Error("the files rail did not open for its tree");
        await tap(`${RAIL} .footprint-tabs [data-tab="project"]`);
        if (!(await until(() => evaluate(`!!(${treeRow("src")})`), 10))) throw new Error("the Project tab lists no src folder");
        check(await evaluate(`!!${treeRow("src")}?.querySelector('.tree-dot.on')`), "src, holding changes, wears no dot");
        check(await evaluate(`!!${treeRow("old.txt")}?.classList.contains('is-gone')`), "the deleted old.txt is not listed as gone");
        check(await evaluate(`!!${treeRow("build")}?.classList.contains('is-ignored')`), "the ignored build folder is not dimmed");
        check(await evaluate(`!!${treeRow("latest.md")}?.querySelector('.tree-link')`), "the link latest.md wears no link mark");
        check((await count(`${RAIL} .file-icon[data-icon="folder-src"]`)) === 1, "src wears no src folder icon");
      },
      expect: [`${RAIL} .tree-row.tone-changed`],
      close: async () => {},
    });
    await screen("files-tree-folder", {
      open: async () => {
        await tap(await mark(`${treeRow("src")}?.querySelector('.tree-open')`, "tree-src"));
        if (!(await until(() => evaluate(`!!(${treeRow("src/app.go")})`), 6))) throw new Error("src did not open");
        check(await evaluate(`!!${treeRow("src/app.go")}?.classList.contains('tone-changed') && !!${treeRow("src/new.ts")}?.classList.contains('tone-added')`), "src's files do not wear their marks");
      },
      expect: [`${RAIL} .tree-group.nested .tree-row`],
      close: async () => {},
    });
    await screen("files-tree-menu", {
      open: async () => {
        await treeMenu("src/app.go");
        check((await count(".menu .menu-item")) === 6, `the row's menu has ${await count(".menu .menu-item")} rows, not 6`);
      },
      expect: [".menu"],
    });
    await screen("files-tree-send", {
      open: async () => {
        await treeMenu("src/app.go");
        await tap(await mark(`[...document.querySelectorAll(".menu .menu-item")].pop()`, "send-row"));
        if (!(await until(() => present(".modal .send-about"), 4))) throw new Error("Send to agent did not open its dialog");
        check(await evaluate(`document.querySelector(".modal .send-about")?.textContent.endsWith(${JSON.stringify(`${appDir}/src/app.go`)})`), "the dialog does not name the file's path");
      },
      expect: [".modal textarea", ".modal .send-about"],
    });
    await screen("files-tree-light", {
      open: async () => {
        await palette("theme-light");
        if (!(await until(() => evaluate(`document.documentElement.dataset.theme === "light"`), 4))) throw new Error("the page did not turn light");
        if (!(await until(async () => (await count(`${RAIL} .file-icon[data-icon="toml_light"]`)) === 1, 4))) failed("app.toml does not wear the light theme's icon");
      },
      expect: [`${RAIL} .tree-row`],
      close: async () => {
        await palette("theme-dark");
        if (!(await until(() => evaluate(`document.documentElement.dataset.theme === "dark"`), 4))) failed("the page did not turn dark again");
      },
    });
  }
  await screen("file-lines", {
    open: async () => {
      if (pass.phone) {
        await palette("lens:changes");
        await until(() => present(`${LENS} .review-detail-head`), 8);
        await pick("src/app.go");
        if (!(await until(() => present(`${LENS} .review-detail .fv-line.walk`), 6))) throw new Error("src/app.go did not open in the detail");
        await tap(await mark(`document.querySelector('${LENS} .review-detail-head .review-open')`, "open-file"));
      } else await tap(await mark(`${treeRow("src/app.go")}?.querySelector('.tree-open')`, "tree-file"));
      if (!(await until(() => present(".fv .fv-gutter .fv-line.is-changed"), 6))) throw new Error("the file viewer marks no changed line");
      await tap(".fv .fv-toggle");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".fv .fv-line.is-old")].some((l) => l.textContent.includes('"hello"'))`), 4))) failed("the old line does not show in place");
    },
    expect: [".fv .fv-line.is-old"],
    close: async () => {
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".fv")), 3))) failed("Esc did not close the file viewer");
      if (!pass.phone) {
        await tap(`${RAIL} .footprint-tabs [data-tab="agent"]`);
        if (await present('.panel-toggle[aria-pressed="true"]')) await tap(".panel-toggle");
        if (!(await until(async () => !(await present(".footprint")), 4))) failed("the Files button did not close the rail after its screens");
      }
      await palette("lens:terminal");
    },
  });
}

// changesFlow runs once, after the passes: the Review mode lists the repository, Viewed marks stay on the device
// while Mark reviewed moves the baseline, an edit after the look is fresh again and clears its file's mark, a commit
// is listed, and a commit of reviewed work reads as reviewed
async function changesFlow() {
  where = `${pass.name} › changes-flow`;
  const lens = async () => {
    await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=changes` });
    if (!(await until(() => present(`${LENS} .review-head`), 15))) throw new Error("the Changes lens did not come up");
  };
  const lookAgain = async () => {
    // an edit, or the mark before it, makes the lens read the folder again: its head comes back once the read does
    if (!(await until(() => present(`${LENS} .review-head`), 15))) throw new Error("the Changes head did not come back");
    await listHidden();
    await menuChoice("look-again");
    await sleep(400);
  };
  const markReviewed = async () => {
    await listHidden();
    await menuChoice("mark-reviewed");
    await sleep(400);
    const refusal = await evaluate(`document.querySelector('${LENS} .notice.error')?.textContent ?? ""`);
    if (refusal) failed(`Mark reviewed was refused: ${refusal}`);
  };
  const lensState = async () => {
    await listShown();
    const box = await listBox();
    return evaluate(`({ files: document.querySelectorAll(${JSON.stringify(`${box} .review-file`)}).length, fresh: [...document.querySelectorAll(${JSON.stringify(`${box} .review-file.fresh .review-path`)})].map((p) => p.textContent), commits: document.querySelectorAll(${JSON.stringify(`${box} .review-commit`)}).length, seen: document.querySelectorAll(${JSON.stringify(`${box} .review-commit.seen`)}).length, folded: !!document.querySelector(${JSON.stringify(`${box} .review-fold`)}) })`);
  };
  const settles = async (want, what) => {
    const ok = await until(async () => {
      const now = await lensState();
      return Object.entries(want).every(([key, value]) => JSON.stringify(now[key]) === JSON.stringify(value));
    }, 8);
    if (!ok) failed(`${what}: ${JSON.stringify(await lensState())}, wanted ${JSON.stringify(want)}`);
    await listHidden();
  };
  // REM-80: the seen commit's row keeps its subject — a floor above zero it is not squeezed under, and hash, subject, tag and time inside the row
  const seenRowProblem = async (box) => evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(`${box} .review-commit.seen`)});
    if (!row) return "no seen commit row";
    const subject = row.querySelector(".review-commit-subject");
    if (!subject) return "the seen row has no subject";
    const floor = parseFloat(getComputedStyle(subject).minWidth);
    if (!(floor > 0)) return "the subject has no floor";
    const width = subject.getBoundingClientRect().width;
    if (width < floor - 0.5) return "the subject is " + Math.round(width * 10) / 10 + " px wide, under its floor of " + floor + " px";
    const edge = row.getBoundingClientRect();
    for (const [name, selector] of [["hash", "code"], ["subject", ".review-commit-subject"], ["tag", ".review-tag"], ["time", ".review-commit-when"]]) {
      const el = row.querySelector(selector);
      if (!el) return "the seen row has no " + name;
      const r = el.getBoundingClientRect();
      if (r.left < edge.left - 1 || r.right > edge.right + 1)
        return "the " + name + " lies outside the row: " + Math.round(r.left) + ".." + Math.round(r.right) + " in " + Math.round(edge.left) + ".." + Math.round(edge.right);
    }
    return "";
  })()`);

  await palette("mode:review");
  if (!(await until(() => evaluate(`[...document.querySelectorAll('.queue-item')].some((i) => i.textContent.includes("app"))`), 75))) failed("the Review mode never listed the repository with its changes");
  else {
    await tap(await mark(`[...document.querySelectorAll('.queue-item')].find((i) => i.textContent.includes("app"))`, "queue-app"));
    const queue = ".queue-main .review";
    if (!(await until(() => present(`${queue} .review-head`), 8))) failed("the queue's pick does not open the repository's changes");
    else {
      if (await present(`${queue}.is-narrow`)) {
        await tap(`${queue} .review-picker-pick`);
        if (!(await until(() => present(".review-picker"), 4))) failed("the queue's file picker did not open");
      }
      const box = (await present(`${queue}.is-narrow`)) ? ".review-picker" : `${queue} .review-nav`;
      if (!(await until(async () => (await count(`${box} .review-file`)) === CHANGED.length, 8))) failed(`the queue's pick does not show the repository's files: ${await count(`${box} .review-file`)}`);
      if (await present(".review-picker")) await key("Escape", "Escape");
    }
  }
  await lens();
  await settles({ files: CHANGED.length, fresh: CHANGED, commits: 0 }, "before any look");
  // REM-49 AC-013: Viewed is this device's own; Mark reviewed moves the baseline and counts the unchanged as viewed
  await pick("src/app.go");
  if (!(await until(() => present(`${LENS} .review-viewed`), 4))) throw new Error("src/app.go offers no Viewed toggle");
  await tap(`${LENS} .review-viewed`);
  if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-progress')?.textContent ?? ""`)).includes(viewedWords(1)), 3))) failed("Viewing src/app.go did not count one of 4");
  await markReviewed();
  await settles({ files: 0, fresh: [], commits: 0, folded: true }, "after Mark reviewed: every file folded as unchanged since the look");
  if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-progress')?.textContent ?? ""`)).includes(viewedWords(4)), 3))) failed("after Mark reviewed the four files do not count as viewed");
  if (!(await evaluate(`document.querySelector('${LENS} .review-viewed')?.getAttribute("aria-disabled") === "true"`))) failed("a file unchanged since the last look offers a changeable Viewed toggle");
  writeFileSync(`${appDir}/src/app.go`, goLines("hello, world", 43));
  await lookAgain();
  await settles({ files: 1, fresh: ["src/app.go"], folded: true }, "an edit after the look");
  if (!(await until(async () => (await evaluate(`document.querySelector('${LENS} .review-progress')?.textContent ?? ""`)).includes(viewedWords(3)), 3))) failed("the edited file still counts as viewed");
  check(await evaluate(`document.querySelector('${LENS} .review-viewed')?.getAttribute("aria-pressed") === "false"`), "the edited file's Viewed toggle is still on");
  git(appDir, "add", "-A");
  git(appDir, "commit", "-q", "-m", "the work");
  await lookAgain();
  await settles({ files: 0, commits: 1, seen: 0 }, "the work committed with an edit nobody looked at");
  await markReviewed();
  await settles({ files: 0, commits: 0 }, "the commit reviewed");
  writeFileSync(`${appDir}/docs/notes.md`, "# Notes\n\nThe first note.\nA second note, staged.\nA third, reviewed before its commit.\n");
  await lookAgain();
  await settles({ fresh: ["docs/notes.md"] }, "a new edit");
  await markReviewed();
  git(appDir, "commit", "-q", "-am", "the reviewed note");
  await lookAgain();
  await settles({ files: 0, commits: 1, seen: 1 }, "a commit of work already reviewed");
  await listShown();
  const seenProblem = await seenRowProblem(await listBox());
  check(seenProblem === "", `the seen commit's row: ${seenProblem}`);
  await listHidden();
  say("changes flow: the queue, a look, Viewed, Mark reviewed, an edit after it, a commit, a commit of reviewed work");
}

// worktreeFlow runs once, after the Changes flow: a clean worktree's workspace closed takes its folder and branch with
// it, one with an uncommitted file keeps its folder, the leftovers dialog lists that one, and once clean removes it
// previewFlow runs once: the dev server in the repository is listed for its workspace, remuda's own ports are not;
// Open serves it on a port of the cockpit's (another number, since the server holds its own on this host) to the
// signed-in caller alone, a port nothing listens on is refused, and Close shuts it
async function previewFlow() {
  where = `${pass.name} › preview-flow`;
  const listed = await api("GET", "/api/previews?machine=local");
  const mine = listed.listeners.find((l) => l.port === devPort);
  check(mine?.workspace === app.id && mine?.label === "http.server", `the dev server is listed as ${JSON.stringify(mine)}`);
  check(!listed.listeners.some((l) => ["remuda", "remuda-core", "herdr"].includes(l.command) || l.port === Number(new URL(base).port)), "remuda's or remuda-core's own port is offered as a preview");
  const opened = await api("POST", "/api/previews/open", { machine: "local", port: devPort });
  check(opened.local !== devPort && opened.url.endsWith(`:${opened.local}`), `the preview opened as ${JSON.stringify(opened)}`);
  const served = await fetch(`${opened.url}/`, { headers: { Authorization: `Bearer ${token}`, Cookie: "remuda_token=never-forwarded" } });
  check(served.status === 200 && (await served.text()).includes("Directory listing"), `the preview answered ${served.status}`);
  const stranger = await fetch(`${opened.url}/`);
  check(stranger.status === 401 && !(await stranger.text()).includes("Directory listing"), `a caller with no sign-in got ${stranger.status}`);
  const again = await api("POST", "/api/previews/open", { machine: "local", port: devPort });
  check(again.url === opened.url, "a second Open made another preview");
  const nothing = await fetch(`${base}/api/previews/open`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ machine: "local", port: 22 }) });
  check(nothing.status === 404, `a port nothing of the person's listens on answered ${nothing.status}`);
  const shut = await api("DELETE", "/api/previews", { machine: "local", port: devPort });
  check(shut.closed === true, "Close did not shut the preview");
  check(await fetch(`${opened.url}/`).then(() => false, () => true), "a shut preview still answers");
  say(`preview flow: port ${devPort} listed in its workspace, opened on ${opened.local} for the signed-in caller only, shut`);
}

// fakeLists answers the New worktree dialog's open issues and pull requests, which gh would read on the machine: two
// issues, one a pull request works on, and that pull request
async function fakeLists({ requestId }) {
  const body = listsEmpty
    ? { issues: [], prs: [] }
    : {
        issues: [{ number: 198, title: "Saved carts for signed-in shoppers" }, { number: 203, title: "Checkout redesign" }],
        prs: [{ number: 212, title: "Add saved carts", head: "cart-saver", closes: [198] }],
      };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// fakeWorktreeCreate answers POST /api/worktrees as a background create while fakeCreate is on and keeps the body it
// took; any other call and any request with the flag off goes on to the server
async function fakeWorktreeCreate({ requestId, request }) {
  let path = "";
  try {
    path = new URL(request.url).pathname;
  } catch {}
  if (!fakeCreate || request.method !== "POST" || path !== "/api/worktrees") {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  let body = {};
  try {
    body = JSON.parse(request.postData ?? "{}");
  } catch {}
  createdBodies.push(body);
  const answer = { creation: "e2e-more", branch: body.branch ?? "" };
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answer)).toString("base64") });
}

// fakeSchedules answers GET /api/schedules with two fixtures while dressSchedules is on; every other schedules call
// and any request with the flag off goes on to the server
async function fakeSchedules({ requestId, request }) {
  let path = "";
  try {
    path = new URL(request.url).pathname;
  } catch {}
  if (!dressSchedules || request.method !== "GET" || path !== "/api/schedules") {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const body = [
    {
      id: "e2e-sched-1",
      kind: "prompt",
      machine: "local",
      dir: appDir,
      label: "Morning check",
      cron: "0 9 * * *",
      prompt: "look around",
      enabled: true,
      next: iso(now + 2 * 3600e3),
      last_run: iso(now - 3 * 3600e3),
      last_ok: true,
      last_result: "sent to app",
    },
    {
      id: "e2e-sched-2",
      kind: "agent",
      machine: "local",
      dir: appDir,
      label: "Nightly tidy",
      cron: "0 3 * * *",
      prompt: "tidy",
      agent: "claude",
      enabled: false,
      last_run: iso(now - 3600e3),
      last_ok: false,
      last_result: "exit 1",
    },
  ];
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(body)).toString("base64") });
}

// dressSource dresses the repository's read as one whose origin is on GitHub, so the Issue and PR tabs list; the server keeps its own
async function dressSource({ requestId, responseStatusCode }) {
  const reply = await send("Fetch.getResponseBody", { requestId });
  if (responseStatusCode !== 200 || !reply.result) {
    await send("Fetch.continueRequest", { requestId });
    return;
  }
  const answer = JSON.parse(reply.result.base64Encoded ? Buffer.from(reply.result.body, "base64").toString("utf8") : reply.result.body);
  answer.source.github = "example/app";
  if (dressSetupAsk) {
    answer.setup = true;
    answer.settings = { ...(answer.settings ?? {}), setup: "echo e2e-setup", setup_when: "ask" };
  }
  await send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify(answer)).toString("base64") });
}

// worktreeScreens open the New worktree dialog on each tab, project settings, the run button's menu and the remove
// dialog (cancelled), on the repository's main checkout and its linked worktree
async function worktreeScreens() {
  const tab = (mode) => tap(`.new-worktree .nw-tabs [data-mode="${mode}"]`);
  const openDialog = async () => {
    await palette("worktree");
    if (!(await until(() => present(".new-worktree .nw-details"), 6))) throw new Error("the New worktree dialog did not open");
  };
  const createInView = () => evaluate(`(() => { const r = document.querySelector(".new-worktree .nw-create")?.getBoundingClientRect(); return !!r && r.top >= 0 && r.bottom <= innerHeight; })()`);
  await screen("worktree-new", {
    open: async () => {
      await openDialog();
      await tab("new");
      if (!(await until(() => evaluate(`(() => { const note = document.querySelector('.new-worktree .nw-note'); return !!note && !note.classList.contains('is-error') && /\\/app\\/worktree-/.test(note.textContent); })()`), 8))) failed("the New tab's note does not say where the new branch's worktree goes");
      check(await present(".new-worktree .nw-base:not(.is-vacant) .sel"), "a new branch offers no base to start from");
      check(await present(".new-worktree .nw-confirm .start-summary"), "the confirmation bar has no summary");
      check(await evaluate(`(() => { const box = document.querySelector(".new-worktree .nw-foot input[type=checkbox]"); return !!box && !box.checked; })()`), "the foot has no Create more box, or it opens ticked");
      await evaluate(`document.querySelector(".new-worktree")?.scrollTo({ top: 0 })`);
      if (!(await until(createInView, 2))) failed("Create is out of view at the top of the dialog");
      await evaluate(`document.querySelector(".new-worktree")?.scrollTo({ top: 1e6 })`);
      if (!(await until(createInView, 2))) failed("Create is out of view at the bottom of the dialog");
      // Project settings… is an icon button in the head, not a foot link; it opens the project settings and Esc returns
      check(await evaluate(`(() => { const b = document.querySelector(".new-worktree .modal-head .nw-settings"); return !!b && (b.getAttribute("aria-label") ?? "") !== "" && !document.querySelector(".new-worktree .nw-foot .linkish"); })()`), "the head has no Project settings button with an aria-label, or the foot still holds a link");
      if (!(await until(() => evaluate(`!!document.querySelector(".new-worktree .modal-head .nw-settings:not(:disabled)")`), 8))) failed("the head's Project settings button never became enabled");
      await tap(".new-worktree .modal-head .nw-settings");
      if (!(await until(() => present(".repo-settings .rs-section"), 8))) failed("the head's Project settings button did not open the project settings");
      await key("Escape", "Escape");
      if (!(await until(() => evaluate(`!document.querySelector(".repo-settings") && !!document.querySelector(".new-worktree .nw-confirm")`), 4))) failed("Escape did not return from the project settings to the New worktree dialog");
      // REM-84: the retired-model notice and its Use button
      if (!(await until(() => present(".new-worktree .retired-notice .notice-body > .btn"), 4))) failed("the New worktree dialog shows no retired-model notice with its Use button");
      if (!pass.phone) {
        const deskTops = await evaluate(`(() => { const body = document.querySelector(".new-worktree .retired-notice .notice-body"); const t = body?.querySelector(":scope > .notice-text")?.getBoundingClientRect(); const b = body?.querySelector(":scope > .btn")?.getBoundingClientRect(); return t && b ? [t.top, b.top] : null; })()`);
        check(!!deskTops && Math.abs(deskTops[0] - deskTops[1]) <= 1, `at a desk the retired-model notice's Use button left its words' row (${JSON.stringify(deskTops)})`);
      }
    },
    expect: [".new-worktree .nw-details .nw-note", ".new-worktree .nw-confirm .start-summary"],
  });
  await screen("worktree-branch", {
    open: async () => {
      await openDialog();
      await tab("branch");
      if (!(await until(() => present('.new-worktree .nw-row[data-tag="Open"]'), 8))) throw new Error("the linked worktree's branch is not listed as open");
      await tap('.new-worktree .nw-row[data-tag="Open"]');
      if (!(await until(() => evaluate(`/feature-x/.test(document.querySelector('.new-worktree .nw-note')?.textContent ?? "")`), 4))) failed("the note does not say the branch is checked out at feature-x already");
      check(await evaluate(`!!document.querySelector(".new-worktree .nw-base.is-vacant")`), "the base shows for a branch that is opened, not made"); // kept in its room unseen, so present() would not see it
      if (!(await until(() => evaluate(`/feature-x/.test(document.querySelector('.new-worktree .start-summary-row[data-key="folder"] dd')?.textContent ?? "")`), 4))) failed("the summary's Folder row does not name feature-x");
      check(await evaluate(`!document.querySelector(".new-worktree .nw-setup") && !document.querySelector(".new-worktree .start-summary-effects li")`), "an open checkout's summary shows a setup row or effect");
    },
    expect: [".new-worktree .nw-row", ".new-worktree .start-summary-row[data-key=\"folder\"]"],
  });
  await screen("worktree-issue", {
    open: async () => {
      await openDialog();
      await tab("issue");
      if (!(await until(async () => (await count('.new-worktree .nw-row[data-tag="Issue"]')) === 2, 8))) throw new Error(`the Issue tab lists ${await count('.new-worktree .nw-row[data-tag="Issue"]')} issues, not 2`);
      if (!(await until(() => evaluate(`(document.querySelector('.new-worktree .nw-details input.mono')?.value ?? "") === "cart-saver"`), 4))) failed("the issue a pull request works on does not take that pull request's branch");
      check(await evaluate(`/#198/.test(document.querySelector('.new-worktree .nw-details textarea')?.value ?? "")`), "the agent's first prompt is not the issue template's");
    },
    expect: [".new-worktree .nw-row"],
  });
  await screen("worktree-pr", {
    open: async () => {
      await openDialog();
      await tab("pr");
      if (!(await until(() => present('.new-worktree .nw-row[data-tag="PR"]'), 8))) throw new Error("the PR tab lists no pull request");
    },
    expect: [".new-worktree .nw-row"],
  });
  await screen("worktree-options", {
    open: async () => {
      await openDialog();
      await tab("new");
      const toggle = ".new-worktree .start-options-toggle";
      if (!(await until(() => present(toggle), 4))) throw new Error("the Options toggle is not in the dialog");
      if (!(await present(".new-worktree .start-options-fold input"))) {
        await tap(toggle);
        if (!(await until(() => present(".new-worktree .start-options-fold input"), 4))) failed("the Options fold did not open");
      }
      await evaluate(`document.querySelector(".new-worktree .start-options-fold input")?.focus()`);
      await send("Input.insertText", { text: "e2e-name" });
      if (!(await until(() => evaluate(`document.querySelector(".new-worktree .start-options-fold input")?.value === "e2e-name"`), 4))) failed("the workspace name field did not take e2e-name");
      await tap(toggle);
      if (!(await until(() => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(toggle)}); return !!el && el.getAttribute("aria-expanded") === "false" && el.textContent.includes("·"); })()`), 4))) failed("the folded Options line does not name what is set");
      await tap(toggle);
      if (!(await until(() => evaluate(`document.querySelector(".new-worktree .start-options-fold input")?.value === "e2e-name"`), 4))) failed("the workspace name was lost across folding");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".new-worktree .start-summary-effects li")].some((li) => li.textContent.includes("e2e-name"))`), 4))) failed("the summary's effects do not mention e2e-name");
    },
    expect: [".new-worktree .start-summary", ".new-worktree .start-options-fold"],
  });
  // REM-107: with Create more ticked a background create leaves the dialog open with the Workspace name emptied, so
  // the next worktree follows its branch, while the branch just sent stays refused; the create's answer is faked
  await screen("worktree-create-more", {
    open: async () => {
      createdBodies.length = 0;
      await openDialog();
      await tab("new");
      await evaluate(`(() => { const i = document.querySelector(".new-worktree .nw-details input.mono"); if (!i) return false; i.focus(); i.select(); return true; })()`);
      await send("Input.insertText", { text: "e2e-more" });
      if (!(await until(() => evaluate(`document.querySelector(".new-worktree .nw-create")?.disabled === false`), 8))) failed("Create stayed disabled for the branch e2e-more");
      const toggle = ".new-worktree .start-options-toggle";
      if (!(await until(() => present(toggle), 4))) throw new Error("the Options toggle is not in the dialog");
      if (!(await present(".new-worktree .start-options-fold input"))) {
        await tap(toggle);
        if (!(await until(() => present(".new-worktree .start-options-fold input"), 4))) failed("the Options fold did not open");
      }
      await evaluate(`document.querySelector(".new-worktree .start-options-fold input")?.focus()`);
      await send("Input.insertText", { text: "e2e-more-name" });
      if (!(await until(() => evaluate(`document.querySelector(".new-worktree .start-options-fold input")?.value === "e2e-more-name"`), 4))) failed("the workspace name field did not take e2e-more-name");
      const box = ".new-worktree .nw-foot input[type=checkbox]";
      await tap(box);
      if (!(await until(() => evaluate(`document.querySelector(${JSON.stringify(box)})?.checked === true`), 4))) failed("Create more did not tick");
      await dismissNotice(); // the toast waited for below is this create's own
      fakeCreate = true;
      await tap(".new-worktree .nw-create");
      const answered = await until(async () => createdBodies.length === 1 && (await present('.toast[data-toast="notice"]')), 6);
      if (!answered) return void failed("Create with Create more ticked made no background create");
      check(createdBodies[0].name === "e2e-more-name" && createdBodies[0].branch === "e2e-more", `the create carried ${JSON.stringify(createdBodies[0])} rather than the typed name and branch`);
      check(await present(".new-worktree"), "the dialog closed after a create with Create more ticked");
      if (!(await present(".new-worktree .start-options-fold input"))) await tap(toggle);
      if (!(await until(() => evaluate(`document.querySelector(".new-worktree .start-options-fold input")?.value === ""`), 4))) failed("Create more kept the workspace name for the next worktree");
      check((await present(".new-worktree .nw-note.is-error")) && (await evaluate(`document.querySelector(".new-worktree .nw-create")?.disabled === true`)), "the branch just sent is not refused after Create more");
      check(await evaluate(`document.querySelector(${JSON.stringify(box)})?.checked === true`), "Create more unticked itself after a create");
      await dismissNotice();
    },
    expect: [".new-worktree .nw-note.is-error", ".new-worktree .start-options-fold"],
    close: async () => {
      fakeCreate = false;
      await dismissNotice();
      await closeAll();
    },
  });
  // keyboard reach on a phone with the largest text (REM-82): the dialog reserves its bar's measured height, Tab to
  // the Options toggle and to the Workspace name field leaves each wholly above the bar, and the foot is two rows
  if (pass.phone)
    for (const [w, h] of [[320, 568], [375, 812], [390, 844]])
      await screen(`worktree-keyboard-${w}`, {
        open: async () => {
          await setPref("text.size", "larger");
          await phoneAt(w, h);
          await openDialog();
          await tab("new");
          const toggle = ".new-worktree .start-options-toggle";
          if (!(await until(() => present(toggle), 4))) throw new Error("the Options toggle is not in the dialog");
          const pad = await evaluate(`(() => { const d = document.querySelector(".new-worktree"), bar = d?.querySelector(".nw-confirm"); return d && bar ? { pad: parseFloat(getComputedStyle(d).scrollPaddingBottom), bar: bar.offsetHeight } : null; })()`);
          check(!!pad && Math.abs(pad.pad - (pad.bar + 8)) <= 1.5, `the dialog reserves ${pad?.pad} px under its bar, not the bar's ${pad?.bar} px + 8`);
          const focusIs = (selector) => evaluate(`!!document.activeElement?.matches(${JSON.stringify(selector)})`);
          const reach = async (what) => {
            const at = await evaluate(`(() => {
              const el = document.activeElement, bar = document.querySelector(".new-worktree .nw-confirm"), box = document.querySelector(".new-worktree");
              if (!el || !bar || !box) return { ok: false, why: "no focus, bar or dialog" };
              const r = el.getBoundingClientRect(), br = bar.getBoundingClientRect(), dr = box.getBoundingClientRect();
              return { ok: r.bottom <= br.top + 0.5 && r.top >= dr.top + box.clientTop - 0.5, el: [r.top, r.bottom].map(Math.round), bar: Math.round(br.top), box: Math.round(dr.top + box.clientTop), what: el.className || el.tagName };
            })()`);
            if (!at?.ok) failed(`${what} is not wholly visible above the confirm bar: ${JSON.stringify(at)}`);
          };
          await evaluate(`document.querySelector(".new-worktree .nw-details input.mono")?.focus()`);
          let found = false;
          for (let i = 0; i < 10 && !found; i++) {
            await key("Tab", "Tab");
            await sleep(80);
            found = await focusIs(toggle);
          }
          if (!found) failed("Tab never reached the Options toggle");
          else {
            await reach("the Options toggle");
            if ((await evaluate(`document.querySelector(${JSON.stringify(toggle)})?.getAttribute("aria-expanded")`)) !== "true") {
              await activate();
              if (!(await until(() => present(".new-worktree .start-options-fold input"), 4))) failed("the Options fold did not open from the keyboard");
            }
            const name = ".new-worktree .start-options-fold input";
            found = false;
            for (let i = 0; i < 4 && !found; i++) {
              await key("Tab", "Tab");
              await sleep(80);
              found = await focusIs(name);
            }
            if (!found) failed("Tab never reached the Workspace name field");
            else await reach("the Workspace name field");
          }
          const foot = await evaluate(`(() => {
            const el = document.querySelector(".new-worktree .nw-foot"); if (!el) return null;
            const rows = [];
            for (const k of el.children) {
              const r = k.getBoundingClientRect();
              if (r.width <= 0 || r.height <= 0 || getComputedStyle(k).display === "none") continue;
              const row = rows.find((x) => Math.abs((x.top + x.bottom) / 2 - (r.top + r.bottom) / 2) <= 2);
              if (row) row.items.push(k); else rows.push({ top: r.top, bottom: r.bottom, items: [k] });
            }
            const create = el.querySelector(".nw-create"), check = el.querySelector(".check-row"), cancel = el.querySelector(":scope > button.btn:not(.nw-create)"), cap = create?.querySelector("kbd");
            return {
              rows: rows.length,
              first: !!rows[0]?.items.includes(check) && !!rows[0]?.items.includes(cancel),
              createAlone: rows.length > 0 && rows[rows.length - 1].items.length === 1 && rows[rows.length - 1].items[0] === create,
              width: create ? [Math.round(create.getBoundingClientRect().width), el.clientWidth] : null,
              cap: cap ? getComputedStyle(cap).display : "none",
            };
          })()`);
          check(!!foot && foot.rows <= 2 && foot.first && foot.createAlone && foot.cap === "none" && !!foot.width && Math.abs(foot.width[0] - foot.width[1]) <= 1, `the phone foot is not two rows — Create more and Cancel above, Create alone across the foot, no shortcut cap: ${JSON.stringify(foot)}`);
        },
        expect: [".new-worktree .start-options-fold", ".new-worktree .nw-confirm .nw-create"],
        close: async () => {
          await closeAll();
          await setPref("text.size", pass.look["text.size"] ?? "normal");
          await phoneAt(pass.width, pass.height);
        },
      });
  await screen("worktree-invalid", {
    open: async () => {
      await openDialog();
      await tab("new");
      await evaluate(`(() => { const i = document.querySelector(".new-worktree .nw-details input.mono"); if (!i) return false; i.focus(); i.select(); return true; })()`);
      await send("Input.insertText", { text: "bad..name" });
      if (!(await until(() => present(".new-worktree .nw-note.is-error"), 4))) failed("an invalid branch shows no error under the branch");
      check(await evaluate(`document.querySelector(".new-worktree .nw-create")?.disabled === true`), "Create is enabled with an invalid branch");
      check(await evaluate(`!document.querySelector(".new-worktree .start-summary")`), "the summary shows with an invalid branch");
    },
    expect: [".new-worktree .nw-note.is-error", ".new-worktree .nw-create"],
  });
  await screen("worktree-filtered", {
    open: async () => {
      await openDialog();
      await tab("branch");
      if (!(await until(() => present(".new-worktree .nw-row"), 8))) failed("the Branch tab lists no rows");
      await evaluate(`document.querySelector(".new-worktree .nw-search input")?.focus()`);
      await send("Input.insertText", { text: "zzz-no-such" });
      if (!(await until(() => present(".new-worktree .nw-empty .linkish"), 4))) failed("a search that hides every row offers no Clear the search");
    },
    expect: [".new-worktree .nw-empty .linkish"],
    close: async () => {
      await tap(".new-worktree .nw-empty .linkish");
      if (!(await until(() => present(".new-worktree .nw-row"), 4))) failed("Clear the search did not bring the rows back");
      await closeAll();
    },
  });
  await screen("worktree-empty-prs", {
    open: async () => {
      listsEmpty = true;
      await openDialog();
      await tab("pr");
      if (!(await until(() => present(".new-worktree .nw-empty .linkish"), 8))) failed("an empty PR tab offers no Start a new branch instead");
    },
    expect: [".new-worktree .nw-empty .linkish"],
    close: async () => {
      await tap(".new-worktree .nw-empty .linkish");
      if (!(await until(() => evaluate(`document.querySelector('.new-worktree .nw-tabs [data-mode="new"]')?.getAttribute("aria-selected") === "true"`), 4))) failed("Start a new branch instead did not switch to New");
      await closeAll();
      listsEmpty = false;
    },
  });
  await screen("worktree-setup-ask", {
    open: async () => {
      dressSetupAsk = true;
      await openDialog();
      await tab("new");
      if (!(await until(() => present(".new-worktree .nw-setup"), 8))) failed("the setup row did not show for a project that asks");
      await tap(".new-worktree .nw-create");
      if (!(await until(() => present(".new-worktree .nw-setup .nw-note.is-error"), 4))) failed("Create with no setup choice shows no error under the setup row");
      check(await present(".new-worktree"), "the dialog closed after a refused setup choice");
    },
    expect: [".new-worktree .nw-setup .nw-note.is-error"],
    close: async () => {
      dressSetupAsk = false;
      await closeAll();
    },
  });
  await screen("worktree-project-settings", {
    open: async () => {
      await palette("project-settings");
      if (!(await until(() => present(".repo-settings .rs-section"), 8))) throw new Error("the project settings did not open");
    },
    expect: [".repo-settings .rs-vars", ".repo-settings .rs-actions"],
  });
  await screen("worktree-run-menu", {
    open: async () => {
      await closeAll();
      await tap(pass.phone ? ".tools-btn" : ".run-split .run-more");
    },
    expect: ["[role=menu].menu"],
  });
  await screen("worktree-remove", {
    open: async () => {
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneTree)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the worktree's pane did not come up");
      await palette("remove-worktree");
      if (!(await until(() => present(".remove-worktree .rw-table"), 8))) throw new Error("the remove dialog did not open");
      check((await count(".remove-worktree .rw-line")) === 2, "the remove dialog's table has not a folder and a branch");
    },
    expect: [".remove-worktree .rw-pill"],
    close: async () => {
      await closeAll();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".pane-area .pane-body"), 15);
    },
  });
}

// noticeWrapScreens: REM-84 — on a phone, with the largest text, the retired-model notice in the New worktree dialog
// reads in full lines, its Use button whole under the words at their left edge, at 320 and 390 px
async function noticeWrapScreens() {
  const savedText = pass.look["text.size"] ?? "normal";
  for (const [w, h] of [[320, 568], [390, 844]]) {
    await screen(`notice-wrap-${w}`, {
      open: async () => {
        await setPref("text.size", "larger");
        await phoneAt(w, h);
        await palette("worktree");
        if (!(await until(() => present(".new-worktree .retired-notice .notice-body > .btn"), 6))) throw new Error("the New worktree dialog shows no retired-model notice with its Use button");
        const r = await evaluate(`(() => {
          const body = document.querySelector(".new-worktree .retired-notice .notice-body");
          const text = body?.querySelector(":scope > .notice-text");
          const btn = body?.querySelector(":scope > .btn");
          if (!body || !text || !btn) return null;
          const B = body.getBoundingClientRect(), T = text.getBoundingClientRect(), U = btn.getBoundingClientRect();
          return { body: [B.left, B.right], text: [T.left, T.right, T.top, T.bottom], btn: [U.left, U.right, U.top] };
        })()`);
        if (!r) return failed("the retired-model notice has no words and button to measure");
        check(Math.abs(r.text[0] - r.body[0]) <= 1 && Math.abs(r.text[1] - r.body[1]) <= 1, `at ${w} px the retired-model notice's words do not span the notice: ${JSON.stringify(r)}`);
        check(r.btn[2] >= r.text[3] - 1, `at ${w} px the retired-model notice's Use button is not under its words: ${JSON.stringify(r)}`);
        check(Math.abs(r.btn[0] - r.text[0]) <= 1, `at ${w} px the retired-model notice's Use button does not start at the words' left edge: ${JSON.stringify(r)}`);
        check(r.btn[1] <= r.body[1] + 1, `at ${w} px the retired-model notice's Use button runs past the notice: ${JSON.stringify(r)}`);
        await fitCheck(w, "notice-wrap");
      },
      expect: [".new-worktree .retired-notice"],
      close: async () => {
        await closeAll();
        await setPref("text.size", savedText);
        await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
        await sleep(350);
      },
    });
  }
}

// creatingScreens: the background worktree creations on the sidebar — the stub row of one being checked out and the row
// of one that failed, with its Retry and Dismiss — dressed on the browser's copy of the roster (no button is pressed)
async function creatingScreens() {
  await screen("sidebar-creating", {
    open: async () => {
      dressCreating = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the Agents page did not come back");
      if (!(await until(() => present(".ws-item.is-creating"), 6))) failed("the creation row is not drawn");
    },
    expect: [".ws-item.is-creating", ".ws-item.is-failed .linkish"],
    close: async () => {
      dressCreating = false;
      await closeAll();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the Agents page did not come back");
    },
  });
  await screen("sidebar-bare-machine", {
    open: async () => {
      dressBareMachine = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the Agents page did not come back");
      await sidebarOpen();
      if (!(await until(() => present(".machine .empty-state.small .btn"), 8))) failed("a connected machine with no workspaces offers no New workspace… button");
    },
    expect: [".machine .empty-state.small .btn"],
    close: async () => {
      dressBareMachine = false;
      await closeAll();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the Agents page did not come back");
    },
  });
}

const localMachine = async () => (await api("GET", "/api/roster")).machines.find((m) => m.id === "local");

// newWorktreeFlow makes a worktree the way the dialog asks for it in the background: the project's setup script run
// first in its terminal and held on a release file until the test saw its step on the card, then a run action's
// command typed into a split beside it, then the worktree, made dirty, removed as its look showed it; then a checkout
// that fails and a Retry that opens a checkout made outside remuda rather than making a second
async function newWorktreeFlow() {
  where = `${pass.name} › new-worktree-flow`;
  const screenOf = async (pane) => (await api("GET", `/api/screen?machine=local&pane=${encodeURIComponent(pane)}`).catch(() => ({ text: "" }))).text ?? "";
  const release = `${tmp}/display/setup-release`;
  rmSync(release, { force: true });
  const setup = `until [ -e '${release.replaceAll("'", "'\\''")}' ]; do sleep 0.2; done; echo e2e-setup-ran`;
  const settings = await api("PUT", "/api/repos/settings", { machine: "local", root: appDir, settings: { setup, actions: [{ name: "Echo", command: "echo e2e-run-ok", place: "right" }] } });
  const action = settings.settings.actions[0];
  const created = await api("POST", "/api/worktrees", { machine: "local", workspace: app.id, root: appDir, branch: "e2e-made", base: "main", name: "e2e-made", agent: "shell", pick: { kind: "new" }, setup: "run" });
  check(typeof created.creation === "string" && created.creation.length > 0 && created.branch === "e2e-made", `the create answered ${JSON.stringify(created)}`);
  // the stub row leaves once the workspace is on the roster, and its card says the setup is on its step
  const waiting = await until(async () => {
    const machine = await localMachine();
    const session = machine?.sessions.find((s) => (s.worktree?.checkout_path ?? "").endsWith("/e2e-made"));
    const stub = (machine?.creating ?? []).some((c) => c.id === created.creation);
    return session && !stub && session.creating === "setup" ? session : null;
  }, 60);
  if (!waiting) failed("the creation never reached its setup step on the roster");
  const ws = waiting ?? { id: "", active_tab_id: "", tabs: [] };
  const pane = ws.tabs.find((t) => t.id === ws.active_tab_id)?.panes[0]?.id ?? ws.tabs[0]?.panes[0]?.id ?? "";
  const path = ws.worktree?.checkout_path ?? "";
  if (ws.id) made.push(ws.id);
  writeFileSync(release, "go\n");
  const ended = await until(async () => {
    const machine = await localMachine();
    const session = machine?.sessions.find((s) => s.id === ws.id);
    const stub = (machine?.creating ?? []).some((c) => c.id === created.creation);
    return session && !session.creating && !stub && (await screenOf(pane)).includes("Setup finished.") ? true : null;
  }, 40);
  if (!ended) failed(`the setup did not finish in the worktree's terminal: ${(await screenOf(pane)).slice(-300)}`);
  check((await screenOf(pane)).includes("e2e-setup-ran"), "the project's setup script did not run");
  const ran = await api("POST", "/api/run", { machine: "local", workspace: ws.id, pane, root: appDir, action: action.id });
  if (!(await until(async () => (await screenOf(ran.pane)).includes("e2e-run-ok"), 30))) failed("the run action's command did not run in its split");
  writeFileSync(`${path}/draft.txt`, "not committed\n");
  const look = await api("GET", `/api/worktrees/${encodeURIComponent(ws.id)}/removal?machine=local`);
  check(look.dirty === 1 && look.branch === "e2e-made", `the look is ${JSON.stringify(look)}`);
  const gone = await api("POST", `/api/worktrees/${encodeURIComponent(ws.id)}/remove`, { machine: "local", delete_branch: true, stamp: look.stamp, keep_folder: false });
  check(gone.worktree?.removed === true && !existsSync(path), `the removal answered ${JSON.stringify(gone)}`);
  made.splice(made.indexOf(ws.id), 1);

  // a checkout that fails is a failed row; Retry opens the checkout made here outside remuda as it stands, never a second
  const retryDir = `${tmp}/display/e2e-retry`;
  rmSync(retryDir, { recursive: true, force: true });
  const broken = await api("POST", "/api/worktrees", { machine: "local", workspace: app.id, root: appDir, branch: "e2e-retry", base: "no-such-base", name: "e2e-retry", agent: "shell", pick: { kind: "new" } });
  check(typeof broken.creation === "string" && broken.creation.length > 0, `the failing create answered ${JSON.stringify(broken)}`);
  const failedRow = await until(async () => {
    const machine = await localMachine();
    return (machine?.creating ?? []).find((c) => c.id === broken.creation && c.failed && c.step === "checkout");
  }, 30);
  if (!failedRow) failed("the failed create never showed as a failed row");
  git(appDir, "worktree", "add", "-q", "-b", "e2e-retry", retryDir);
  await api("POST", `/api/worktrees/creations/${encodeURIComponent(broken.creation)}/retry`, { machine: "local" });
  const retrySession = await until(async () => (await sessions()).find((s) => (s.worktree?.checkout_path ?? "").endsWith("/e2e-retry")), 30);
  if (!retrySession) failed("Retry did not open the checkout made outside remuda");
  else {
    made.push(retrySession.id);
    const trees = git(appDir, "worktree", "list", "--porcelain")
      .toString()
      .split("\n")
      .filter((l) => l.startsWith("worktree ") && l.endsWith("/e2e-retry"));
    check(trees.length === 1, `the e2e-retry worktrees: ${trees.length}`);
    const left = await until(async () => {
      const machine = await localMachine();
      const gone = !(machine?.creating ?? []).some((c) => c.id === broken.creation) && !(machine?.sessions ?? []).some((s) => s.id === retrySession.id && s.creating);
      return gone ? true : null;
    }, 20);
    if (!left) failed("the retried creation never ended");
  }
  await api("PUT", "/api/repos/settings", { machine: "local", root: appDir, settings: {} });
}

async function worktreeFlow() {
  where = `${pass.name} › worktree-flow`;
  const worktreeOf = async (id) => (await sessions()).find((s) => s.id === id)?.worktree?.checkout_path ?? "";
  const branches = () => git(appDir, "branch", "--format=%(refname:short)").toString();
  const clean = await worktreeOf(tree.id);
  if (!clean || !existsSync(clean)) throw new Error(`the feature-x worktree is not on disk: ${clean}`);
  const listed = await api("GET", "/api/machines/local/leftovers");
  check(!listed.leftovers.some((left) => left.path === clean), "a worktree whose workspace is open is listed as left over");
  const closed = await api("DELETE", `/api/sessions/${encodeURIComponent(tree.id)}?machine=local`);
  made.splice(made.indexOf(tree.id), 1);
  check(closed.worktree?.removed === true && closed.worktree?.branch_deleted === true, `the clean worktree's close answered ${JSON.stringify(closed.worktree)}`);
  check(!existsSync(clean), "the clean worktree's folder stayed after its workspace closed");
  check(!branches().includes("feature-x"), "the merged branch feature-x stayed");

  const dirty = await api("POST", "/api/worktrees", { machine: "local", workspace: app.id, branch: "dirty-x", base: "main", name: "dirty-x", agent: "shell" });
  made.push(dirty.id);
  let folder = "";
  if (!(await until(async () => (folder = await worktreeOf(dirty.id)), 20))) throw new Error("the dirty-x worktree did not reach the roster");
  writeFileSync(`${folder}/draft.txt`, "not committed\n");
  const kept = await api("DELETE", `/api/sessions/${encodeURIComponent(dirty.id)}?machine=local`);
  made.splice(made.indexOf(dirty.id), 1);
  check(kept.worktree?.removed === false && /uncommitted/.test(kept.worktree?.kept ?? ""), `the dirty worktree's close answered ${JSON.stringify(kept.worktree)}`);
  check(existsSync(`${folder}/draft.txt`), "the uncommitted file went with the close");
  await screen("leftovers", {
    open: async () => {
      await palette("leftovers:local");
      if (!(await until(async () => (await count(".modal .pick-row")) === 1, 15))) failed(`the leftovers dialog lists ${await count(".modal .pick-row")} worktrees, not 1`);
      check((await count(".modal .pick-row input:disabled")) === 1, "a worktree with an uncommitted file can be ticked for removal");
    },
    expect: [".modal .pick-row"],
  });
  rmSync(`${folder}/draft.txt`);
  const listedAgain = await api("GET", "/api/machines/local/leftovers");
  const left = listedAgain.leftovers.find((l) => l.path === folder);
  check(left && !left.dirty && !left.broken, `the cleaned worktree is listed as ${JSON.stringify(left)}`);
  const removed = await api("POST", "/api/machines/local/leftovers/remove", { paths: [folder, "/not/a/leftover"] });
  check(removed.outcomes[0]?.removed === true && removed.outcomes[1]?.removed === false, `the removal answered ${JSON.stringify(removed.outcomes)}`);
  check(!existsSync(folder), "the cleaned leftover's folder stayed");
  say("worktree flow: a clean close takes its worktree, a dirty one keeps it, the leftover goes once clean");
}

// ---- the Git lens on the repository's real history ----

const GIT = ".lens-pane:not([hidden]) .git-lens";
// the fixture's long branch and tag, put on HEAD for the label and long-history screens and taken away after
const LONG_BRANCH = "e2e/phone-labels-with-a-rather-long-name";
const LONG_TAG = "v0.2.0-release-candidate-1";

// gitRowOf is an expression for the graph's row drawing the commit whose subject is subject
const gitRowOf = (subject) => `[...document.querySelectorAll('${GIT} .git-row[data-index]')].find((r) => r.querySelector(".git-subject")?.textContent === ${JSON.stringify(subject)})`;

// menuOn opens the Git lens's menu for what is under a selector: a right-click at a desk, a tap on a label on a phone
async function menuOn(selector) {
  const at = await centre(selector);
  if (!at) throw new Error(`nothing to open a menu on at ${selector}`);
  if (pass.phone) await press(at);
  else {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: at[0], y: at[1], button: "right", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at[0], y: at[1], button: "right", clickCount: 1 });
  }
  if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error(`no menu opened on ${selector}`);
}

// closeGitDetails closes the picked commit's details with its × whenever one is picked, so the next screen starts with no row selected
async function closeGitDetails() {
  if (!(await evaluate(`!!document.querySelector('${GIT} .git-row.on')`))) return;
  await tap(`${GIT} .git-details-head .icon-btn`);
  if (!(await until(async () => !(await present(`${GIT} .git-details`)), 3))) throw new Error("the commit's × did not close its details");
}

// laneCheck holds every row on screen to the graph's geometry: 24 px high, its lanes SVG at its top and as tall, every
// row's graph column in the same place and of the same width
async function laneCheck() {
  const problem = await evaluate(`(() => {
    const box = document.querySelector('${GIT} .git-rows');
    if (!box) return "no .git-rows";
    const b = box.getBoundingClientRect();
    const rows = [...document.querySelectorAll('${GIT} .git-row[data-index]')].filter((r) => { const x = r.getBoundingClientRect(); return x.height > 0 && x.bottom > b.top && x.top < b.bottom; });
    if (!rows.length) return "no rows in view";
    let left = null;
    let width = 0;
    for (const r of rows) {
      const x = r.getBoundingClientRect();
      const at = r.dataset.index;
      if (Math.round(x.height) !== 24) return "row " + at + " is " + x.height.toFixed(1) + " px high";
      const svg = r.querySelector(".git-lanes")?.getBoundingClientRect();
      if (!svg) return "row " + at + " draws no lanes";
      if (Math.abs(svg.top - x.top) > 0.5 || Math.round(svg.height) !== 24) return "row " + at + "'s lanes stand at " + (svg.top - x.top).toFixed(1) + " px, " + svg.height.toFixed(1) + " px high";
      const g = r.querySelector(".git-graph")?.getBoundingClientRect();
      if (!g) return "row " + at + " has no graph cell";
      if (left === null) { left = g.left; width = g.width; }
      else if (Math.abs(g.left - left) > 0.5 || Math.abs(g.width - width) > 0.5) return "row " + at + "'s graph column is " + g.width.toFixed(1) + " px at " + g.left.toFixed(1) + ", not " + width.toFixed(1) + " at " + left.toFixed(1);
    }
    return "";
  })()`);
  if (problem) failed(problem);
}

// subjectRoom holds every row's labels to at most half the description, so the subject keeps the rest of it
async function subjectRoom() {
  const problem = await evaluate(`(() => {
    const box = document.querySelector('${GIT} .git-rows');
    if (!box) return "no .git-rows";
    const b = box.getBoundingClientRect();
    for (const r of document.querySelectorAll('${GIT} .git-row[data-index]')) {
      const x = r.getBoundingClientRect();
      if (!(x.height > 0 && x.bottom > b.top && x.top < b.bottom)) continue;
      const refs = r.querySelector(".git-refs");
      const desc = r.querySelector(".git-desc");
      const subject = r.querySelector(".git-subject");
      if (!refs || !desc || !subject) continue;
      const at = r.dataset.index;
      const refsW = refs.getBoundingClientRect().width;
      if (refsW > desc.clientWidth / 2 + 1) return "row " + at + "'s labels take " + refsW.toFixed(1) + " px of " + desc.clientWidth + " px";
      const room = Math.min(subject.scrollWidth, desc.clientWidth / 2 - 8);
      if (subject.clientWidth < room) return "row " + at + "'s subject has " + subject.clientWidth + " px, not " + room.toFixed(1);
    }
    return "";
  })()`);
  if (problem) failed(problem);
}

// gitRefsFixture puts on the fixture repository an orphan branch of 320 commits older than its own, and on HEAD a
// remote, a long branch and a tag: one commit with local, remote and tag labels and a history past one page; all of
// it goes with gitRefsCleanup, so the rest of the suite sees the fixture as it was
function gitRefsFixture() {
  gitRefsCleanup(); // an earlier pass that failed
  let stream = "";
  for (let i = 1; i <= 320; i++) {
    const message = `history step ${i}`;
    stream += `commit refs/heads/e2e-history\nmark :${i}\ncommitter e2e <e2e@remuda.invalid> ${1577836800 + i * 3600} +0000\ndata ${message.length}\n${message}\n${i > 1 ? `from :${i - 1}\n` : ""}\n`;
  }
  execFileSync("git", ["fast-import", "--quiet"], { cwd: appDir, input: stream, env: gitEnv });
  git(appDir, "update-ref", "refs/remotes/origin/feature-x", "HEAD"); // rides on feature-x
  git(appDir, "update-ref", `refs/heads/${LONG_BRANCH}`, "HEAD");
  git(appDir, "tag", LONG_TAG, "HEAD");
}

function gitRefsCleanup() {
  git(appDir, "update-ref", "-d", "refs/heads/e2e-history");
  git(appDir, "update-ref", "-d", "refs/remotes/origin/feature-x");
  git(appDir, "update-ref", "-d", `refs/heads/${LONG_BRANCH}`);
  try {
    git(appDir, "tag", "-d", LONG_TAG);
  } catch {
    // no tag was there
  }
}

// gitScreens draws the Git lens on every pass: the graph with its uncommitted row, labels and HEAD, a commit's details,
// a file's diff with its words marked, a branch's menu and its delete asked and cancelled, then a commit carrying
// local, remote and tag labels and a history past one page — nothing is written through the page
async function gitScreens() {
  await onAgents();
  const branchesBefore = git(appDir, "branch", "--format=%(refname:short)").toString();
  const HEAD_ROW = gitRowOf("docs: name the app");
  const INIT_ROW = gitRowOf("init");
  // the labels of a row and its "+N" count: on a phone one label shows; a wide lens shows every label
  const labelsOfRow = async (row) =>
    evaluate(`(() => { const r = ${row}; if (!r) return null; const labels = [...r.querySelectorAll(".git-label")]; const shown = labels.filter((l) => l.getBoundingClientRect().width > 0 && getComputedStyle(l).display !== "none"); const more = r.querySelector(".git-refs-more"); return { total: labels.length, shown: shown.map((l) => l.className), more: more && more.getBoundingClientRect().width > 0 && getComputedStyle(more).display !== "none" ? more.textContent : "" }; })()`);
  await screen("git-lens", {
    open: async () => {
      await palette("lens:git");
      if (!(await until(async () => (await count(`${GIT} .git-row[data-index]`)) === 3, 10))) failed(`the graph draws ${await count(`${GIT} .git-row[data-index]`)} rows, not the uncommitted one and two commits`);
      check(await present(`${GIT} .git-row.is-uncommitted`), "no Uncommitted changes row over HEAD");
      check(await present(`${GIT} .git-row.is-head .git-label.is-current`), "HEAD's row does not carry the checked-out branch, filled");
      check(await present(`${GIT} .git-head .git-sync`), "the head offers no fetch, pull or push");
      check(/main/.test(await evaluate(`document.querySelector('${GIT} .git-where')?.textContent ?? ""`)), "the head's chip does not say main");
      check(await evaluate(`[...document.querySelectorAll('${GIT} .git-row[data-index]')].every((r) => Math.round(r.getBoundingClientRect().height) === 24)`), "a row of the graph is not 24 px high");
      laneCheck();
      subjectRoom();
      if (pass.phone) {
        // init carries origin/main and the tag v0.1.0: a phone shows the first label and counts the tag beside it
        const init = await labelsOfRow(INIT_ROW);
        check(!!init, "no init row on the graph");
        check(init?.shown.length === 1, `init's row shows ${init?.shown.length} labels, not one on a phone`);
        check(init?.more === "+1", `init's "+N" count reads ${JSON.stringify(init?.more)}, not "+1"`);
        check((await count(`${GIT} .git-label.is-tag`)) === 1, "the tag v0.1.0 is not on the graph at all");
      } else {
        check(await present(`${GIT} .git-label.is-tag`), "the tag v0.1.0 has no visible label");
        check(!(await present(`${GIT} .badge.git-refs-more`)), 'a wide lens shows a "+N" count of labels');
      }
      // a phone widens its page to what overflows it, so the page's own width says whether the four lenses fit
      check(await evaluate(`innerWidth === ${pass.width} && document.querySelector('.lens-switch').getBoundingClientRect().right <= innerWidth + 1`), "the four lenses run past the screen");
    },
    expect: [`${GIT} .git-head`, `${GIT} .git-lanes`],
    close: async () => {},
  });
  await screen("git-details", {
    open: async () => {
      await tap(await mark(`${HEAD_ROW}?.querySelector('.git-subject')`, "git-commit"));
      if (!(await until(() => present(`${GIT} .git-details .git-file`), 6))) throw new Error("the commit's files did not come");
      check(/README\.md/.test(await evaluate(`document.querySelector('${GIT} .git-files')?.textContent ?? ""`)), "the commit's files do not name README.md");
    },
    expect: [`${GIT} .git-meta`, `${GIT} .git-files`],
    close: async () => {},
  });
  await screen("git-diff", {
    open: async () => {
      await tap(`${GIT} .git-file`);
      if (!(await until(() => present(`${GIT} .git-diff .fv-line.add`), 6))) throw new Error("the file's diff did not come");
      check((await count(`${GIT} .git-diff .fv-mark`)) > 0, "the changed words are not marked");
      check((await count(`${GIT} .git-diff .fv-line.del`)) === 1, "the removed line is not drawn");
    },
    expect: [`${GIT} .git-diff`],
    close: async () => {
      await tap(`${GIT} .git-details-head .icon-btn`);
      await sleep(200);
    },
  });
  await screen("git-branch-menu", {
    open: async () => {
      if (pass.phone) {
        // the row hides feature-x on a phone: its menu opens from the refs of the commit's details
        if (!(await evaluate(`!!document.querySelector('${GIT} .git-row.is-head.on')`))) {
          await tap(await mark(`${HEAD_ROW}?.querySelector('.git-subject')`, "git-commit"));
          if (!(await until(() => present(`${GIT} .git-meta-refs`), 4))) throw new Error("the commit's refs did not come");
        }
        await tap(await mark(`document.querySelector('${GIT} .git-meta-ref[data-ref-name="feature-x"]')`, "git-ref"));
        if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("no menu opened on the branch from the details");
      } else await menuOn(`${GIT} .git-label-part[data-ref-name="feature-x"]`);
      const rows = await evaluate(`[...document.querySelectorAll('.menu .menu-item')].map((i) => i.textContent)`);
      check(rows.length >= 5, `the branch's menu has ${rows.length} rows`);
      check(!rows.some((r) => /push|pull|fetch/i.test(r)), "the branch's menu offers what reaches a remote");
    },
    expect: [".menu .menu-item.danger"],
    close: async () => {},
  });
  await screen("git-delete-branch", {
    open: async () => {
      await evaluate(`document.querySelector('.menu .menu-item.danger')?.click()`);
      if (!(await until(() => present(".modal.git-dialog"), 4))) throw new Error("Delete branch… asked nothing first");
      check(await present(".modal.git-dialog button[type=submit].danger"), "the delete's button is not red");
      check(/feature-x/.test(await evaluate(`document.querySelector('.git-dialog-detail')?.textContent ?? ""`)), "the dialog does not name the branch");
    },
    expect: [".modal.git-dialog .modal-actions"],
    close: async () => {
      await tap(".modal.git-dialog .modal-actions .btn:not(.danger)");
      if (!(await until(async () => !(await present(".modal.git-dialog")), 3))) failed("Cancel did not close the dialog");
      check(git(appDir, "branch", "--format=%(refname:short)").toString() === branchesBefore, "a cancelled delete changed the branches");
    },
  });
  // HEAD now carries a local branch, a remote on it and a tag, and the history runs past one 300-commit page
  gitRefsFixture();
  await screen("git-labels", {
    open: async () => {
      await closeGitDetails();
      const settled = await until(async () => (await count(`${GIT} .git-row[data-index]`)) > 300 && (await evaluate(`(${HEAD_ROW})?.querySelectorAll(".git-label").length === 4`)), 15);
      if (!settled) throw new Error(`the graph holds ${await count(`${GIT} .git-row[data-index]`)} rows and ${await evaluate(`(${HEAD_ROW})?.querySelectorAll(".git-label").length ?? 0`)} labels on HEAD, not past one page with four`);
      laneCheck();
      subjectRoom();
      const head = await labelsOfRow(HEAD_ROW);
      check(head?.total === 4, `HEAD's row holds ${head?.total} labels, not four`);
      if (pass.phone) {
        check(head?.shown.length === 1 && /is-current/.test(head?.shown[0] ?? ""), `HEAD's row shows ${JSON.stringify(head?.shown)} on a phone, not the checked-out branch alone`);
        check(head?.more === "+3", `HEAD's "+N" count reads ${JSON.stringify(head?.more)}, not "+3"`);
      } else {
        check(head?.shown.length === 4, `HEAD's row shows ${head?.shown.length} of its labels on a wide lens`);
        check(head?.more === "", 'a wide lens shows a "+N" count of labels');
      }
    },
    expect: [`${GIT} .git-head`, `${GIT} .git-lanes`],
    close: async () => {},
  });
  await screen("git-refs-details", {
    open: async () => {
      if (!(await evaluate(`!!document.querySelector('${GIT} .git-row.is-head.on')`))) await tap(await mark(`${HEAD_ROW}?.querySelector('.git-subject')`, "git-commit"));
      if (!(await until(() => present(`${GIT} .git-meta-refs`), 4))) throw new Error("the commit's refs did not come");
      const detail = await evaluate(`(() => {
        const row = document.querySelector('${GIT} .git-row.is-head');
        const hash = document.querySelector('${GIT} .git-meta-hash');
        return {
          names: [...document.querySelectorAll('${GIT} .git-meta-refs .git-meta-ref')].map((r) => r.textContent.trim()),
          selected: row?.classList.contains("on") && row?.getAttribute("aria-selected") === "true",
          edge: getComputedStyle(row).boxShadow,
          hash: hash?.textContent ?? "",
          hashFits: !!hash && hash.scrollWidth <= hash.clientWidth + 1,
        };
      })()`);
      for (const name of ["main", "feature-x", "origin/feature-x", LONG_BRANCH, LONG_TAG]) check(detail.names.includes(name), `the commit's refs do not name ${name} whole: ${JSON.stringify(detail.names)}`);
      check(detail.selected, "the row of the commit whose details are open is not marked selected");
      check(/3px/.test(detail.edge), `the selected row's edge is ${detail.edge}, not 3 px of the accent's ink`);
      check(detail.hash.length === 40 && detail.hashFits, `the commit's hash (${detail.hash.length} characters) does not fit its cell`);
      await tap(await mark(`document.querySelector('${GIT} .git-meta-ref[data-ref-name="${LONG_TAG}"]')`, "git-ref"));
      if (!(await until(() => present(".menu .menu-item.danger"), 4))) throw new Error("no menu opened on the tag from the details");
    },
    expect: [".menu .menu-item.danger", `${GIT} .git-meta-refs`],
    close: async () => {
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu")), 3))) throw new Error("Esc did not close the tag's menu");
      await closeGitDetails();
      check(!(await present(`${GIT} .git-row.on`)), "closing the commit's details left a row selected");
    },
  });
  await screen("git-long-history", {
    open: async () => {
      await closeGitDetails();
      const scrolled = await evaluate(`(() => { const box = document.querySelector('${GIT} .git-rows'); if (!box) return null; box.scrollTop = box.scrollHeight; const out = { total: box.scrollHeight, shown: box.clientHeight, top: box.scrollTop }; if (!out.top) return null; return out; })()`);
      check(!!scrolled && scrolled.total > scrolled.shown + 24, `the history does not scroll inside its box: ${JSON.stringify(scrolled)}`);
      if (!(await until(() => present(`${GIT} .git-more button`), 4))) throw new Error("Load more is not at the end of the history");
      laneCheck();
      await tap(`${GIT} .git-more button`);
      if (!(await until(async () => (await count(`${GIT} .git-row[data-index]`)) > 301, 6))) throw new Error(`Load 300 more left ${await count(`${GIT} .git-row[data-index]`)} rows, not past 301`);
      laneCheck();
      // the history has 322 commits: the second page was the last, so no button stands at its end any more
      check(!(await present(`${GIT} .git-more`)), "Load 300 more left its button on a history now fully read");
    },
    expect: [`${GIT} .git-rows`, `${GIT} .git-lanes`],
    close: async () => {},
  });
  if (!pass.phone)
    await screen("git-keys", {
      open: async () => {
        await closeGitDetails();
        await evaluate(`(() => { const box = document.querySelector('${GIT} .git-rows'); if (box) box.scrollTop = 0; })()`);
        const stops = await evaluate(`[...document.querySelectorAll('${GIT} .git-row[tabindex="0"]')].map((r) => r.dataset.index)`);
        check(stops.length === 1 && stops[0] === "1", `the grid's Tab stop is on rows ${JSON.stringify(stops)}, not the first commit (1)`);
        const onRow = `document.querySelector('${GIT} .git-row.on')?.dataset.index ?? ""`;
        const focusedRow = `document.activeElement?.dataset?.index ?? ""`;
        await evaluate(`document.querySelector('${GIT} .git-row[tabindex="0"]')?.focus()`);
        await key("ArrowDown", "ArrowDown");
        if (!(await until(async () => (await evaluate(focusedRow)) === "2", 3))) return failed(`↓ from the first commit focuses ${JSON.stringify(await evaluate(`document.activeElement?.className ?? ""`))}, not row 2`);
        if (!(await until(() => present(`${GIT} .git-meta-hash`), 3))) return failed("↓ did not open the commit's details");
        const down = await evaluate(`(() => {
          const r = document.querySelector('${GIT} .git-row.on');
          const el = document.activeElement;
          if (!r) return null;
          return {
            index: r.dataset.index,
            selected: r.getAttribute("aria-selected"),
            focus: r === el,
            ring: !!el && el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none",
            hash: r.querySelector(".git-hash")?.textContent ?? "",
            meta: document.querySelector('${GIT} .git-meta-hash')?.textContent ?? "",
          };
        })()`);
        check(down?.index === "2", `↓ selected row ${down?.index}, not 2`);
        check(down?.selected === "true", "the selected row does not say aria-selected=true");
        check(down?.focus === true, "the focus did not follow ↓ to the selected row");
        check(down?.ring === true, "the row in focus draws no focus ring");
        check(down?.hash !== "" && down?.meta.startsWith(down?.hash), `the details show ${down?.meta}, not the commit ${down?.hash} picked by ↓`);
        await key("Home", "Home");
        if (!(await until(async () => (await evaluate(onRow)) === "1", 3))) return failed(`Home selected row ${await evaluate(onRow)}, not the first commit (1)`);
        await key("ArrowUp", "ArrowUp");
        await sleep(150);
        check((await evaluate(onRow)) === "1", `↑ at the first commit selected row ${await evaluate(onRow)}: the uncommitted row was picked`);
        const last = String((await count(`${GIT} .git-row[data-index]`)) - 1);
        await key("End", "End");
        const atEnd = await until(async () => (await evaluate(onRow)) === last && (await evaluate(`(() => { const r = document.querySelector('${GIT} .git-row.on'); const box = document.querySelector('${GIT} .git-rows'); if (!r || !box) return false; const x = r.getBoundingClientRect(); const b = box.getBoundingClientRect(); return x.top >= b.top - 1 && x.bottom <= b.bottom + 1; })()`)), 3);
        if (!atEnd) return failed(`End left the selection on row ${await evaluate(onRow)} of ${last}, or outside the scroller's view`);
        check((await evaluate(focusedRow)) === last, "the focus did not follow End to the last commit");
        await key("Enter", "Enter");
        if (!(await until(async () => !(await present(`${GIT} .git-details`)), 3))) return failed("↵ on the picked commit did not close its details");
        await key("Enter", "Enter");
        if (!(await until(() => present(`${GIT} .git-details`), 4))) return failed("↵ again did not open the commit's details");
        await key("Escape", "Escape");
        if (!(await until(async () => !(await present(`${GIT} .git-details`)), 3))) return failed("Esc on the focused row did not close the commit's details");
      },
      expect: [`${GIT} .git-row[tabindex="0"]`, `${GIT} .git-lanes`],
      close: async () => {},
    });
  gitRefsCleanup();
  check(git(appDir, "branch", "--format=%(refname:short)").toString() === branchesBefore, "the fixture's refs were not taken away: the branches changed");
  check(git(appDir, "tag").toString() === "v0.1.0\n", `the fixture's tag was not taken away: ${JSON.stringify(git(appDir, "tag").toString())}`);
  await palette("lens:terminal");
}

// fitProbe reads what makes the page wider than a w px screen: the layout width, the document's scroll width and
// the visual viewport's scale, and, holding the header to w px for the moment, the first header piece whose right
// edge lies past the row and every piece's width — the header's own style restored whatever happens
const fitProbe = (w) =>
  evaluate(`(() => {
    const label = (el) => {
      const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
      const words = el.getAttribute("aria-label") || (el.innerText || "").trim().split("\\n")[0].slice(0, 30);
      return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (words ? " «" + words + "»" : "");
    };
    const read = { inner: innerWidth, doc: document.documentElement.scrollWidth, scale: visualViewport ? visualViewport.scale : 1 };
    const bar = document.querySelector(".topbar");
    if (!bar) return { ...read, limit: 0, first: null, items: [] };
    const kept = bar.style.cssText;
    try {
      bar.style.width = ${JSON.stringify(`${w}px`)};
      bar.style.maxWidth = ${JSON.stringify(`${w}px`)};
      const box = bar.getBoundingClientRect();
      const limit = box.left + ${w} - parseFloat(getComputedStyle(bar).paddingRight);
      const items = [];
      let first = null;
      for (const el of [...bar.children, ...bar.querySelectorAll(".lenses > *, .lens-switch > button")]) {
        const r = el.getBoundingClientRect();
        if (r.width < 0.5) continue;
        const item = { name: label(el), left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10, width: Math.round(r.width * 10) / 10 };
        items.push(item);
        if (!first && r.right > limit + 0.5) first = item;
      }
      return { ...read, limit: Math.round(limit * 10) / 10, first, items };
    } finally {
      bar.style.cssText = kept;
    }
  })()`);

// viewportProblems holds a phone screen to its screen's own width: the layout viewport is that width (a mobile page
// wider than the screen widens innerWidth and is then scaled down to fit, which is how a phone browser hides a page
// that runs past the screen), at scale 1 and unpanned — a resize after such a zoom keeps the old scale (REM-76)
async function viewportProblems() {
  const v = await evaluate("({ inner: innerWidth, scale: visualViewport.scale, left: visualViewport.offsetLeft, top: visualViewport.offsetTop })");
  if (v.inner <= emulatedWidth + 1 && Math.abs(v.scale - 1) < 0.01 && v.left <= 1 && v.top <= 1) return [];
  const scale = Math.round(v.scale * 1000) / 1000;
  return [`the layout is ${v.inner} px wide for a ${emulatedWidth} px screen at scale ${scale}, panned by (${Math.round(v.left)}, ${Math.round(v.top)}): something runs past the screen`];
}

// fitCheck holds the page to the screen's own width: the layout viewport is the width asked for (not widened by content
// and scaled to fit, which is how a phone browser hides a page that runs past the screen) and the page does not scroll
// sideways; a failure names the header piece that widened it (REM-72)
async function fitCheck(w, label = "") {
  const fit = await evaluate("({ inner: innerWidth, scale: visualViewport.scale, doc: document.documentElement.scrollWidth })");
  const widthOk = Math.abs(fit.inner - w) <= 1 && Math.abs(fit.scale - 1) < 0.01;
  const docOk = fit.doc <= fit.inner + 1;
  let detail = "";
  if (!widthOk || !docOk) {
    const probe = await fitProbe(w);
    const parts = [];
    if (probe.first) parts.push(`first past the row: ${probe.first.name} right ${probe.first.right} of ${probe.limit}`);
    parts.push(`inner ${probe.inner}, scroll ${probe.doc}, scale ${Math.round(probe.scale * 1000) / 1000}`);
    parts.push(`header: ${probe.items.slice(0, 12).map((item) => `${item.name}:${item.width}`).join(", ")}`);
    detail = ("; " + parts.join("; ")).slice(0, 400);
  }
  const at = label ? ` (${label})` : "";
  check(widthOk, `the page is ${fit.inner} px of layout at scale ${Math.round(fit.scale * 1000) / 1000} in a ${w} px screen: something runs past the screen${at}${detail}`);
  check(docOk, `the page scrolls sideways: ${fit.doc} px of ${w}${at}${detail}`);
}

// ---- REM-50: the phone layout — two control rows above the content, the header's agent picker where the tab strip
// rests, the tools menu holding search, find, run and the View rows, 44 px targets, landscape, the keyboard's fit and
// the transitions at 768/769 and at 960/961 (touch) and 920/921 (desk)

// controlRows counts the persistent control rows above the content: the centres of the shown controls in .app-main
// above the pane body's top, grouped within 8 px; transient rows (the find row, menus, the sidebar) are not counted
async function controlRows() {
  return evaluate(`(() => {
    const body = document.querySelector(".pane-body");
    const bottom = body ? body.getBoundingClientRect().top : innerHeight;
    const rows = [];
    const who = (el) => (el.getAttribute("aria-label") || el.className || el.tagName).toString().split(" ")[0];
    for (const el of document.querySelectorAll('.app-main button, .app-main [role="tab"], .app-main a[href], .app-main input, .app-main textarea')) {
      if (el.closest(".pane-body, .menu, .sidebar, .popover, .modal, .toast, .find-row, [hidden], [inert]")) continue;
      const s = getComputedStyle(el);
      if (s.display === "none" || s.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cy = r.top + r.height / 2;
      if (cy >= bottom) continue;
      const row = rows.find((g) => Math.abs(g.y - cy) <= 8);
      if (row) row.names.push(who(el) + "@" + Math.round(r.top) + "+" + Math.round(r.height));
      else rows.push({ y: cy, names: [who(el) + "@" + Math.round(r.top) + "+" + Math.round(r.height)] });
    }
    return rows.map((g) => Math.round(g.y) + " " + g.names.join(", "));
  })()`);
}

// pressMenuItem presses the open menu's first row whose words include the given text; nothing is pressed if none does
async function pressMenuItem(words) {
  const at = await evaluate(`(() => {
    const el = [...document.querySelectorAll(".menu .menu-item")].find((i) => i.textContent.includes(${JSON.stringify(words)}));
    if (!el) return null;
    el.scrollIntoView({ block: "nearest" });
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  })()`);
  if (!at) return false;
  await press(at);
  return true;
}

async function phoneWidthScreens() {
  promptsChat = true;
  dressLongTabs = true;
  dressDenied = false;
  fakeMode = pass.lang === "ru" ? "acceptEdits" : "bypass";
  const label = LONG_TABS[pass.lang][0];
  const label2 = LONG_TABS[pass.lang][1];
  const wantWords = pass.lang === "ru" ? "принимать правки" : "bypass permissions";
  const words = pass.lang === "ru" ? { find: "Найти в этом разговоре", rename: "Переименовать вкладку", close: "Закрыть вкладку" } : { find: "Find in this conversation", rename: "Rename tab", close: "Close tab" };
  await palette("lens:chat");
  const ready = await until(
    () =>
      evaluate(
        `document.querySelector(".agent-picker .title-agent")?.textContent === ${JSON.stringify(label)} && document.querySelector(".composer-mode .mode-chip-words")?.textContent === ${JSON.stringify(wantWords)} && !document.querySelector(".chat-denied")`,
      ),
    30,
  );
  if (!ready) failed("the long tab names, the permission mode's words or the chat without its denied notice never came up");
  for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932]]) {
    await screen(`phone-${w}`, {
      open: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await sleep(400);
        await fitCheck(w);
        // the compact layout has no tab strip and no split-pane row, and holds two control rows over the content
        check(!(await present(".tabstrip")) && !(await present(".split-panes")), "the tab strip is drawn on a phone");
        const rows = await controlRows();
        check(rows.length <= 2, `the phone header has ${rows.length} control rows above the content, not at most two: ${JSON.stringify(rows)}`);
        // the header names the pane in its tab's words through the picker and keeps them readable
        const title = await evaluate(`(() => {
          const a = document.querySelector(".agent-picker .title-agent");
          if (!a) return null;
          const r = a.getBoundingClientRect(), s = getComputedStyle(a);
          return { shown: r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden", text: a.textContent, width: r.width, scroll: a.scrollWidth };
        })()`);
        check(!!title?.shown, "the header does not show the pane's words");
        check(!!title && title.text.includes(label.slice(0, 12)), `the header does not name the selected tab: ${title?.text}`);
        check(!!title && title.width >= Math.min(64, title.scroll), `the header's agent words only got ${Math.round(title?.width ?? 0)} px of ${Math.round(Math.min(64, title?.scroll ?? 0))}`);
        // the composer: 44×44 controls, Stop and Send apart on one line, the mode's whole words sharing that row when
        // they fit beside the actions, else standing on a row of their own above (REM-68)
        for (const p of await probeTargets(".composer-send, .composer-stop, .composer-tools .composer-attach, .composer-tools .mode-chip", 44, 44)) failed(p);
        const geo = await evaluate(`(() => {
          const box = (s) => document.querySelector(s)?.getBoundingClientRect();
          const send = box(".composer-send"), stop = box(".composer-stop"), attach = box(".composer-tools .composer-attach");
          if (!send || !stop || !attach) return null;
          return { gap: send.left - stop.right, send: send.top + send.height / 2, stop: stop.top + stop.height / 2, attach: attach.top + attach.height / 2 };
        })()`);
        check(!!geo, "Stop and Send are not both in the composer");
        check(!!geo && geo.gap >= 8, `Stop and Send are ${geo ? Math.round(geo.gap * 10) / 10 : "?"} px apart, not 8`);
        check(!!geo && Math.abs(geo.stop - geo.send) <= 1 && Math.abs(geo.attach - geo.send) <= 1, "Stop, Send and the composer's tools are not on one line");
        const chip = await evaluate(`(() => {
          const words = document.querySelector(".composer-mode .mode-chip-words");
          const row = document.querySelector(".composer-mode")?.getBoundingClientRect();
          const chip = document.querySelector(".composer-mode .mode-chip:not(.composer-mode-sizer)")?.getBoundingClientRect();
          const tool = document.querySelector(".composer-tools .composer-attach")?.getBoundingClientRect();
          const send = document.querySelector(".composer-send")?.getBoundingClientRect();
          if (!words || !row || !chip || !tool || !send) return null;
          return { text: words.textContent, scroll: words.scrollWidth, client: words.clientWidth, above: row.bottom <= tool.top + 1, shares: Math.abs(chip.top + chip.height / 2 - (send.top + send.height / 2)) <= 1 && chip.right <= tool.left + 1 };
        })()`);
        check(!!chip && chip.text === wantWords, `the mode chip reads «${chip?.text}», not «${wantWords}»`);
        check(!!chip && chip.scroll <= chip.client + 1, `the mode chip cuts its words: ${chip?.scroll} px in ${chip?.client}`);
        check(!!chip && (chip.above || chip.shares), "the mode chip neither shares the tools row nor stands on a row of its own");
        // the header's controls reach 44 px square, the picker and the lens buttons 44 px tall; other header and
        // composer controls take a 24 px minimum
        for (const p of await probeTargets(".topbar .burger, .topbar .bell, .tools-btn", 44, 44)) failed(p);
        for (const p of await probeTargets(".agent-picker", "own", 44)) failed(p);
        for (const p of await probeTargets(".lens-switch > button", "own", 44)) failed(p);
        const focus = ".topbar button, .topbar a[href], .topbar [role=tab], .topbar input, .topbar textarea, .composer button, .composer a[href], .composer [role=tab], .composer input, .composer textarea";
        for (const p of await probeTargets(focus, 24, 24)) failed(p);
        await evaluate(`(() => { const log = document.querySelector(".lens-pane:not([hidden]) .chat-log"); if (log) log.scrollTop = log.scrollHeight; })()`);
        await sleep(200);
        for (const p of await probeTargets(".lens-pane:not([hidden]) .chat-log .turn-more", 24, 24)) failed(p);
      },
      expect: [".agent-picker .title-agent", ".agent-picker .title-name", ".composer-mode .mode-chip", ".composer-stop", ".composer-send"],
      close: async () => {},
    });
  }
  // the phone turned on its side and back: still compact, the picker stays and the lens still mounts nothing unseen
  await screen("phone-rotate", {
    open: async () => {
      for (const [w, h] of [[390, 844], [844, 390], [390, 844]]) {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await sleep(400);
        await fitCheck(w);
        check(await present(".agent-picker") && !(await present(".tabstrip")), `the layout at ${w}×${h} is not the compact one`);
        const rows = await controlRows();
        check(rows.length <= 2, `at ${w}×${h} the header has ${rows.length} control rows, not at most two: ${JSON.stringify(rows)}`);
      }
    },
    expect: [".agent-picker .title-agent", ".composer-mode .mode-chip"],
    close: async () => {},
  });
  // the phone in landscape: compact at 568×320, 844×390 and 932×430 — two rows, Stop and Send reachable, the lens row
  // yielding while the composer has the keyboard
  await screen("phone-landscape", {
    open: async () => {
      for (const [w, h] of [[568, 320], [844, 390], [932, 430]]) {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await sleep(400);
        await fitCheck(w);
        check(await present(".agent-picker") && !(await present(".tabstrip")), `the landscape layout at ${w}×${h} is not the compact one`);
        const rows = await controlRows();
        check(rows.length <= 2, `at ${w}×${h} the header has ${rows.length} control rows, not at most two: ${JSON.stringify(rows)}`);
        const sendStop = await evaluate(`(() => {
          const at = (s) => {
            const el = document.querySelector(s);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { top: r.top, bottom: r.bottom, hit: !!hit && (hit === el || el.contains(hit)) };
          };
          return { send: at(".composer-send"), stop: at(".composer-stop"), h: innerHeight };
        })()`);
        check(!!sendStop.send && !!sendStop.stop && sendStop.send.hit && sendStop.stop.hit, `at ${w}×${h} Stop or Send is covered`);
        check(sendStop.send.bottom <= sendStop.h + 1 && sendStop.send.top >= 0 && sendStop.stop.bottom <= sendStop.h + 1 && sendStop.stop.top >= 0, `at ${w}×${h} Stop or Send is outside the screen`);
        await evaluate(`document.querySelector(".composer textarea")?.focus()`);
        await sleep(150);
        const typed = await evaluate(`(() => { const row = document.querySelector(".topbar .lenses"), rail = document.querySelector(".rail"); return { lenses: getComputedStyle(row).display, rail: getComputedStyle(rail).display }; })()`);
        check(typed.lenses === "none" && typed.rail === "none", `at ${w}×${h} with the composer focused the lens row (${typed.lenses}) or the rail (${typed.rail}) still shows`);
        await evaluate(`document.activeElement?.blur()`);
        await sleep(150);
        check(await evaluate(`getComputedStyle(document.querySelector(".topbar .lenses")).display !== "none"`), `at ${w}×${h} the lens row did not come back after blur`);
      }
    },
    expect: [".agent-picker .title-agent"],
    close: async () => {},
  });
  // the picker's menu: the workspace's tabs, renaming and closing behind the same dialogs the strip asks, the dot for
  // another pane waiting, and the keyboard's Enter and Esc
  await screen("phone-picker", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(400);
      check(await evaluate(`!!document.querySelector(".agent-picker.has-news")`), "the picker shows no dot while another pane of the workspace waits");
      await tap(".agent-picker");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the agent picker opened no menu");
      const rows = await evaluate(`(() => {
        const items = [...document.querySelectorAll(".menu [role=menuitemcheckbox]")];
        const on = items.find((i) => i.getAttribute("aria-checked") === "true");
        return { count: items.length, on: on?.textContent ?? "", all: items.map((i) => i.textContent) };
      })()`);
      check(rows.count === 2, `the picker lists ${rows.count} panes of the workspace, not its two tabs`);
      check(rows.on.includes(label.slice(0, 12)), `the picker marks «${rows.on}» as on screen, not the selected tab`);
      if (!(await pressMenuItem(words.rename))) throw new Error("the picker offers no rename");
      if (!(await until(() => present(".modal"), 4))) throw new Error("Rename opened no dialog");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".modal")), 3))) failed("Esc did not close the rename dialog");
      await tap(".agent-picker");
      await until(() => present(".menu"), 4);
      if (!(await pressMenuItem(words.close))) throw new Error("the picker offers no Close tab");
      if (!(await until(() => present(".confirm-text"), 4))) throw new Error("Close tab asked no confirm");
      await tap(await mark(`[...document.querySelectorAll('.modal')].pop()?.querySelector('.modal-actions .btn:not(.danger)')`, "confirm-cancel"));
      if (!(await until(async () => !(await present(".confirm-text")), 3))) failed("Cancel did not close the tab's confirm");
      // another row opens its pane and the dot follows the pane on screen
      await tap(".agent-picker");
      await until(() => present(".menu"), 4);
      if (!(await pressMenuItem(label2.slice(0, 16)))) throw new Error("the picker has no row for the workspace's second tab");
      if (!(await until(() => evaluate(`new URLSearchParams(location.search).get("pane") === ${JSON.stringify(paneA2)}`), 6))) failed("picking the second row did not open its pane");
      if (!(await until(() => evaluate(`document.querySelector(".agent-picker .title-agent")?.textContent === ${JSON.stringify(label2)}`), 6))) failed("the header does not name the second tab once picked");
      check(!(await present(".agent-picker.has-news")), "the picker still shows a dot on the pane doing the waiting");
      await tap(".agent-picker");
      await until(() => present(".menu"), 4);
      if (!(await pressMenuItem(label.slice(0, 16)))) throw new Error("the picker has no row back to the first tab");
      if (!(await until(() => evaluate(`new URLSearchParams(location.search).get("pane") === ${JSON.stringify(paneA1)}`), 6))) failed("picking the first row did not open its pane");
      if (!(await until(() => present(".agent-picker.has-news"), 6))) failed("the dot did not come back while the other pane waits");
      // the keyboard: Enter opens the picker's menu and Esc closes it, the focus back on the picker
      await evaluate(`document.querySelector(".agent-picker")?.focus()`);
      await activate();
      if (!(await until(() => present(".menu"), 4))) failed("Enter on the picker opened no menu");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu")), 4))) failed("Esc did not close the picker's menu");
      check(await evaluate(`document.activeElement?.classList.contains("agent-picker") === true`), "after Esc the focus is not back on the picker");
    },
    expect: [".agent-picker .title-agent"],
    close: async () => {
      await closeAll();
    },
  });
  // the tools menu: Find opens the row under the header with its field focused, and Esc closes it
  await screen("phone-tools-find", {
    open: async () => {
      await tap(".tools-btn");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the tools menu did not open");
      if (!(await pressMenuItem(words.find))) throw new Error("the tools menu offers no Find");
      if (!(await until(() => present(".find-row"), 4))) throw new Error("Find opened no row under the header");
      check(await evaluate(`!!document.activeElement?.closest(".find-row")`), "the find row's field did not take the focus");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".find-row")), 4))) failed("Esc did not close the find row");
    },
    expect: [".agent-picker .title-agent"],
    close: async () => {
      await closeAll();
    },
  });
  // the transitions: 768 px compact, 769 px not; the touch landscape up to 960 px, not at 961 px
  await screen("phone-transitions", {
    open: async () => {
      const at = async (w, h, compact) => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await sleep(400);
        await fitCheck(w);
        const seen = await evaluate(`({ picker: !!document.querySelector(".agent-picker"), strip: !!document.querySelector(".tabstrip"), tools: !!document.querySelector(".tools-btn") })`);
        check(seen.picker === compact && seen.strip === !compact && seen.tools === compact, `at ${w}×${h} the layout is ${JSON.stringify(seen)}`);
      };
      await at(768, 1024, true);
      await at(769, 1024, false);
      await at(960, 430, true);
      await at(961, 430, false);
    },
    expect: [".pane-area .pane-body"],
    close: async () => {},
  });
  promptsChat = false;
  dressLongTabs = false;
  dressDenied = true;
  fakeMode = "acceptEdits";
  await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  if (!(await until(() => evaluate(`document.querySelector(".agent-picker .title-agent")?.textContent !== ${JSON.stringify(label)}`), 30))) failed("the long tab names stay after the phone widths");
  await palette("lens:terminal");
  await terminalReading();
}

// ---- REM-67: the phone header — the two-line picker, its menu, the pill's per cent sign and the lens row ----

// HEADER_PROBE reads the phone header as the browser drew it: the picker's two lines and their boxes, whether each
// box's own scroll fits its client, the attention dot's pseudo-element box beside them, the four lens words in their
// buttons and the usage pill's figure, per cent sign and marker
const HEADER_PROBE = `(() => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const whole = (el) => !!el && el.scrollWidth <= el.clientWidth + 1;
  const inside = (r, o, slack = 0.5) => !!r && !!o && r.left >= o.left - slack && r.right <= o.right + slack && r.top >= o.top - slack && r.bottom <= o.bottom + slack;
  const meets = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const picker = document.querySelector(".topbar .agent-picker");
  if (!picker) return { picker: null };
  const box = rect(picker);
  const target = rect(picker.querySelector(".picker-target"));
  const place = rect(picker.querySelector(".picker-place"));
  const agent = picker.querySelector(".title-agent");
  const head = picker.querySelector(".title-agent-head");
  const tail = picker.querySelector(".title-agent-tail");
  const name = picker.querySelector(".title-name");
  const machine = picker.querySelector(".title-machine");
  const dotStyle = getComputedStyle(picker, "::after");
  let dot = null;
  if (dotStyle.content !== "none" && dotStyle.visibility !== "hidden" && parseFloat(dotStyle.width) > 0) {
    const w = parseFloat(dotStyle.width), h = parseFloat(dotStyle.height);
    const left = box.right - parseFloat(dotStyle.right) - w, top = box.top + parseFloat(dotStyle.top);
    dot = { left, top, right: left + w, bottom: top + h, width: w, height: h };
  }
  const lens = [...document.querySelectorAll(".topbar .lens-switch > button")].map((button) => {
    const wordEl = button.querySelector(".lens-word");
    const word = rect(wordEl), btn = rect(button);
    return { lens: button.dataset.lens, text: wordEl ? wordEl.textContent : button.textContent, whole: whole(wordEl), word, btn, spill: !!word && !!btn && (word.right > btn.right + 0.5 || word.left < btn.left - 0.5 || word.top < btn.top - 0.5 || word.bottom > btn.bottom + 0.5) };
  });
  const pillEl = document.querySelector(".topbar .usage-pill");
  let pill = null;
  if (pillEl) {
    const pctEl = pillEl.querySelector(".usage-pill-pct");
    const markEl = pillEl.querySelector(".usage-pill-mark");
    pill = {
      box: rect(pillEl),
      ctx: pillEl.querySelector(".usage-pill-ctx") ? pillEl.querySelector(".usage-pill-ctx").textContent : "",
      num: rect(pillEl.querySelector(".usage-pill-num")),
      pct: pctEl ? { display: getComputedStyle(pctEl).display, box: rect(pctEl) } : null,
      mark: markEl ? { className: markEl.className, box: rect(markEl), shown: getComputedStyle(markEl).visibility !== "hidden" } : null,
    };
  }
  return {
    box, target, place,
    placeUnder: !!target && !!place && place.top >= target.bottom - 0.5,
    linesInPicker: !!target && !!place && target.top >= box.top - 0.5 && place.bottom <= box.bottom + 0.5,
    agent: { text: agent ? agent.textContent : "", box: rect(agent), inside: inside(rect(agent), box) && inside(rect(agent), screen) },
    head: { text: head ? head.textContent : "", whole: whole(head), box: rect(head) },
    tail: { present: !!tail, text: tail ? tail.textContent : "", whole: whole(tail), box: rect(tail) },
    name: { text: name ? name.textContent : "", box: rect(name), whole: whole(name), em: name ? parseFloat(getComputedStyle(name).fontSize) : 0, inside: inside(rect(name), box) && inside(rect(name), screen) },
    machine: machine ? { text: machine.textContent, box: rect(machine), whole: whole(machine), inside: inside(rect(machine), box) } : null,
    dot, dotMeets: { target: meets(dot, target), place: meets(dot, place) },
    lens, pill, inner: innerWidth,
  };
})()`;
const headerProbe = () => evaluate(HEADER_PROBE);

// headerWordsWhole says the picker's top line is drawn whole: its head (and the tail, where one differs) fit their
// own boxes and every box lies inside the picker and the screen
const headerWordsWhole = (p) =>
  !!p?.box && p.agent.inside && p.head.whole && (!p.tail.present || (p.tail.whole && !!p.tail.box && p.tail.box.right <= p.box.right + 0.5));

// tailWordShown says the word inside the picker's differing tail is drawn inside the tail, the picker and the screen:
// a Range over the word's glyphs, not the text's content
const tailWordShown = (word) =>
  evaluate(`(() => {
    const picker = document.querySelector(".topbar .agent-picker");
    const tail = picker && picker.querySelector(".title-agent-tail");
    if (!tail) return false;
    const node = [...tail.childNodes].find((n) => n.nodeType === 3 && n.textContent.includes(${JSON.stringify(word)}));
    if (!node) return false;
    const at = node.textContent.indexOf(${JSON.stringify(word)});
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + ${JSON.stringify(word)}.length);
    const box = tail.getBoundingClientRect(), pr = picker.getBoundingClientRect();
    const rects = [...range.getClientRects()];
    return rects.length > 0 && rects.every((r) => r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.left >= pr.left - 0.5 && r.right <= pr.right + 0.5 && r.right <= innerWidth + 0.5 && r.left >= -0.5);
  })()`);

// menuProbe reads the picker's opened menu: the first row is the place's heading; the checked row's label wraps whole
// inside the menu and the screen; every row's words are listed for the sharing checks
const menuProbe = () =>
  evaluate(`(() => {
    const menu = document.querySelector(".menu");
    if (!menu) return null;
    const first = menu.firstElementChild;
    const mr = menu.getBoundingClientRect();
    const on = menu.querySelector('[role=menuitemcheckbox][aria-checked="true"]');
    const text = on ? on.textContent : "";
    let labelWhole = false;
    if (on) {
      const wrap = on.querySelector(".menu-text");
      const labelNode = wrap ? [...wrap.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim() !== "") : null;
      if (labelNode) {
        const range = document.createRange();
        range.selectNodeContents(labelNode);
        const rects = [...range.getClientRects()];
        labelWhole = rects.length > 0 && rects.every((r) => r.left >= mr.left - 0.5 && r.right <= mr.right + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= mr.top - 0.5 && r.bottom <= mr.bottom + 0.5);
      }
    }
    return {
      headingFirst: !!first && first.classList.contains("menu-heading"),
      heading: first && first.classList.contains("menu-heading") ? first.textContent : "",
      rows: [...menu.querySelectorAll(".menu-item")].map((row) => row.textContent),
      checked: text,
      checkedWhole: labelWhole,
      inside: mr.left >= -0.5 && mr.right <= innerWidth + 0.5,
      box: { left: mr.left, right: mr.right, top: mr.top, bottom: mr.bottom, width: mr.width },
    };
  })()`);

// phoneAt emulates a phone's viewport at w × h — touch and all — and gives the page a moment to lay out
const phoneAt = async (w, h = 568) => {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
  await sleep(350);
};
// openApp loads a phone screen by its query, waits for the agent picker and the screen's own wait, then lets it settle
const openApp = async (query, wait) => {
  await send("Page.navigate", { url: `${base}/?${query}` });
  if (!(await until(() => present(".agent-picker"), 20))) throw new Error(`the phone header did not come up at ${query}`);
  if (wait && !(await until(wait, 15))) throw new Error(`the screen at ${query} did not settle`);
  await sleep(300);
};
// targets checks what a finger hits in the phone's header and composer: 44 px square controls and 24 px focusables
const targets = async () => {
  for (const p of await probeTargets(".topbar .burger, .topbar .bell, .tools-btn", 44, 44)) failed(p);
  for (const p of await probeTargets(".agent-picker", "own", 44)) failed(p);
  for (const p of await probeTargets(".lens-switch > button", "own", 44)) failed(p);
  const focus = ".topbar button, .topbar a[href], .topbar [role=tab], .topbar input, .topbar textarea, .composer button, .composer a[href], .composer [role=tab], .composer input, .composer textarea";
  for (const p of await probeTargets(focus, 24, 24)) failed(p);
};
// rowsOk checks the header takes at most two control rows above the content
const rowsOk = async (label) => {
  const rows = await controlRows();
  check(rows.length <= 2, `${label}: the header has ${rows.length} control rows above the content, not at most two: ${JSON.stringify(rows)}`);
};

// REM-72 (QC-08): the phone header fits every screen — the lens row gives up its dead space before any word and never
// widens the page. LENS_WORDS are the four lenses' own words in each language; fitHeader reads the header after a fit
// check at w px: every lens button inside the screen and its word the language's own full word (Chat and Git always
// whole, every word whole from 375 px), the pill's figure and its sign, at normal text "Claude Code" whole on the
// picker, at most two control rows, the hit areas, and keyboard focus on each lens button wholly on screen
const LENS_WORDS = { en: ["Chat", "Terminal", "Changes", "Git"], ru: ["Чат", "Терминал", "Изменения", "Git"] };
const fitHeader = async (w, label, { normalText = false, twins = false, pct = "62%", marker } = {}) => {
  const p = await headerProbe();
  const words = LENS_WORDS[pass.lang];
  check(p.lens.length === 4, `${label}: the header draws ${p.lens.length} lenses, not four`);
  for (const [i, l] of p.lens.entries()) {
    check(!!l.btn && l.btn.left >= -0.5 && l.btn.right <= p.inner + 0.5, `${label}: the ${l.lens} lens button is not inside the screen: ${JSON.stringify(l.btn)} of ${p.inner}`);
    check(l.btn.width >= 23.5, `${label}: the ${l.lens} lens button is ${l.btn.width} px wide, under 24`);
    check(!l.spill, `${label}: the ${l.lens} word spills out of its button: ${JSON.stringify({ word: l.text, wordBox: l.word, btn: l.btn })}`);
    check(l.text === words[i], `${label}: the ${l.lens} lens reads ${JSON.stringify(l.text)}, not ${JSON.stringify(words[i])}`);
    if (w >= 375 || l.lens === "chat" || l.lens === "git") check(l.whole, `${label}: the ${l.lens} lens word is cut: ${l.text}`);
  }
  check(!!p.pill, `${label}: the header draws no usage pill`);
  check(p.pill?.ctx === pct, `${label}: the pill reads ${JSON.stringify(p.pill?.ctx)}, not ${JSON.stringify(pct)}`);
  if (pct !== "—") check(!!p.pill?.pct && p.pill.pct.display !== "none" && p.pill.pct.box.width > 0, `${label}: the pill's per cent sign is ${JSON.stringify(p.pill?.pct)}`);
  if (marker === "warn") check(!!p.pill?.mark && p.pill.mark.shown && /is-amber|is-red/.test(p.pill.mark.className), `${label}: the plan marker is ${JSON.stringify(p.pill?.mark)}, not shown amber`);
  if (marker === "calm") check(!!p.pill?.mark && !p.pill.mark.shown, `${label}: the plan marker is ${JSON.stringify(p.pill?.mark)}, not hidden`);
  if (normalText && !twins) {
    check(p.agent.text === "Claude Code", `${label}: the picker's top line reads ${JSON.stringify(p.agent.text)}, not "Claude Code"`);
    check(headerWordsWhole(p), `${label}: "Claude Code" is cut: ${JSON.stringify({ agent: p.agent, head: p.head, tail: p.tail })}`);
  }
  await rowsOk(label);
  await targets();
  const focus = await evaluate(`(() => {
    const bad = [];
    for (const button of document.querySelectorAll(".topbar .lens-switch > button:not(:disabled)")) {
      button.focus();
      const r = button.getBoundingClientRect();
      if (document.activeElement === button && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5) continue;
      bad.push(button.dataset.lens + " [" + [r.left, r.top, r.right, r.bottom].map(Math.round).join(",") + "] focused=" + (document.activeElement === button));
    }
    document.activeElement?.blur?.();
    return bad;
  })()`);
  for (const b of focus) failed(`${label}: the lens button does not take keyboard focus wholly on screen: ${b}`);
};

// phoneFitScreens runs first in every phone pass: the page as it came up, then fresh pages at every width, both text
// sizes, the usage states and the twin long names, and one page resized and turned through the widths — each fit
// checked and the header's own state read; the pass's look and viewport come back for the screens that follow
async function phoneFitScreens() {
  const savedText = pass.look["text.size"] ?? "normal";
  const baseUsage = DRESS[paneA1]?.usage;
  const chat = `machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`;
  const sizes = ["normal", "larger"];
  // the plan-offer toast is dressed on every phone page from the pass's start: it would cover the composer and the
  // lens row while these screens press and measure, so it stays dismissed here and comes back for the screens after
  const plansBefore = await evaluate(`localStorage.getItem("remuda.limits.offers.seen")`);
  const quietOffers = async () => {
    await setPref("limits.offers.seen", [PLAN_OFFER.id]);
    await until(async () => !(await present('[data-toast^="plan-offer-"]')), 3);
  };
  const restoreOffers = async () => {
    if (plansBefore === null) await evaluate(`(() => { localStorage.removeItem("remuda.limits.offers.seen"); dispatchEvent(new StorageEvent("storage", { key: "remuda.limits.offers.seen" })); })()`);
    else await setPref("limits.offers.seen", JSON.parse(plansBefore));
  };
  const restore = async () => {
    await restoreOffers();
    calmLimits = false;
    if (baseUsage === undefined) delete DRESS[paneA1].usage;
    else DRESS[paneA1].usage = baseUsage;
    dressTwinTabs = false;
    await setPref("text.size", savedText);
    await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
    await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal`, () => present(".pane-area .pane-body"));
    await closeAll();
  };
  const usageStates = (calm) => {
    const all = [
      { name: "62", usage: baseUsage, pct: "62%" },
      { name: "0", usage: baseUsage ? { ...baseUsage, context: 0 } : undefined, pct: "0%" },
      { name: "100", usage: baseUsage ? { ...baseUsage, context: baseUsage.window } : undefined, pct: "100%" },
      { name: "unknown", usage: undefined, pct: "—" },
    ];
    return calm ? all.filter((s) => s.name === "100") : all;
  };
  await screen("phone-fit", {
    open: async () => {
      await fitCheck(pass.width, "the pass as it came up");
      await quietOffers();
      for (const size of sizes) {
        await setPref("text.size", size);
        for (const [w, h] of [[320, 568], [375, 812], [384, 800], [385, 800], [390, 844], [430, 932], [568, 320], [844, 390]]) {
          const label = `${size} text ${w}×${h}`;
          await phoneAt(w, h);
          await openApp(chat, () => present(".topbar .usage-pill"));
          await fitCheck(w, label);
          await fitHeader(w, label, { normalText: size === "normal" });
        }
      }
      for (const size of sizes) {
        await setPref("text.size", size);
        for (const [w, h] of [[385, 800], [390, 844]]) {
          for (const calm of [false, true]) {
            calmLimits = calm;
            for (const state of usageStates(calm)) {
              if (state.usage === undefined) delete DRESS[paneA1].usage;
              else DRESS[paneA1].usage = state.usage;
              const label = `${size} text ${w}×${h} ${state.pct} ${calm ? "calm" : "warning"}`;
              await phoneAt(w, h);
              await openApp(chat, () => present(".topbar .usage-pill"));
              await fitCheck(w, label);
              await fitHeader(w, label, { normalText: size === "normal", pct: state.pct, marker: calm ? "calm" : "warn" });
            }
          }
        }
      }
      calmLimits = false;
      if (baseUsage === undefined) delete DRESS[paneA1].usage;
      else DRESS[paneA1].usage = baseUsage;
      dressTwinTabs = true;
      await setPref("text.size", "larger");
      const [one] = TWIN_TABS[pass.lang];
      for (const [w, h] of [[320, 568], [385, 800], [390, 844]]) {
        const label = `larger text twins ${w}×${h}`;
        await phoneAt(w, h);
        await openApp(chat, () => evaluate(`document.querySelector(".agent-picker .title-agent")?.textContent === ${JSON.stringify(one)} && !!document.querySelector(".lens-pane:not([hidden])")`));
        await fitCheck(w, label);
        await fitHeader(w, label, { twins: true });
      }
    },
    expect: [".topbar .agent-picker", ".topbar .lens-switch"],
    close: restore,
  });
  await screen("phone-fit-resize", {
    open: async () => {
      await quietOffers();
      const steps = [[320, 568], [375, 812], [384, 800], [385, 800], [390, 844], [430, 932], [844, 390], [390, 844], [568, 320], [320, 568]];
      for (const size of sizes) {
        await setPref("text.size", size);
        await phoneAt(320, 568);
        await openApp(chat, () => present(".topbar .usage-pill"));
        let before = "fresh";
        for (const [i, [w, h]] of steps.entries()) {
          if (i > 0) await phoneAt(w, h);
          const label = `${size} text ${w}×${h} after ${before}`;
          await fitCheck(w, label);
          const git = await evaluate(`(() => { const b = document.querySelector('.topbar .lens-switch > button[data-lens="git"]')?.getBoundingClientRect(); return !!b && b.left >= -0.5 && b.right <= innerWidth + 0.5 && b.top >= -0.5 && b.bottom <= innerHeight + 0.5; })()`);
          check(git, `${label}: the Git lens is not inside the screen`);
          before = `${w}×${h}`;
        }
      }
    },
    expect: [".topbar .agent-picker", ".topbar .lens-switch"],
    close: restore,
  });
}

async function phoneHeaderScreens() {
  const savedText = pass.look["text.size"] ?? "normal";
  const baseUsage = DRESS[paneA1]?.usage;

  // at normal text, the default width of the app's first tab on screen: the agent's whole name on the top line, the
  // place under it, the pill reading 62 %, every lens word whole (AC-001, AC-002, AC-007, AC-008)
  for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932]]) {
    await screen(`phone-header-${w}`, {
      open: async () => {
        await setPref("text.size", "normal");
        await phoneAt(w, h);
        await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`, () => present(".topbar .usage-pill"));
        await fitCheck(w);
        await rowsOk(`at ${w} px`);
        const p = await headerProbe();
        check(p.agent.text === "Claude Code", `at ${w} px the picker's top line reads ${JSON.stringify(p.agent.text)}, not "Claude Code"`);
        check(headerWordsWhole(p), `at ${w} px "Claude Code" is cut: ${JSON.stringify({ agent: p.agent, head: p.head, tail: p.tail })}`);
        check(!!p.dot && !p.dotMeets.target && !p.dotMeets.place, `at ${w} px the attention dot is ${p.dot ? "over a line of words" : "missing"}`);
        check(p.placeUnder && p.linesInPicker, `at ${w} px the place is not a second line under the target`);
        check(p.name.text === "app" && !!p.name.box && p.name.box.width >= 2 * p.name.em - 0.5 && p.name.inside, `at ${w} px the project name is ${JSON.stringify(p.name)}, not "app" drawn inside the picker`);
        check((await count(".title-sep")) === 0, "a separator still stands between the place and the target");
        check(Math.abs(p.box.height - 44) <= 0.5, `at ${w} px the picker is ${p.box.height} px tall, not 44`);
        check(!!p.pill && p.pill.ctx === "62%" && !!p.pill.pct && p.pill.pct.display !== "none" && p.pill.pct.box.width > 0, `at ${w} px the pill reads ${JSON.stringify(p.pill?.ctx)} with its sign ${JSON.stringify(p.pill?.pct)}`);
        for (const l of p.lens) check(l.whole, `at ${w} px the ${l.lens} lens word is cut: ${l.word}`);
        await targets();
      },
      expect: [".topbar .agent-picker .title-agent", ".topbar .agent-picker .picker-place", ".topbar .usage-pill"],
      close: async () => {},
    });
  }

  // larger text at the same widths: the two lines stay apart inside the picker; at 320 px the long lens words take an
  // ellipsis inside their buttons before anything leaves the row, Chat and Git stay whole and no button is narrower
  // than 24 px; from 375 px every lens word is whole (AC-008)
  for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932]]) {
    await screen(`phone-header-larger-${w}`, {
      open: async () => {
        await setPref("text.size", "larger");
        await phoneAt(w, h);
        await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`, () => present(".topbar .usage-pill"));
        await fitCheck(w);
        await rowsOk(`at ${w} px, larger text`);
        const p = await headerProbe();
        check(p.placeUnder && p.linesInPicker && p.target.bottom <= p.place.top + 0.5, `at ${w} px larger the picker's two lines meet or leave it: ${JSON.stringify({ target: p.target, place: p.place, box: p.box })}`);
        for (const l of p.lens) {
          check(!l.spill, `at ${w} px larger the ${l.lens} word spills out of its button: ${JSON.stringify({ word: l.word, wordBox: l.word, btn: l.btn })}`);
          check(l.btn.width >= 23.5, `at ${w} px larger the ${l.lens} button is ${l.btn.width} px wide, under 24`);
          if (w >= 375 || l.lens === "chat" || l.lens === "git") check(l.whole, `at ${w} px larger the ${l.lens} lens word is cut: ${l.word}`);
        }
        await targets();
      },
      expect: [".topbar .agent-picker .title-agent"],
      close: async () => {},
    });
  }

  // the twin long names: the ending that differs stays on screen after the terminal lens and back, after picking the
  // second tab, after the rotation and back, at 320 and at 390 px; one press or Enter opens the menu led by the place
  // with the checked row's full name whole, and Esc returns the focus to the picker (AC-003, AC-004)
  await screen("phone-header-twins", {
    open: async () => {
      dressTwinTabs = true;
      await setPref("text.size", savedText);
      const [one, two] = TWIN_TABS[pass.lang];
      const [wordOne, wordTwo] = TWIN_DIFF[pass.lang];
      const shown = () => evaluate(`document.querySelector(".agent-picker .title-agent")?.textContent ?? ""`);
      const picked = (pane) => evaluate(`new URLSearchParams(location.search).get("pane") === ${JSON.stringify(pane)}`);
      await phoneAt(320, 568);
      await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`, () => evaluate(`document.querySelector(".agent-picker .title-agent")?.textContent === ${JSON.stringify(one)} && !!document.querySelector(".lens-pane:not([hidden])")`));
      check(await tailWordShown(wordOne), `at 320 px the first tab's ending «${wordOne}» is not on screen`);
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 10))) failed("the terminal lens did not open on the phone");
      await palette("lens:chat");
      await sleep(300);
      check(await tailWordShown(wordOne), `after the terminal lens and back the ending «${wordOne}» left the screen`);
      // one press: the menu is led by the place's full words and the checked row shows the first tab's name whole
      await tap(".agent-picker");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the picker opened no menu on the phone");
      const m1 = await menuProbe();
      check(!!m1 && m1.headingFirst && m1.heading === "app", `the picker's menu starts with ${JSON.stringify(m1?.heading)}, not the place "app"`);
      check(!!m1 && m1.checked.includes(one) && m1.checkedWhole && m1.inside, `the checked row does not show «${one}» whole inside the screen: ${JSON.stringify({ checked: m1?.checked, whole: m1?.checkedWhole, inside: m1?.inside, box: m1?.box })}`);
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu")), 3))) failed("Esc did not close the picker's menu");
      check(await evaluate(`document.activeElement?.classList.contains("agent-picker") === true`), "after Esc the focus is not back on the picker");
      // the keyboard opens the menu and Escape returns the focus
      await evaluate(`document.querySelector(".agent-picker")?.focus()`);
      await activate();
      if (!(await until(() => present(".menu"), 4))) failed("Enter on the picker opened no menu");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu")), 3))) failed("Esc did not close the menu Enter opened");
      check(await evaluate(`document.activeElement?.classList.contains("agent-picker") === true`), "after Esc the focus is not back on the picker");
      // picking the second row moves the ending that differs onto the top line
      await tap(".agent-picker");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the picker opened no menu for the second tab");
      if (!(await pressMenuItem(wordTwo))) throw new Error(`the picker has no row naming «${wordTwo}»`);
      if (!(await until(() => picked(paneA2), 6))) failed("picking the second row did not open its pane");
      if (!(await until(async () => (await shown()) === two, 6))) failed(`the header does not name the second tab whole: ${await shown()}`);
      check(await tailWordShown(wordTwo), `at 320 px the second tab's ending «${wordTwo}» is not on screen`);
      // the rotation keeps the ending on its side and back
      await phoneAt(844, 390);
      await fitCheck(844);
      check(await tailWordShown(wordTwo), `on its side the ending «${wordTwo}» left the screen`);
      await phoneAt(320, 568);
      await fitCheck(320);
      check(await tailWordShown(wordTwo), `after turning back the ending «${wordTwo}» left the screen`);
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 10))) failed("the terminal lens did not open on the second pane");
      await palette("lens:chat");
      await sleep(300);
      check(await tailWordShown(wordTwo), `after the terminal lens and back the ending «${wordTwo}» left the screen`);
      // at 390 px: the second tab's ending, then the first tab again and the second once more
      await phoneAt(390, 844);
      await fitCheck(390);
      check(await tailWordShown(wordTwo), `at 390 px the second tab's ending «${wordTwo}» is not on screen`);
      await tap(".agent-picker");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the picker opened no menu at 390 px");
      if (!(await pressMenuItem(wordOne))) throw new Error(`the picker has no row naming «${wordOne}»`);
      if (!(await until(() => picked(paneA1), 6))) failed("picking the first row at 390 px did not bring its pane back");
      if (!(await until(async () => (await shown()) === one, 6))) failed("the header does not name the first tab whole again");
      check(await tailWordShown(wordOne), `at 390 px the first tab's ending «${wordOne}» is not on screen`);
      await tap(".agent-picker");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the picker opened no menu for the second tab at 390 px");
      if (!(await pressMenuItem(wordTwo))) throw new Error(`the picker has no row naming «${wordTwo}» at 390 px`);
      if (!(await until(() => picked(paneA2), 6))) failed("picking the second row at 390 px did not open its pane");
      check(await tailWordShown(wordTwo), `at 390 px the second tab's ending «${wordTwo}» is not on screen`);
    },
    expect: [".agent-picker .title-agent-tail"],
    close: async () => {
      dressTwinTabs = false;
      await closeAll();
    },
  });

  // a pane on a remote machine: the machine leads the place line, the agent's name stays whole, and the menu names the
  // whole place — "Pi box › release-notes-and-the-long-road-home" (AC-005)
  await screen("phone-header-remote", {
    open: async () => {
      dressFleet = true;
      await setPref("text.size", "normal");
      for (const w of [320, 390]) {
        await phoneAt(w, w === 320 ? 568 : 844);
        await openApp("machine=e2e-pi&pane=e2e-long-p&lens=chat", () => evaluate(`document.querySelector(".agent-picker .title-machine")?.textContent === "Pi box ›" && !!document.querySelector(".topbar .usage-pill")`));
        await fitCheck(w);
        await rowsOk(`at ${w} px on the Pi`);
        const p = await headerProbe();
        check(p.machine?.text === "Pi box ›" && p.machine.whole && p.machine.inside && !!p.name.box && p.name.box.width >= 2 * p.name.em - 0.5, `at ${w} px the remote picker's place does not start with "Pi box ›" over the project's name: ${JSON.stringify({ machine: p.machine, name: p.name })}`);
        check(p.agent.text === "Claude Code" && headerWordsWhole(p), `at ${w} px "Claude Code" is not whole on the remote pane: ${JSON.stringify({ agent: p.agent, head: p.head, tail: p.tail })}`);
        check(p.placeUnder && p.linesInPicker, `at ${w} px the remote place is not the second line`);
        if (w === 320) {
          await tap(".agent-picker");
          if (!(await until(() => present(".menu"), 4))) throw new Error("the remote picker opened no menu");
          const m = await menuProbe();
          check(m?.heading === "Pi box › release-notes-and-the-long-road-home", `the remote menu is led by ${JSON.stringify(m?.heading)}, not the machine and the project's full name`);
          await key("Escape", "Escape");
          await until(async () => !(await present(".menu")), 3);
        }
      }
    },
    expect: [".agent-picker .picker-place .title-machine"],
    close: async () => {
      dressFleet = false;
      await closeAll();
    },
  });

  // the screen shared: no name the person gave, their folder or its path reaches the picker, its attributes or its
  // menu; the place reads as a neutral name, the chip stands on the first row, and the page holds at 320 and 390 px
  // (AC-006)
  await screen("phone-header-sharing", {
    open: async () => {
      dressTwinTabs = true;
      await setPref("text.size", "normal");
      await setPref("sharing", { on: true, all: true, folders: [], machines: [] });
      const [one, two] = TWIN_TABS[pass.lang];
      const hidden = [one, two, "app", appDir];
      const holds = (text) => hidden.some((h) => text.includes(h));
      for (const w of [320, 390]) {
        await phoneAt(w, w === 320 ? 568 : 844);
        await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`, () => present(".topbar .sharing-chip"));
        await fitCheck(w);
        await rowsOk(`at ${w} px with the screen shared`);
        const at = await evaluate(`(() => {
          const picker = document.querySelector(".topbar .agent-picker");
          if (!picker) return null;
          const chip = document.querySelector(".topbar .sharing-chip");
          const pr = picker.getBoundingClientRect(), cr = chip ? chip.getBoundingClientRect() : null;
          const labels = [picker.textContent, ...[...picker.querySelectorAll("*")].flatMap((e) => ["aria-label", "title"].map((a) => e.getAttribute(a) ?? ""))];
          const place = picker.querySelector(".picker-place")?.textContent ?? "";
          return { labels, place, sameLine: !!cr && Math.abs((cr.top + cr.bottom) / 2 - (pr.top + pr.bottom) / 2) <= 8 };
        })()`);
        check(!!at, `at ${w} px with the screen shared the header draws no picker`);
        for (const text of at?.labels ?? []) check(!holds(text), `at ${w} px with the screen shared the picker says a hidden name: ${JSON.stringify(text)}`);
        check((at?.place ?? "").length > 0 && !holds(at.place), `at ${w} px with the screen shared the place does not read as a neutral name: ${JSON.stringify(at?.place)}`);
        check(at?.sameLine === true, `at ${w} px with the screen shared the chip is not on the first row`);
        await tap(".agent-picker");
        if (!(await until(() => present(".menu"), 4))) throw new Error(`the shared picker opened no menu at ${w} px`);
        const menu = await menuProbe();
        check(!!menu && !holds(menu.heading), `the shared menu's heading names a hidden place: ${JSON.stringify(menu?.heading)}`);
        for (const row of menu?.rows ?? []) check(!holds(row), `the shared menu shows a hidden name: ${JSON.stringify(row)}`);
        await key("Escape", "Escape");
        await until(async () => !(await present(".menu")), 3);
      }
    },
    expect: [".agent-picker", ".sharing-chip"],
    close: async () => {
      dressTwinTabs = false;
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      await closeAll();
    },
  });

  // a shell pane: no pill, its own words on the top line, the place under them, and the vacant lens switch keeps the
  // second row where the agent pane's was (AC-009)
  await screen("phone-header-shell", {
    open: async () => {
      await setPref("text.size", "normal");
      await phoneAt(320, 568);
      await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal`, () => present(".topbar .usage-pill"));
      const agent = await headerProbe();
      const shellWord = pass.lang === "ru" ? "терминал" : "terminal";
      await openApp(`machine=local&pane=${encodeURIComponent(paneN)}&lens=terminal`, () => evaluate(`document.querySelector(".topbar .agent-picker .title-agent")?.textContent === ${JSON.stringify(shellWord)}`));
      const shell = await headerProbe();
      check((await count(".topbar .usage-pill")) === 0, "a shell pane draws a usage pill");
      check(shell.agent.text === shellWord, `a shell's picker reads ${JSON.stringify(shell.agent.text)}, not ${JSON.stringify(shellWord)}`);
      check(shell.placeUnder && shell.linesInPicker, "a shell's picker shows no place line under its words");
      check(Math.abs(shell.box.top - agent.box.top) <= 0.5 && Math.abs(shell.box.height - agent.box.height) <= 0.5, `the shell's picker (${shell.box.top}/${shell.box.height}) is not where the agent pane's was (${agent.box.top}/${agent.box.height})`);
      check((await count(".topbar .lens-switch.is-vacant")) === 1, "a shell keeps no vacant lens switch");
      await fitCheck(320);
    },
    expect: [".agent-picker"],
    close: async () => {},
  });

  // 0 %, 62 %, 100 % and an unknown context, with and without the plan marker: the pill reads its per cent sign, and the
  // pill and every lens button stay exactly where they were while the marker comes and goes (AC-007)
  await screen("phone-header-usage", {
    open: async () => {
      await setPref("text.size", "normal");
      const states = [
        { name: "62", usage: baseUsage, pct: "62%" },
        { name: "0", usage: baseUsage ? { ...baseUsage, context: 0 } : undefined, pct: "0%" },
        { name: "100", usage: baseUsage ? { ...baseUsage, context: baseUsage.window } : undefined, pct: "100%" },
        { name: "unknown", usage: undefined, pct: "—" },
      ];
      for (const w of [320, 390]) {
        await phoneAt(w, w === 320 ? 568 : 844);
        let first = null;
        for (const calm of [false, true]) {
          calmLimits = calm;
          for (const state of states) {
            if (state.usage === undefined) delete DRESS[paneA1].usage;
            else DRESS[paneA1].usage = state.usage;
            await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`, () => present(".topbar .usage-pill"));
            const p = await headerProbe();
            check(!!p.pill && p.pill.ctx === state.pct, `at ${w} px, ${calm ? "with calm limits" : "with a plan warning"}, the pill reads ${JSON.stringify(p.pill?.ctx)}, not ${JSON.stringify(state.pct)}`);
            check(!!p.pill && (state.pct === "—" ? p.pill.pct === null : !!p.pill.pct && p.pill.pct.display !== "none" && p.pill.pct.box.width > 0), `at ${w} px the pill's per cent sign is ${state.pct === "—" ? "drawn beside an unknown context" : "hidden or empty"} for ${state.pct}`);
            check(!!p.pill?.mark && (calm ? !p.pill.mark.shown : p.pill.mark.shown && /is-amber|is-red/.test(p.pill.mark.className)), `at ${w} px for ${state.pct} the plan marker is ${JSON.stringify(p.pill?.mark)}, not ${calm ? "hidden" : "shown amber"}`);
            const seen = { pill: p.pill.box, lens: p.lens.map((l) => ({ lens: l.lens, box: l.btn })) };
            if (!first) first = seen;
            else {
              const near = (a, b) => Math.abs(a - b) <= 0.5;
              check(near(seen.pill.left, first.pill.left) && near(seen.pill.width, first.pill.width) && near(seen.pill.height, first.pill.height), `at ${w} px the pill moved for ${state.pct} with ${calm ? "no" : "a"} plan warning: ${JSON.stringify({ now: seen.pill, first: first.pill })}`);
              seen.lens.forEach((l, i) => {
                const was = first.lens[i].box;
                check(near(l.box.left, was.left) && near(l.box.width, was.width), `at ${w} px lens ${l.lens} moved for ${state.pct} with ${calm ? "no" : "a"} plan warning: ${JSON.stringify({ now: l.box, first: was })}`);
              });
            }
          }
        }
      }
      calmLimits = false;
      if (baseUsage === undefined) delete DRESS[paneA1].usage;
      else DRESS[paneA1].usage = baseUsage;
    },
    expect: [".topbar .usage-pill"],
    close: async () => {
      calmLimits = false;
      if (baseUsage === undefined) delete DRESS[paneA1].usage;
      else DRESS[paneA1].usage = baseUsage;
      await closeAll();
    },
  });

  // back to the phone pass's own look and viewport on the app's first pane, as the desk screens that follow expect
  await setPref("text.size", savedText);
  await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
  await openApp(`machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal`, () => present(".pane-area .pane-body"));
}

// ---- REM-68 (QC-04): the phone chat's own states in isolation — the denied count one line and its details across the
// notice's width, the permission mode sharing the tools row when its reserved room fits, the ⋯ menu's rows and focus
// return, the newest turn kept in the log while the details open or the composer grows, the dismissed notice, the
// idle composer keeping Stop's room, and the keyboard's and landscape's short heights ----

// CHAT_LAYOUT is the phone chat's layout probe over the shown lens: no word of two or more letters or digits split
// across lines in the denied notice's count, the progress line and the composer (outside the call list and the field);
// the call list never running sideways; no two visible controls of the notice and composer overlapping, nor the log,
// notice, progress, composer box and rail lying over one another; the field, Send and the shown Stop inside the screen
// and hit at their centres (an idle phone keeps Stop's room unseen); and while `follow`, the newest turn's bottom in
// the log
const CHAT_LAYOUT = (follow, working) => `(() => {
  const problems = [];
  const pane = document.querySelector(".lens-pane:not([hidden])");
  if (!pane) return ["the chat lens is not shown"];
  const shown = (el) => {
    if (!el || !el.isConnected) return false;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    if (el.closest("[hidden], [inert]")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.1 && r.height > 0.1;
  };
  const name = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
    const label = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 30);
    return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (label ? " «" + label + "»" : "");
  };
  const over = (a, b) => [Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)];
  for (const host of [pane.querySelector(".chat-denied"), pane.querySelector(".chat-progress"), pane.querySelector(".composer")]) {
    if (!host || !shown(host)) continue;
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest(".chat-denied-list, textarea, [aria-hidden='true'], svg")) continue;
      if (!shown(parent)) continue;
      for (const m of node.textContent.matchAll(/[\\p{L}\\p{N}]{2,}/gu)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const tops = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).map((r) => r.top);
        if (tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 2) problems.push(name(parent) + " splits «" + m[0] + "» across " + new Set(tops.map((t) => Math.round(t))).size + " lines");
      }
    }
  }
  for (const list of pane.querySelectorAll(".chat-denied-list")) if (shown(list) && list.scrollWidth > list.clientWidth + 1) problems.push("the denied calls run sideways: " + list.scrollWidth + " px in " + list.clientWidth);
  // only the part of a box its own scrollers and the pane leave showing counts: content scrolled out of its box
  // lies over nothing, and is reached by scrolling that box (REM-76)
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    let left = r.left, top = r.top, right = r.right, bottom = r.bottom;
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.overflowX !== "visible" || s.overflowY !== "visible") {
        const q = a.getBoundingClientRect();
        left = Math.max(left, q.left + a.clientLeft);
        top = Math.max(top, q.top + a.clientTop);
        right = Math.min(right, q.left + a.clientLeft + a.clientWidth);
        bottom = Math.min(bottom, q.top + a.clientTop + a.clientHeight);
      }
      if (a === pane) break;
    }
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };
  const boxes = [...pane.querySelectorAll(".chat-denied button, .composer button, .composer textarea, .composer [role=button]")].filter((el) => shown(el) && el.getAttribute("aria-hidden") !== "true").map((el) => [el, visible(el)]).filter(([, box]) => box);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [w, h] = over(boxes[i][1], boxes[j][1]);
      if (w > 1 && h > 1) problems.push(name(boxes[i][0]) + " overlaps " + name(boxes[j][0]) + " by " + Math.round(w) + "×" + Math.round(h));
    }
  const blocks = [[".chat-log", pane.querySelector(".chat-log")], [".chat-denied", pane.querySelector(".chat-denied")], [".chat-progress", pane.querySelector(".chat-progress")], [".composer-box", pane.querySelector(".composer-box")], [".rail", document.querySelector(".rail")]].filter(([, el]) => shown(el)).map(([sel, el]) => [sel, el.getBoundingClientRect()]);
  for (let i = 0; i < blocks.length; i++)
    for (let j = i + 1; j < blocks.length; j++) {
      const [w, h] = over(blocks[i][1], blocks[j][1]);
      if (w > 1 && h > 1) problems.push(blocks[i][0] + " lies over " + blocks[j][0] + " by " + Math.round(w) + "×" + Math.round(h));
    }
  const inside = (el, what) => {
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) problems.push(what + " is outside the screen: " + [r.left, r.top, r.right, r.bottom].map(Math.round).join(",") + " in " + innerWidth + "×" + innerHeight);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(hit === el || el.contains(hit))) problems.push(what + " is covered at its centre");
  };
  const field = pane.querySelector(".composer textarea");
  if (!field) problems.push("the composer has no field");
  else inside(field, "the composer field");
  const send = pane.querySelector(".composer-send");
  if (!send) problems.push("the composer has no Send");
  else inside(send, "Send");
  const stop = pane.querySelector(".composer-stop:not(.is-vacant)");
  const vacant = pane.querySelector(".composer-stop.is-vacant");
  if (${working}) {
    if (!stop || !shown(stop)) problems.push("the composer shows no Stop while the agent works");
    else inside(stop, "Stop");
    if (vacant) problems.push("a working composer keeps the vacant Stop");
  } else {
    if (stop && shown(stop)) problems.push("Stop is shown while the agent does not work");
    if (!vacant || shown(vacant)) problems.push("the idle composer does not keep Stop's room unseen");
  }
  if (${follow}) {
    const log = pane.querySelector(".chat-log");
    const turns = log ? [...log.querySelectorAll(":scope > .turn")] : [];
    const last = turns[turns.length - 1];
    if (!log || !last) problems.push("the chat log shows no turn");
    else {
      const l = log.getBoundingClientRect(), t = last.getBoundingClientRect();
      if (t.bottom > l.bottom + 1 || t.bottom < l.top) problems.push("the newest turn is not inside the log: bottom " + Math.round(t.bottom) + " against " + Math.round(l.top) + ".." + Math.round(l.bottom));
    }
  }
  return problems;
})()`;

// ROW_RULE is the phone composer's row decision: the mode chip shares the tools row exactly when its reserved room
// (the longest mode's words) plus the actions' own width fits the row, else it stands above them; its words are never
// cut and stay on one line while it shares the row (REM-68)
const ROW_RULE = `(() => {
  const problems = [];
  const pane = document.querySelector(".lens-pane:not([hidden])");
  const tools = pane?.querySelector(".composer-tools");
  const mode = tools?.querySelector(".composer-mode");
  if (!tools || !mode) return problems;
  const s = getComputedStyle(tools), m = getComputedStyle(mode);
  if (m.display === "contents") return problems;
  const row = tools.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
  const gap = parseFloat(s.columnGap || "0") || 0;
  const mr = mode.getBoundingClientRect();
  const modeW = mr.width + (parseFloat(m.marginLeft) || 0) + (parseFloat(m.marginRight) || 0);
  const actions = tools.querySelector(".composer-actions");
  if (!actions) return ["the composer has no actions block"];
  const a = getComputedStyle(actions);
  const kids = [...actions.children].filter((c) => getComputedStyle(c).display !== "none");
  let actionsW = (parseFloat(a.columnGap || "0") || 0) * Math.max(0, kids.length - 1);
  for (const c of kids) {
    const cs = getComputedStyle(c);
    if (c.classList.contains("composer-gap")) actionsW += parseFloat(cs.minWidth || "0") || 0;
    else actionsW += c.getBoundingClientRect().width + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
  }
  const fits = modeW + gap + actionsW <= row;
  const chip = mode.querySelector(".mode-chip:not(.composer-mode-sizer)");
  const send = pane.querySelector(".composer-send");
  if (!chip || !send) return problems;
  const cr = chip.getBoundingClientRect(), sr = send.getBoundingClientRect();
  const shares = Math.abs(cr.top + cr.height / 2 - (sr.top + sr.height / 2)) <= 1 && cr.right <= actions.getBoundingClientRect().left + 1;
  // within 2 px the row is too close to call across fonts and platforms; beyond it the drawn row must agree with the sum
  if (Math.abs(modeW + gap + actionsW - row) > 2 && shares !== fits)
    problems.push("the mode chip " + (shares ? "shares" : "does not share") + " the tools row, while " + Math.round(modeW) + " + " + Math.round(actionsW) + " px " + (fits ? "fits" : "does not fit") + " the " + Math.round(row) + " px row at " + innerWidth + " px");
  const words = chip.querySelector(".mode-chip-words");
  if (words) {
    const rects = [];
    const range = document.createRange();
    range.selectNodeContents(words);
    for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push(r);
    if (!rects.length) problems.push("the mode chip shows no words");
    if (rects.some((r) => r.left < cr.left - 1 || r.right > cr.right + 1 || r.top < cr.top - 1 || r.bottom > cr.bottom + 1)) problems.push("the mode chip cuts its words at " + innerWidth + " px");
    const tops = rects.map((r) => r.top);
    if (shares && tops.length > 1 && Math.max(...tops) - Math.min(...tops) > 2) problems.push("the mode chip wraps its words while sharing the tools row at " + innerWidth + " px");
  }
  return problems;
})()`;

// phoneChatScreens is REM-68's isolated display case: it normalises its own state (details collapsed, no dismissal, an
// empty draft) instead of trusting the screens before it
async function phoneChatScreens() {
  promptsChat = true;
  dressDenied = true;
  fakeMode = pass.lang === "ru" ? "acceptEdits" : "bypass";
  const workingPane = DRESS[paneA1];
  const wantWords = pass.lang === "ru" ? "принимать правки" : "bypass permissions";
  const quietWords = pass.lang === "ru" ? "ручной режим" : "manual mode";
  const words =
    pass.lang === "ru"
      ? { queue: "В очередь", prompts: "Быстрые промпты", manage: "Настроить быстрые промпты…" }
      : { queue: "Add to the queue", prompts: "Quick prompts", manage: "Manage quick prompts…" };
  const pane = ".lens-pane:not([hidden])";
  const chatUrl = `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat`;
  const expanded = () => evaluate(`document.querySelector(${JSON.stringify(pane + " .chat-denied .chat-denied-toggle")})?.getAttribute("aria-expanded") === "true"`);
  const setDraft = (text) =>
    evaluate(`(() => { const field = document.querySelector(${JSON.stringify(pane + " .composer textarea")}); if (!field) return false; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ${JSON.stringify(text)}); field.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  const draftText = () => evaluate(`document.querySelector(${JSON.stringify(pane + " .composer textarea")})?.value ?? null`);
  const toEnd = () => evaluate(`(() => { const log = document.querySelector(${JSON.stringify(pane + " .chat-log")}); if (log) log.scrollTop = log.scrollHeight; })()`);
  const toggleDenied = async (want) => {
    await tap(`${pane} .chat-denied .chat-denied-toggle`);
    if (!(await until(async () => (await expanded()) === want, 4))) throw new Error(`the denied notice did not ${want ? "open" : "close"}`);
  };
  const problemsOf = async (probe) => (await until(async () => { const p = await evaluate(probe); return p.length ? null : p; }, 2)) ?? (await evaluate(probe));
  const chatLayout = async (follow, working) => {
    for (const p of await problemsOf(CHAT_LAYOUT(follow, working))) failed(p);
  };
  const rowRule = async () => {
    for (const p of await problemsOf(ROW_RULE)) failed(p);
  };
  const restoreDenied = () => evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("remuda.denied.seen:")) { localStorage.removeItem(k); dispatchEvent(new StorageEvent("storage", { key: k })); } })()`);
  // stateOf reads the composer's tool rows, the Send box and the mode's words as they stand
  const stateOf = () =>
    evaluate(`(() => {
      const pane = document.querySelector(${JSON.stringify(pane)});
      const send = pane?.querySelector(".composer-send")?.getBoundingClientRect();
      if (!send) return null;
      const tops = [...pane.querySelectorAll(".composer-tools button, .composer-tools .mode-chip:not(.composer-mode-sizer)")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; }).map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }).sort((a, b) => a - b);
      let rows = 0, last = -Infinity;
      for (const t of tops) if (t - last > 8) { rows++; last = t; }
      return { send: [send.left, send.top, send.width, send.height], rows, words: pane.querySelector(".composer-mode .mode-chip:not(.composer-mode-sizer) .mode-chip-words")?.textContent ?? "" };
    })()`);
  const moved = (a, b) => !a || !b || a.rows !== b.rows || a.send.some((v, i) => Math.abs(v - b.send[i]) > 1);

  await closeAll();
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await restoreDenied();
  await palette("lens:chat");
  const ready = await until(
    () =>
      evaluate(`(() => {
        const pane = document.querySelector(${JSON.stringify(pane)});
        return !!pane?.querySelector(".chat-denied .chat-denied-toggle .chat-denied-head")
          && !!pane.querySelector(".chat-progress")?.textContent.includes("Refactoring")
          && pane.querySelector(".composer-mode .mode-chip:not(.composer-mode-sizer) .mode-chip-words")?.textContent === ${JSON.stringify(wantWords)};
      })()`),
    30,
  );
  if (!ready) {
    failed("the denied notice, the progress line or the permission mode never came up for the phone chat");
    return;
  }
  if (await expanded()) await toggleDenied(false);
  await setDraft("");
  await sleep(250);

  // 1. working, collapsed: one-line count, 44 px controls, Stop and Send apart on one row, the row's own layout rule
  for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932]]) {
    await screen(`phone-chat-${w}`, {
      open: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await sleep(400);
        await fitCheck(w);
        await toEnd();
        await sleep(300);
        await chatLayout(true, true);
        await rowRule();
        for (const p of await probeTargets(".composer-send, .composer-stop, .composer-tools .composer-attach, .composer-tools .mode-chip", 44, 44)) failed(p);
        const geo = await evaluate(`(() => {
          const pane = document.querySelector(${JSON.stringify(pane)});
          const box = (s) => pane?.querySelector(s)?.getBoundingClientRect();
          const send = box(".composer-send"), stop = box(".composer-stop");
          if (!send || !stop) return null;
          return { gap: send.left - stop.right, send: send.top + send.height / 2, stop: stop.top + stop.height / 2 };
        })()`);
        check(!!geo, "Stop and Send are not both in the composer");
        check(!!geo && geo.gap >= 8, `Stop and Send are ${geo ? Math.round(geo.gap * 10) / 10 : "?"} px apart, not 8`);
        check(!!geo && Math.abs(geo.stop - geo.send) <= 1, "Stop and Send are not on one line");
        const head = await evaluate(`(() => {
          const toggle = document.querySelector(${JSON.stringify(pane + " .chat-denied .chat-denied-toggle")});
          const head = toggle?.querySelector(".chat-denied-head");
          if (!toggle || !head) return null;
          const range = document.createRange();
          range.selectNodeContents(head);
          const tops = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).map((r) => r.top);
          return { text: head.textContent, lines: new Set(tops.map((t) => Math.round(t))).size, spread: tops.length ? Math.max(...tops) - Math.min(...tops) : 0 };
        })()`);
        check(!!head && /\b2\b/.test(head.text), `the denied count reads ${JSON.stringify(head?.text)}`);
        check(!!head && head.lines === 1 && head.spread <= 2, `the collapsed denied count takes ${head?.lines} lines at ${w} px`);
        if (w === 390 && h === 844) {
          const m = await evaluate(`(() => {
            const pane = document.querySelector(${JSON.stringify(pane)});
            const h = (s) => Math.round(pane.querySelector(s)?.getBoundingClientRect().height ?? 0);
            return { log: h(".chat-log"), composer: h(".composer"), denied: h(".chat-denied") };
          })()`);
          const s = await stateOf();
          say(`${pass.name} 390×844 working: log ${m.log} px, composer ${m.composer} px, denied ${m.denied} px, tool rows ${s?.rows}`);
        }
      },
      expect: [`${pane} .chat-denied .chat-denied-toggle`, `${pane} .composer-more`, `${pane} .composer-send`],
      close: async () => {},
    });
  }

  // 2. opened from the end: the details lie across the notice's inner width, capped at 30 % of the height, and the log
  //    keeps following so the newest turn stays inside it
  for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932]]) {
    await screen(`phone-chat-${w}-open`, {
      open: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await sleep(300);
        await fitCheck(w);
        await toEnd();
        await sleep(300);
        await toggleDenied(true);
        await chatLayout(true, true);
        const details = await evaluate(`(() => {
          const pane = document.querySelector(${JSON.stringify(pane)});
          const more = pane.querySelector(".chat-denied-more");
          const notice = pane.querySelector(".chat-denied");
          const icon = notice?.querySelector(".notice-icon")?.getBoundingClientRect();
          const dismiss = notice?.querySelector(".icon-btn")?.getBoundingClientRect();
          if (!more || !notice || !icon || !dismiss) return null;
          const r = more.getBoundingClientRect();
          return {
            left: r.left, right: r.right, iconLeft: icon.left, dismissRight: dismiss.right, height: r.height, cap: 0.3 * innerHeight + 1,
            overflowY: getComputedStyle(more).overflowY,
            calls: more.querySelectorAll(".chat-denied-call").length, reason: more.querySelector(".chat-denied-reason")?.textContent ?? "", terminal: more.querySelector(".linkish")?.textContent ?? "",
          };
        })()`);
        check(!!details, "the denied details are not shown when opened");
        check(!!details && details.left <= details.iconLeft + 1 && details.right >= details.dismissRight - 1, `the denied details span ${details ? Math.round(details.left) + ".." + Math.round(details.right) : "?"}, not ${details ? Math.round(details.iconLeft) + ".." + Math.round(details.dismissRight) : "?"}`);
        check(!!details && details.height <= details.cap, `the denied details are ${Math.round(details?.height ?? 0)} px tall, above 30 % of ${h}`);
        check(!!details && details.overflowY === "auto", "the denied details do not scroll inside themselves");
        check(!!details && details.calls === 2 && details.reason !== "" && details.terminal !== "", "the denied details lack the reason, the two calls or the terminal link");
        // REM-76: the terminal link reaches the screen by scrolling the details: its box inside their visible part,
        // on the screen, and the point at its centre hits the link; the details are put back at their start
        const reach = await evaluate(`(() => {
          const more = document.querySelector(${JSON.stringify(`${pane} .chat-denied-more`)});
          const link = more?.querySelector(".linkish");
          if (!more || !link) return { ok: false, why: "the details or their terminal link are gone" };
          const start = more.scrollTop;
          more.scrollTop = more.scrollHeight;
          const r = link.getBoundingClientRect();
          const q = more.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const read = {
            inDetails: r.top >= q.top - 1 && r.bottom <= q.top + more.clientHeight + 1 && r.left >= q.left - 1 && r.right <= q.left + more.clientWidth + 1,
            inScreen: r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1,
            hit: !!hit && (hit === link || link.contains(hit)),
            moved: more.scrollHeight <= more.clientHeight || more.scrollTop > start,
            rect: [r.left, r.top, r.right, r.bottom].map(Math.round),
            details: [q.left, q.top, Math.round(more.scrollTop), more.clientHeight],
          };
          more.scrollTop = start;
          return { ok: read.inDetails && read.inScreen && read.hit && read.moved, ...read };
        })()`);
        check(reach.ok, `the details' terminal link is not reachable by scrolling them: ${JSON.stringify(reach)}`);
      },
      expect: [`${pane} .chat-denied-reason`, `${pane} .chat-denied .chat-denied-call`, `${pane} .chat-denied-more .linkish`],
      close: async () => {
        if (await expanded()) await toggleDenied(false);
      },
    });
  }

  // 3. a reader who scrolled away keeps their place when the details open; one at the end keeps the newest turn in view
  await screen("phone-chat-follow", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      const top = () => evaluate(`document.querySelector(${JSON.stringify(pane + " .chat-log")})?.scrollTop ?? -1`);
      // the log pins its end for a few frames after a resize: scroll it away until the top holds, so the reader's
      // own place is what the follow sees (a pin still running would carry it back to the end)
      let was = -1;
      for (let i = 0; i < 12 && was !== 0; i++) {
        await evaluate(`(() => { const log = document.querySelector(${JSON.stringify(pane + " .chat-log")}); if (log) log.scrollTop = 0; })()`);
        await sleep(300);
        was = await top();
      }
      check(was === 0, `the log did not scroll to its top: ${was}`);
      await toggleDenied(true);
      await sleep(400);
      check((await top()) === was, `opening the details moved a reader away from the top: ${was} → ${await top()}`);
      await toggleDenied(false);
      await toEnd();
      await sleep(300);
      await toggleDenied(true);
      await chatLayout(true, true);
    },
    expect: [`${pane} .chat-denied-more`, `${pane} .chat-progress`],
    close: async () => {
      if (await expanded()) await toggleDenied(false);
      await toEnd();
      await sleep(200);
    },
  });

  // 4. a typed three-line draft survives the details, the ⋯ menu and resizes; the menu's rows and focus return; nothing
  //    is sent or written to the server by any of it
  await screen("phone-chat-draft", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await fitCheck(390);
      await evaluate(`document.querySelector(${JSON.stringify(pane + " .composer textarea")})?.focus()`);
      await sleep(150);
      for (const [i, line] of ["draft-68 one", "two", "three"].entries()) {
        if (i > 0) await activate(); // Enter with its carriage return: a phone's keyboard breaks the line, it sends nothing
        await send("Input.insertText", { text: line });
      }
      if (!(await until(async () => (await draftText()) === "draft-68 one\ntwo\nthree", 3))) throw new Error(`typing the three-line draft produced ${JSON.stringify(await draftText())}`);
      writeWatch.armed = true;
      writeWatch.count = 0;
      await toggleDenied(true);
      await toggleDenied(false);
      await tap(`${pane} .composer-more`);
      if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the composer's ⋯ opened no menu");
      const menu = await evaluate(`(() => ({
        items: [...document.querySelectorAll(".menu .menu-item")].map((e) => ({ text: e.textContent, disabled: e.hasAttribute("data-disabled") || e.getAttribute("aria-disabled") === "true" })),
        headings: [...document.querySelectorAll(".menu .menu-heading")].map((e) => e.textContent),
      }))()`);
      const queueRow = menu.items.find((i) => i.text.includes(words.queue));
      check(!!queueRow && !queueRow.disabled, `the ⋯ menu has no enabled «${words.queue}» row: ${JSON.stringify(menu.items)}`);
      check(menu.headings.includes(words.prompts), `the ⋯ menu lacks the «${words.prompts}» heading: ${JSON.stringify(menu.headings)}`);
      check(menu.items.some((i) => i.text.includes(words.manage)), `the ⋯ menu lacks «${words.manage}»`);
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu")), 4))) throw new Error("Escape did not close the ⋯ menu");
      if (!(await until(() => evaluate(`document.activeElement?.classList.contains("composer-more") === true`), 3))) failed("closing the ⋯ menu did not return the focus to its button");
      await send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await fitCheck(844);
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await fitCheck(390);
      await evaluate(`document.querySelector(${JSON.stringify(pane + " .composer textarea")})?.focus()`);
      await sleep(100);
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 508, deviceScaleFactor: 1, mobile: true });
      await sleep(400);
      await fitCheck(390);
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await evaluate(`document.activeElement?.blur()`);
      await sleep(200);
      writeWatch.armed = false;
      check(writeWatch.count === 0, `opening the details and the menu, rotating and resizing the phone sent ${writeWatch.count} write(s) to the server`);
      check((await draftText()) === "draft-68 one\ntwo\nthree", `the draft came out of the toggle, the menu and the resizes as ${JSON.stringify(await draftText())}`);
      await toEnd();
      await sleep(250);
      await chatLayout(true, true);
      await rowRule();
    },
    expect: [`${pane} .composer-more`],
    close: async () => {},
  });

  // 5. a long draft stays bounded with its own scroll, and an empty draft disables "Add to the queue" in the menu
  const twelve = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
  await screen("phone-chat-long-draft", {
    open: async () => {
      await setDraft(twelve);
      await sleep(400);
      const box = await evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(pane + " .composer textarea")});
        if (!field) return null;
        const r = field.getBoundingClientRect();
        return { height: r.height, client: field.clientHeight, scroll: field.scrollHeight, cap: 0.4 * innerHeight + 1, lines: field.value.split("\\n").length };
      })()`);
      check(!!box && box.lines === 12, "the long draft did not reach the field");
      check(!!box && box.height <= box.cap, `the composer field grew to ${Math.round(box?.height ?? 0)} px, past 40 % of the height`);
      check(!!box && box.scroll > box.client, `the long draft does not scroll inside the field: ${box?.scroll} px in ${box?.client}`);
      await chatLayout(true, true);
      await rowRule();
      await setDraft("");
      await sleep(250);
      await tap(`${pane} .composer-more`);
      if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the ⋯ menu did not open with an empty draft");
      const idleRow = await evaluate(`(() => { const row = [...document.querySelectorAll(".menu .menu-item")].find((e) => e.textContent.includes(${JSON.stringify(words.queue)})); return row ? { disabled: row.hasAttribute("data-disabled") || row.getAttribute("aria-disabled") === "true" } : null; })()`);
      check(!!idleRow && idleRow.disabled, "«Add to the queue» is not disabled with an empty draft");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu")), 4))) throw new Error("Escape did not close the ⋯ menu");
    },
    expect: [`${pane} .composer textarea`],
    close: async () => {
      await setDraft("");
      await sleep(150);
      await toEnd();
    },
  });

  // 6. an uploaded attachment chip grows the composer above the box; the log keeps the newest turn and the controls stay
  //    apart; removing the chip strips its mention
  await screen("phone-chat-attachment", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await toEnd();
      await sleep(250);
      const note = `${tmp}/display/rem68-note.txt`;
      writeFileSync(note, "REM-68 attachment\n");
      const picker = await send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(pane + " .composer input[type=file]")})` });
      if (!picker.result?.result?.objectId) throw new Error("the composer has no file input");
      await send("DOM.setFileInputFiles", { files: [note], objectId: picker.result.result.objectId });
      if (!(await until(() => evaluate(`(() => { const a = document.querySelector(${JSON.stringify(pane + " .attachment")}); return !!a && !a.classList.contains("pending") && !a.classList.contains("failed"); })()`), 10))) throw new Error("the attachment did not finish uploading");
      await sleep(400);
      await chatLayout(true, true);
      await rowRule();
      await tap(`${pane} .attachment-x`);
      if (!(await until(async () => !(await present(`${pane} .attachment`)), 5))) throw new Error("the attachment chip did not go away");
      await setDraft("");
      await sleep(250);
      await chatLayout(true, true);
    },
    expect: [`${pane} .composer-more`],
    close: async () => {},
  });

  // 7. the idle agent's composer keeps Stop's room unseen, so Send and the rows stay where they were through working →
  //    done and through a shorter permission mode's words; the original state comes back for the screens after
  await screen("phone-chat-idle", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await toEnd();
      await sleep(300);
      const before = await stateOf();
      check(!!before, "the working composer was not found");
      DRESS[paneA1] = { ...workingPane, status: "done", radar: { state: "done", last_active: Date.now() } };
      await send("Page.navigate", { url: chatUrl });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the chat did not come back after the working agent finished");
      if (!(await until(() => evaluate(`!!document.querySelector(${JSON.stringify(pane + " .composer-stop.is-vacant")}) && !document.querySelector(${JSON.stringify(pane + " .chat-progress")})`), 20))) throw new Error("the idle composer did not drop the progress line and keep Stop's room");
      await sleep(300);
      await toEnd();
      await sleep(200);
      const idle = await stateOf();
      check(!moved(before, idle), `finishing the turn moved the composer: ${JSON.stringify(before)} → ${JSON.stringify(idle)}`);
      await chatLayout(true, false);
      await rowRule();
      fakeMode = "default";
      await send("Page.navigate", { url: chatUrl });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the chat did not come back after the mode changed");
      if (!(await until(() => evaluate(`document.querySelector(${JSON.stringify(pane + " .composer-mode .mode-chip:not(.composer-mode-sizer) .mode-chip-words")})?.textContent === ${JSON.stringify(quietWords)}`), 20))) throw new Error(`the mode chip never read «${quietWords}»`);
      await sleep(300);
      await toEnd();
      await sleep(200);
      const quiet = await stateOf();
      check(!moved(idle, quiet), `changing the permission mode moved the composer: ${JSON.stringify(idle)} → ${JSON.stringify(quiet)}`);
      await chatLayout(true, false);
      await rowRule();
      fakeMode = pass.lang === "ru" ? "acceptEdits" : "bypass";
      DRESS[paneA1] = workingPane;
      await send("Page.navigate", { url: chatUrl });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the chat did not come back after the idle screen");
      if (!(await until(() => evaluate(`document.querySelector(${JSON.stringify(pane + " .composer-mode .mode-chip:not(.composer-mode-sizer) .mode-chip-words")})?.textContent === ${JSON.stringify(wantWords)} && !!document.querySelector(${JSON.stringify(pane + " .chat-progress")})`), 20))) throw new Error("the working chat with its mode did not come back");
      await sleep(300);
      await toEnd();
    },
    expect: [`${pane} .chat-denied`],
    close: async () => {
      DRESS[paneA1] = workingPane;
      fakeMode = pass.lang === "ru" ? "acceptEdits" : "bypass";
      if (!(await present(`${pane} .chat-progress`))) {
        await send("Page.navigate", { url: chatUrl });
        await until(() => evaluate(`!!document.querySelector(${JSON.stringify(pane + " .chat-progress")})`), 20);
      }
    },
  });

  // 8. dismissing the notice gives the log the room back and the newest turn stays in view; clearing the dismissal
  //    brings it back for the screens after
  await screen("phone-chat-dismissed", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(300);
      await toEnd();
      await sleep(250);
      await tap(`${pane} .chat-denied .icon-btn`);
      if (!(await until(async () => !(await present(`${pane} .chat-denied`)), 4))) throw new Error("the denied notice did not dismiss");
      await sleep(400);
      await chatLayout(true, true);
    },
    expect: [`${pane} .composer-more`],
    close: async () => {
      await restoreDenied();
      if (!(await until(() => present(`${pane} .chat-denied .chat-denied-toggle`), 4))) failed("the denied notice did not come back once the dismissal was cleared");
      await toEnd();
      await sleep(200);
    },
  });

  // 9. the keyboard's height simulated by a short viewport with the field focused: everything reachable, no overlap, no
  //    split word, the log at least 24 px showing the newest turn
  await screen("phone-chat-keyboard", {
    open: async () => {
      for (const [w, h] of [[390, 508], [320, 308]]) {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        await evaluate(`document.querySelector(${JSON.stringify(pane + " .composer textarea")})?.focus()`);
        await sleep(400);
        await fitCheck(w);
        await chatLayout(true, true);
        const log = await evaluate(`document.querySelector(${JSON.stringify(pane + " .chat-log")})?.clientHeight ?? 0`);
        check(log >= 24, `at ${w}×${h} with the field focused the log has ${log} px of room`);
      }
      await evaluate(`document.activeElement?.blur()`);
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(400);
      await fitCheck(390);
      await toEnd();
      await sleep(250);
    },
    expect: [`${pane} .composer-more`],
    close: async () => {},
  });

  // 10. landscape: 844 × 390 reads with the rail and header up; 568 × 320 is the typing state a phone on its side has
  //     room for (the field focused, the short-screen rule yields the lens row and the rail as the keyboard comes up);
  //     568 px is still the phone's composer, 844 px the desk's, and the same reachability, overlap and word rules hold
  await screen("phone-chat-landscape", {
    open: async () => {
      for (const [w, h] of [[844, 390], [568, 320]]) {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
        if (w === 568) await evaluate(`document.querySelector(${JSON.stringify(pane + " .composer textarea")})?.focus()`);
        await sleep(400);
        await fitCheck(w);
        await toEnd();
        await sleep(300);
        await chatLayout(true, true);
        await rowRule();
        check((await evaluate(`!!document.querySelector(${JSON.stringify(pane + " .composer-more")})`)) === (w <= 600), `at ${w}×${h} the composer's ⋯ menu is ${w <= 600 ? "missing" : "drawn at a desk width"}`);
      }
      await evaluate(`document.activeElement?.blur()`);
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await sleep(400);
      await toEnd();
    },
    expect: [`${pane} .chat-denied`],
    close: async () => {},
  });

  promptsChat = false;
  dressDenied = true;
  fakeMode = "acceptEdits";
  DRESS[paneA1] = workingPane;
  await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
  await sleep(400);
  await palette("lens:terminal");
}

// ---- REM-52: terminal readability — keep it at the person's text size on a wide grid, the whole-lines fit, the View rows'
// shared / this-view split and the grouped key bar reaching every key in narrow portrait and landscape

// terminalReading drives one workspace of its own: a desk's viewer sizes its pane's grid and types the mark whose
// line runs past the screen; the phone then reads it in keep mode without resizing the shared pane, steps the text
// size and toggles Fit whole lines, finds the mark, asks for fit (which resizes) and returns to keep (which claims
// nothing, leaving the grid to the desk's next resize), and reaches every key of the key bar at each phone size and
// orientation. The workspace and the prefs it touched are put back afterwards.
async function terminalReading() {
  const gridDir = `${tmp}/display/grid`;
  mkdirSync(gridDir, { recursive: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  const ws = await api("POST", "/api/sessions", { machine: "local", dir: gridDir, name: "grid", agent: "shell" });
  const pane = ws.pane;
  if (!pane) throw new Error(`the grid workspace has no pane: ${JSON.stringify(ws)}`);
  const grid = async () => {
    const session = (await sessions()).find((s) => s.id === ws.id);
    const found = session?.tabs?.flatMap((tab) => tab.panes ?? []).find((p) => p.id === pane);
    return found ? { cols: found.cols, rows: found.rows } : null;
  };
  const sameGrid = (g, cols, rows) => !!g && g.cols === cols && g.rows === rows;
  const waitGrid = (cols, rows) =>
    until(async () => {
      const g = await grid();
      return sameGrid(g, cols, rows);
    }, 10);
  const screenText = async () => (await api("GET", `/api/screen?machine=local&pane=${encodeURIComponent(pane)}`).catch(() => ({ text: "" }))).text ?? "";
  // the desk's own viewer stays attached all the way through: a sizing viewer's resize claims the pane's grid
  // (without one the grid stays where the last claim left it), and the phone's keep mode must never change it.
  // Typing goes through it as a raw body, since api() JSON-encodes a body.
  const opened = await api("POST", `/api/term/open?machine=local&id=${encodeURIComponent(pane)}&cols=200&rows=50`);
  const desk = opened?.sid;
  if (!desk) throw new Error(`a desk viewer did not open on the grid: ${JSON.stringify(opened)}`);
  const closeDesk = () => api("DELETE", `/api/term/close?sid=${encodeURIComponent(desk)}`).catch(() => {});
  const sizeAsDesk = async (cols, rows) => {
    await api("POST", `/api/term/resize?sid=${encodeURIComponent(desk)}&cols=${cols}&rows=${rows}`);
    if (!(await waitGrid(cols, rows))) throw new Error(`the pane's grid did not become ${cols}×${rows}: ${JSON.stringify(await grid())}`);
    await sleep(350);
  };
  // typeMark types a line wider than any phone through the desk's viewer, once the shell has a prompt
  const typeMark = async () => {
    await api("POST", `/api/term/resize?sid=${encodeURIComponent(desk)}&cols=200&rows=50`);
    if (!(await until(async () => (await screenText()).trim() !== "", 10))) throw new Error("the fixture's shell showed no screen");
    await sleep(400);
    const typed = "\x15" + `printf 'READABLE-MARK 漢字 ✍️ %s\\n' "$(printf 'x%.0s' $(seq 1 180))"\r`;
    const answer = await fetch(`${base}/api/term/input?sid=${encodeURIComponent(desk)}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: typed });
    if (!answer.ok) throw new Error(`typing into the fixture failed: ${answer.status} ${(await answer.text()).trim()}`);
    if (!(await until(async () => (await screenText()).includes("READABLE-MARK"), 15))) throw new Error("the fixture's mark never reached its screen");
    if (!(await waitGrid(200, 50))) throw new Error(`the fixture's grid is not 200×50 after typing: ${JSON.stringify(await grid())}`);
  };
  const mountState = () =>
    evaluate(`(() => {
      const mount = document.querySelector(".lens-pane:not([hidden]) .term-mount");
      if (!mount) return null;
      return { keep: mount.classList.contains("keep"), scrollWidth: mount.scrollWidth, clientWidth: mount.clientWidth };
    })()`);
  const rowOf = (id) => `.menu .menu-item[data-item="${id}"]`;
  const tools = async () => {
    if (await present(".menu .menu-item")) return;
    await tap(".tools-btn");
    if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the tools menu did not open");
    await sleep(150);
  };
  const closeMenu = async () => {
    if (!(await present(".menu .menu-item"))) return;
    await key("Escape", "Escape");
    await until(async () => !(await present(".menu .menu-item")), 3);
  };
  const menuState = () =>
    evaluate(`(() => {
      const items = {};
      for (const el of document.querySelectorAll(".menu .menu-item[data-item]")) items[el.dataset.item] = { hint: el.querySelector("small")?.textContent ?? "", checked: el.getAttribute("aria-checked") };
      const order = [...document.querySelectorAll(".menu .menu-heading, .menu .menu-item[data-item]")].map((el) => (el.classList.contains("menu-heading") ? "H:" + el.textContent : "I:" + el.dataset.item));
      return { items, headings: [...document.querySelectorAll(".menu .menu-heading")].map((h) => h.textContent), order };
    })()`);
  const readMenu = async () => {
    await tools();
    const rows = await menuState();
    await closeMenu();
    return rows;
  };
  const choose = async (id) => {
    await tools();
    const item = rowOf(id);
    if (!(await until(() => present(item), 3))) throw new Error(`the tools menu has no ${id}: ${JSON.stringify(await evaluate('[...document.querySelectorAll(".menu .menu-item")].map((i) => i.dataset.item)'))}`);
    await tap(item);
    if (!(await until(async () => !(await present(".menu .menu-item")), 4))) throw new Error(`the ${id} row did not close the menu`);
    await sleep(500);
  };
  // stepText picks a text-size row, which keeps the menu open for the next step; the menu is read in place and closed
  const stepText = async (id) => {
    await tools();
    const item = rowOf(id);
    if (!(await until(() => present(item), 3))) throw new Error(`the tools menu has no ${id}: ${JSON.stringify(await evaluate('[...document.querySelectorAll(".menu .menu-item")].map((i) => i.dataset.item)'))}`);
    await tap(item);
    await sleep(450);
    const rows = await menuState();
    await closeMenu();
    return rows;
  };
  const viewport = async (w, h) => {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
    await sleep(450);
    await fitCheck(w);
  };

  try {
    await typeMark();
    await screen("terminal-keep-readable", {
      open: async () => {
        await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(pane)}&lens=terminal` });
        if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 15))) throw new Error("the fixture's terminal did not come up");
        if (!(await until(() => present(".lens-pane:not([hidden]) .term-mount.keep"), 8))) throw new Error("keep mode did not mark the mount");
        await sleep(900);
        const mount = await mountState();
        check(!!mount?.keep && mount.scrollWidth > mount.clientWidth + 1, `keep mode at the person's size does not scroll a 200-column grid sideways: ${JSON.stringify(mount)}`);
        const menu = await readMenu();
        check(menu.items["term-size-keep"]?.checked === "true", `keep is not the checked size row: ${JSON.stringify(menu.items["term-size-keep"])}`);
        check(menu.items["term-larger"]?.hint === "12 px", `at 12 px on a 200-column grid the Larger text row hints ${JSON.stringify(menu.items["term-larger"]?.hint)}, not "12 px"`);
        const shared = pass.lang === "ru" ? "Для всех, кто смотрит" : "For everyone watching";
        const own = pass.lang === "ru" ? "Только этот экран" : "This view only";
        const at = (label) => menu.order.indexOf(label);
        check(at("H:" + shared) >= 0 && at("H:" + own) >= 0, `the View rows do not split shared from this-view choices in ${pass.lang}: ${JSON.stringify(menu.headings)}`);
        check(
          at("H:" + shared) < at("I:term-size-fit") && at("I:term-size-fit") < at("I:term-size-keep") && at("I:term-size-keep") < at("H:" + own) && at("H:" + own) < at("I:term-fit-lines") && at("I:term-fit-lines") < at("I:term-smaller") && at("I:term-smaller") < at("I:term-larger"),
          `the View rows are out of order: ${JSON.stringify(menu.order)}`,
        );
        check(menu.items["term-size-fit"] && menu.items["term-size-keep"] && menu.items["term-fit-lines"] && menu.items["term-smaller"] && menu.items["term-larger"], "the terminal's View rows are missing");
        check(sameGrid(await grid(), 200, 50), `opening the terminal in keep changed the pane's grid: ${JSON.stringify(await grid())}`);

        const bigger = await stepText("term-larger");
        check(bigger.items["term-larger"]?.hint === "13 px", `Larger from 12 px hints ${JSON.stringify(bigger.items["term-larger"]?.hint)}, not "13 px"`);
        check(bigger.items["term-fit-lines"]?.checked === "false", "Larger text turned Fit whole lines on");
        check(sameGrid(await grid(), 200, 50), `Larger text in keep changed the pane's grid: ${JSON.stringify(await grid())}`);

        await choose("term-fit-lines");
        const fitted = await readMenu();
        check(fitted.items["term-fit-lines"]?.checked === "true", `Fit whole lines is not checked after picking it: ${JSON.stringify(fitted.items["term-fit-lines"])}`);
        check(fitted.items["term-larger"]?.hint === "8 px", `with Fit whole lines on a 200-column grid the hint reads ${JSON.stringify(fitted.items["term-larger"]?.hint)}, not "8 px"`);
        check(sameGrid(await grid(), 200, 50), `Fit whole lines in keep changed the pane's grid: ${JSON.stringify(await grid())}`);

        const stepped = await stepText("term-larger");
        check(stepped.items["term-fit-lines"]?.checked === "false", "Larger text did not turn Fit whole lines off in keep");
        check(stepped.items["term-larger"]?.hint === "9 px", `Larger from 8 px with Fit whole lines on hints ${JSON.stringify(stepped.items["term-larger"]?.hint)}, not "9 px"`);
        check(sameGrid(await grid(), 200, 50), `stepping text from Fit whole lines changed the pane's grid: ${JSON.stringify(await grid())}`);

        // a narrow fixture the desk resized: keep at the person's size leaves no sideways scroll
        await sizeAsDesk(40, 20);
        await sleep(900);
        const narrow = await mountState();
        check(!!narrow?.keep && narrow.scrollWidth <= narrow.clientWidth + 1, `a 40-column grid at keep does not fit the phone's width: ${JSON.stringify(narrow)}`);
        const font = await evaluate(`JSON.parse(localStorage.getItem("remuda.termFont") ?? "null") ?? 12`);
        const narrowMenu = await readMenu();
        check(narrowMenu.items["term-larger"]?.hint === `${font} px`, `on the narrow fixture the hint reads ${JSON.stringify(narrowMenu.items["term-larger"]?.hint)}, not "${font} px"`);
      },
      expect: [".lens-pane:not([hidden]) .term-mount.keep", ".keybar"],
      close: async () => {
        await closeMenu();
      },
    });

    await screen("terminal-keep-find", {
      open: async () => {
        await tools();
        const findRow = pass.lang === "ru" ? "в истории терминала" : "in the scrollback";
        if (!(await pressMenuItem(findRow))) throw new Error("the tools menu offers no find in the scrollback");
        if (!(await until(() => present(".find-row"), 4))) throw new Error("Find opened no row under the header");
        await send("Input.insertText", { text: "READABLE" });
        if (!(await until(() => evaluate(`/[1-9]/.test(document.querySelector(".find-count")?.textContent ?? "")`), 8)))
          throw new Error(`the find counted no match in keep mode: ${JSON.stringify(await evaluate('document.querySelector(".find-count")?.textContent ?? ""'))}`);
      },
      expect: [".find-row .find-count"],
      close: async () => {
        await key("Escape", "Escape");
        await until(async () => !(await present(".find-row")), 3);
        await closeMenu();
      },
    });

    await screen("terminal-fit-requested", {
      open: async () => {
        await sizeAsDesk(200, 50);
        await choose("term-size-fit");
        if (!(await until(async () => { const g = await grid(); return !!g && g.cols > 0 && g.cols < 200; }, 12)))
          throw new Error(`picking fit did not resize the pane to the phone's grid: ${JSON.stringify(await grid())}`);
        await sleep(400);
        const fitGrid = await grid();
        const menu = await readMenu();
        check(menu.items["term-size-fit"]?.checked === "true" && menu.items["term-fit-lines"]?.checked === "false", "the View rows do not show fit chosen");
        await choose("term-size-keep");
        // a keep viewer never claims the grid: returning to keep leaves the pane at the fit viewer's last grid, and the
        // desk's resize claims the pane back to its 200×50
        if (!(await until(() => present(".lens-pane:not([hidden]) .term-mount.keep"), 8))) throw new Error("returning to keep did not put the mount back in keep");
        await sleep(1200);
        if (!sameGrid(await grid(), fitGrid.cols, fitGrid.rows)) throw new Error(`returning to keep changed the pane's grid from ${JSON.stringify(fitGrid)} to ${JSON.stringify(await grid())}`);
        await sizeAsDesk(200, 50);
        if (!(await waitGrid(200, 50))) throw new Error(`the desk's resize did not claim the pane back to its grid: ${JSON.stringify(await grid())}`);
        await sleep(2000);
        check(sameGrid(await grid(), 200, 50), `after the desk claimed it the phone kept changing the pane's grid: ${JSON.stringify(await grid())}`);
        check(await present(".lens-pane:not([hidden]) .xterm-screen"), "the terminal did not come back after returning to keep");
        check((await mountState())?.keep === true, "returning to keep left the mount unmarked");
      },
      expect: [".lens-pane:not([hidden]) .term-mount.keep", ".keybar"],
      close: async () => {
        await closeMenu();
      },
    });

    await screen("terminal-keybar", {
      open: async () => {
        for (const [w, h] of [[320, 568], [375, 812], [390, 844], [430, 932], [568, 320], [844, 390], [932, 430]]) {
          await viewport(w, h);
          const seen = await evaluate(`(() => {
            const rows = [...document.querySelectorAll(".keybar .keybar-row")];
            const keys = [...document.querySelectorAll(".keybar .key")];
            const before = rows.map((row) => ({ scrolls: row.scrollWidth > row.clientWidth + 1, more: row.dataset.more ?? "" }));
            const misses = [];
            for (const key of keys) {
              key.scrollIntoView({ block: "nearest", inline: "nearest" });
              const r = key.getBoundingClientRect();
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              if (!hit || !(hit === key || key.contains(hit))) misses.push(key.textContent.trim() || key.getAttribute("aria-label") || "?");
            }
            const bar = document.querySelector(".keybar")?.getBoundingClientRect();
            return {
              keys: keys.length,
              groups: document.querySelectorAll('.keybar .keybar-group[role="group"][aria-label]').length,
              before,
              misses,
              tops: rows.map((row) => Math.round(row.getBoundingClientRect().top)),
              tall: bar ? Math.round(bar.height) : 0,
              ctrlFirst: (rows[0]?.textContent ?? "").includes("^C"),
            };
          })()`);
          check(seen.keys === 26, `at ${w}×${h} the key bar holds ${seen.keys} keys, not 26`);
          check(seen.groups === 9, `at ${w}×${h} the key bar has ${seen.groups} named groups, not 9`);
          check(seen.ctrlFirst, `at ${w}×${h} ^C is not in the first row`);
          check(seen.misses.length === 0, `at ${w}×${h} keys are out of reach: ${JSON.stringify(seen.misses)}`);
          check(seen.before.every((row) => !row.scrolls || row.more !== ""), `at ${w}×${h} a scrolling key row carries no edge cue: ${JSON.stringify(seen.before)}`);
          check(seen.before.every((row) => row.scrolls || row.more === ""), `at ${w}×${h} a key row that fits carries an edge cue: ${JSON.stringify(seen.before)}`);
          if (h <= 500) {
            check(Math.abs(seen.tops[0] - seen.tops[1]) <= 2, `at ${w}×${h} the key bar's rows are not on one line: ${JSON.stringify(seen.tops)}`);
            check(seen.tall <= 64, `at ${w}×${h} the key bar is ${seen.tall} px tall, not at most 64`);
          }
        }
      },
      expect: [".keybar"],
      close: async () => {},
    });

    await screen("terminal-rotate", {
      open: async () => {
        const before = await grid();
        for (const [w, h] of [[390, 844], [844, 390], [390, 844]]) {
          await viewport(w, h);
          check(await present(".lens-pane:not([hidden]) .term-mount.keep"), `at ${w}×${h} the terminal left keep mode`);
          const seen = await grid();
          check(!!seen && !!before && seen.cols === before.cols && seen.rows === before.rows, `at ${w}×${h} rotating changed the pane's grid: ${JSON.stringify(before)} → ${JSON.stringify(seen)}`);
        }
      },
      expect: [".lens-pane:not([hidden]) .term-mount.keep"],
      close: async () => {},
    });
  } finally {
    await closeMenu().catch(() => {});
    await closeDesk();
    await api("DELETE", `/api/sessions/${encodeURIComponent(ws.id)}?machine=local`).catch(() => {});
    await evaluate(`(() => { for (const key of ["termFont", "fitLines", "sizeMode", "keybar", "minCols"]) { if (localStorage.getItem("remuda." + key) !== null) { localStorage.removeItem("remuda." + key); dispatchEvent(new StorageEvent("storage", { key: "remuda." + key })); } } })()`).catch(() => {});
    await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true }).catch(() => {});
    await sleep(250);
    await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` }).catch(() => {});
    await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 15);
    await sleep(400);
  }
}

// ---- REM-46: separate the workspace navigation from the agent actions and reclaim the empty files rail ----

// navBoxes reads the box of the tab strip's right-hand controls: the lens switch, Files and View
const navBoxes = () =>
  evaluate(`(() => {
    const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n * 10) / 10); };
    return { lens: box(".tabstrip .lens-switch"), files: box(".topbar .panel-toggle"), view: box(".tabstrip .view-btn") };
  })()`);
const sameBox = (a, b) => !!a && !!b && a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= 1);
// stampPane marks the lens on screen under a name mark()'s cleanup never wipes, so a later look tells it is the same node
const stampPane = (name) =>
  evaluate(`(() => { document.querySelectorAll("[data-nav-pane]").forEach((el) => el.removeAttribute("data-nav-pane")); const el = document.querySelector(".lens-pane:not([hidden])"); if (!el) return false; el.setAttribute("data-nav-pane", ${JSON.stringify(name)}); return true; })()`);
const paneShown = (name) => present(`.lens-pane[data-nav-pane=${JSON.stringify(name)}]`);

// the full-screen chord: ⌘⇧↵ on a Mac, Ctrl+Shift+↵ elsewhere, as the page tells them apart (lib/prefs.ts isMac)
const fullChord = () => key("Enter", "Enter", CMD | 8);
const inFull = () => evaluate(`document.querySelector(".app")?.classList.contains("is-full") === true`);
// onLens switches to a lens only when it is not the one selected (the palette offers no row for the lens on screen)
const onLens = async (id) => {
  const selected = await evaluate(`document.querySelector('.lens-switch [role=tab][aria-selected="true"]')?.id ?? ""`);
  if (selected !== `lens-tab-${id}`) await palette(`lens:${id}`);
  if (!(await until(() => present(".lens-pane:not([hidden])"), 10))) throw new Error(`the ${id} lens did not come up`);
};
// rosterMute mutes the app's folder on the server so the roster's ETag changes and the page reads it again, dressed;
// rosterUnmute puts the server back and makes the page read its roster once more
const rosterMute = () => api("PUT", "/api/mutes", { machine: "local", dir: appDir, until: iso(Date.now() + 3600e3) });
const rosterUnmute = () => api("DELETE", "/api/mutes", { machine: "local", dir: appDir });
// pickMenu presses the open menu's row whose words contain the text
const pickMenu = async (text) => {
  if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("no menu is open");
  const clicked = await evaluate(`(() => { const item = [...document.querySelectorAll(".menu .menu-item")].find((el) => el.textContent.includes(${JSON.stringify(text)})); if (!item) return false; item.click(); return true; })()`);
  if (!clicked) throw new Error(`the open menu has no row saying “${text}”`);
  await sleep(200);
};

// deskNav checks the desk header and tab strip: one lens switch in the tabs row, the Files button beside it, project and
// branch in the header, the selected lens marked with an accent bar
async function deskNav() {
  check((await count(".lens-switch")) === 1, `the page draws ${await count(".lens-switch")} lens switches, not one`);
  check((await count(".tabstrip .tabs-tools > .lens-switch")) === 1, "at a desk the lens switch does not stand in the tab strip's tools slot");
  check((await count(".topbar .lens-switch")) === 0, "the header draws a lens switch at a desk");
  check((await count(".topbar .panel-toggle")) === 1 && (await count(".tabstrip .panel-toggle")) === 0, "the details toggle does not stand in the header alone at a desk");
  check((await count(".topbar .title-agent")) === 0, "at a desk the header still names the pane's agent");
  check(await evaluate(`(() => { const el = document.querySelector(".lens-switch button.on"); return !!el && getComputedStyle(el).boxShadow.includes("inset"); })()`), "the selected lens wears no accent bar along its foot");
}
const branchMatches = () =>
  evaluate(`(() => { const a = document.querySelector(".topbar .title-branch-name")?.textContent ?? ""; const b = document.querySelector(".status-bar .status-branch-name")?.textContent ?? ""; return a !== "" && a === b; })()`);

// REM-61: the inspector beside the lenses — Files (Agent, Project) and the prompts list in one contextual area, one
// tab at a time, never a second column. Run on the last desk pass.
async function inspectorDeskScreens() {
  await screen("inspector-prompts", {
    open: async () => {
      promptsChat = true;
      await evaluate(`(() => { for (const k of ["footprint.tab", "panel.rail"]) localStorage.removeItem("remuda." + k); localStorage.setItem("remuda.footprint", "false"); })()`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the chat did not come back for the inspector");
      if (!(await until(() => present(".lens-pane:not([hidden]) .chat-log"), 8))) throw new Error("the chat lens did not come up for the inspector");
      const wide = () => evaluate(`document.querySelector(".pane-body > .footprint")?.getBoundingClientRect().width ?? 0`);
      const promptsRow = pass.lang === "ru" ? "Промпты" : "Prompts";
      const openPrompts = async () => {
        // the panel toggle's tooltip (opened by the focus the × handed back to it) lies over the View button: let it go
        await evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(pass.width / 2), y: Math.round(pass.height / 2) });
        await until(async () => !(await present(".tip")), 3);
        await tap(".view-btn");
        if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the View menu did not open");
        if (!(await pressMenuItem(promptsRow))) throw new Error("the View menu offers no Prompts row");
        if (!(await until(async () => !(await present(".menu .menu-item")), 3))) throw new Error("the View menu did not close");
        if (!(await until(() => present('.pane-body > .footprint [data-tab="prompts"][aria-selected="true"]'), 6))) throw new Error("the Prompts tab did not open in the inspector");
      };
      // the header's toggle opens the details panel on the Overview
      await tap(".panel-toggle");
      if (!(await until(() => present(".pane-body > .footprint"), 5))) throw new Error("the toggle opened no inspector");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="overview"]')?.getAttribute("aria-selected") === "true"`), "the toggle did not open the inspector on Overview");
      const before = await wide();
      // View › Prompts: the same area on its Prompts tab, the same width, never a column of the chat
      await openPrompts();
      if (!(await until(() => present(".footprint .prompts .prompt"), 10))) throw new Error("the Prompts tab lists no prompt");
      check((await count(".pane-body > .footprint")) === 1, `the desk draws ${await count(".pane-body > .footprint")} inspectors beside the lenses, not one`);
      check((await count(".chat-main > .prompts")) === 0, "the prompts list is still a column beside the log");
      const onPrompts = await wide();
      check(Math.abs(onPrompts - before) <= 0.5, `switching the inspector to Prompts changed its width from ${before} to ${onPrompts}`);
      // the terminal lens: Prompts cannot open, Agent shows, the width stays and the terminal's screen keeps its width across the cycle
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 8))) throw new Error("the terminal lens did not come up");
      if (!(await until(() => evaluate(`document.querySelector('.pane-body > .footprint [data-tab="prompts"]')?.disabled === true`), 4))) failed("the Prompts tab is not disabled on the terminal lens");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="overview"]')?.getAttribute("aria-selected") === "true"`), "the terminal lens does not fall back to the Overview tab");
      check(Math.abs((await wide()) - before) <= 0.5, `switching to the terminal changed the inspector's width from ${before} to ${await wide()}`);
      check((await evaluate(`localStorage.getItem("remuda.footprint.tab")`)) === '"prompts"', "the saved tab is not prompts while the terminal shows Agent");
      const terminalWide = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .xterm-screen")?.getBoundingClientRect().width ?? 0`);
      const xterm = await terminalWide();
      await palette("lens:chat");
      if (!(await until(() => present('.pane-body > .footprint [data-tab="prompts"][aria-selected="true"]'), 8))) failed("back on the chat the inspector does not show the Prompts tab again");
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 8))) throw new Error("the terminal lens did not come back");
      if (!(await until(async () => Math.abs((await terminalWide()) - xterm) <= 1, 4))) failed(`the terminal's screen width changed across the lens switch: ${xterm} → ${await terminalWide()}`);
      // Files closes the inspector on any tab; opening it again lands on the files, the saved Prompts written back as Agent
      await tap(".panel-toggle");
      if (!(await until(async () => !(await present(".footprint")), 4))) throw new Error("the Files button did not close the inspector");
      await tap(".panel-toggle");
      if (!(await until(() => present(".pane-body > .footprint"), 5))) throw new Error("the Files button opened no inspector again");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="overview"]')?.getAttribute("aria-selected") === "true"`), "the toggle reopened the inspector on Prompts, not Overview, on the terminal");
      check((await evaluate(`localStorage.getItem("remuda.footprint.tab")`)) === '"prompts"', "the toggle changed the saved tab");
      // the cross at a desk closes the inspector and hands the focus to the Files button
      await palette("lens:chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .chat-log"), 8))) throw new Error("the chat lens did not come up");
      // the toggle kept the saved Prompts tab, which the chat shows again
      if (!(await until(() => present('.pane-body > .footprint [data-tab="prompts"][aria-selected="true"]'), 6))) failed("back on the chat after the toggle the inspector does not show the saved Prompts tab");
      // the View button's tooltip (opened by the focus the menu returned to it) can still lie over the ×: let it go
      await evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
      if (!(await until(async () => !(await present(".tip")), 3))) failed("the tooltip over the inspector's × did not go");
      await tap(".footprint-close");
      if (!(await until(async () => !(await present(".footprint")), 4))) throw new Error("the inspector's × did not close it");
      check(await evaluate(`document.activeElement?.classList?.contains("panel-toggle") === true`), `the inspector's × left the focus on ${await evaluate("document.activeElement?.className || document.activeElement?.tagName")}, not the Files button`);
      // another agent's pane: its own files and prompts, never the first pane's cards
      await openPrompts();
      if (!(await until(() => present(".footprint .prompts .prompt"), 10))) throw new Error("the Prompts tab lists no card before the pane switch");
      await tap(await mark(`${firstCardOf("app")}?.querySelector(".ws-agent-line.shape-asking")`, "agent-asking"));
      if (!(await until(() => evaluate(`new URLSearchParams(location.search).get("pane") === ${JSON.stringify(paneA2)}`), 6))) throw new Error("picking the other agent's line did not open its pane");
      if (!(await until(() => evaluate(`!!document.querySelector('.pane-body > .footprint [data-tab="prompts"][aria-selected="true"]')`), 6))) throw new Error("the other agent's inspector does not show its Prompts tab");
      await until(async () => !(await evaluate(`[...document.querySelectorAll(".pane-body > .footprint .prompts .prompt")].some((c) => c.textContent.includes("Draw the prompts list"))`)), 10);
      check(await evaluate(`(() => { const box = document.querySelector(".pane-body > .footprint .prompts"); return !!box && ![...box.querySelectorAll(".prompt")].some((c) => c.textContent.includes("Draw the prompts list")); })()`), "the other agent's inspector still lists the first pane's prompts");
      // back on the first pane, a poll arriving while the inspector is open neither closes it nor moves the focus
      await tap(await mark(`${firstCardOf("app")}?.querySelector(".ws-agent-line.shape-working")`, "agent-working"));
      if (!(await until(() => evaluate(`new URLSearchParams(location.search).get("pane") === ${JSON.stringify(paneA1)}`), 6))) throw new Error("picking the first agent's line did not open its pane");
      if (!(await until(() => present(".footprint .prompts .prompt"), 10))) throw new Error("the first pane's prompts did not come back");
      await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="prompts"]')?.focus()`);
      await evaluate(`window.__inspectorFocus = document.activeElement; window.__inspectorTab = document.querySelector('.pane-body > .footprint [data-tab="prompts"]');`);
      await sleep(3000);
      check(await evaluate(`document.activeElement === window.__inspectorFocus`), "an arriving poll moved the focus out of the inspector");
      check(await evaluate(`window.__inspectorTab?.isConnected === true && document.querySelector(".pane-body > .footprint")?.contains(window.__inspectorTab) === true`), "an arriving poll remounted the inspector");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="prompts"]')?.getAttribute("aria-selected") === "true"`), "an arriving poll changed the inspector's tab");
      await tap(".panel-toggle");
      if (!(await until(async () => !(await present(".footprint")), 4))) failed("the Files button did not close the inspector at the end");
    },
    expect: [".tabstrip .lens-switch", ".panel-toggle"],
    close: async () => {
      promptsChat = false;
      await evaluate(`(() => { localStorage.setItem("remuda.footprint", "false"); localStorage.removeItem("remuda.footprint.tab"); localStorage.removeItem("remuda.panel.rail"); })()`);
    },
  });
  // the terminal lens keeps the inspector on its files with the Prompts tab disabled (and in the evidence's screenshot)
  await screen("inspector-terminal", {
    open: async () => {
      if (!(await present(".pane-body > .footprint"))) await tap(".panel-toggle");
      if (!(await until(() => present(".pane-body > .footprint"), 5))) throw new Error("Files opened no inspector");
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 8))) throw new Error("the terminal lens did not come up");
      if (!(await until(() => evaluate(`document.querySelector('.pane-body > .footprint [data-tab="prompts"]')?.disabled === true`), 4))) failed("the Prompts tab is not disabled on the terminal lens");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="overview"]')?.getAttribute("aria-selected") === "true"`), "the terminal lens does not show the Overview tab with Prompts disabled");
      // the Files button's tip goes before the screen is shot, so the disabled Prompts tab shows
      await evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(pass.width / 2), y: Math.round(pass.height / 2) });
      await until(async () => !(await present(".tip")), 3);
    },
    expect: [".pane-body > .footprint .footprint-tabs", ".lens-pane:not([hidden]) .xterm-screen"],
    close: async () => {
      if (await present('.panel-toggle[aria-pressed="true"]')) await tap(".panel-toggle");
      if (!(await until(async () => !(await present(".footprint")), 4))) failed("the Files button did not close the inspector after the terminal's screen");
    },
  });
  // the Overview (AC-007, AC-011): the machine's fact is always there, a fact the agent lacks is left out, the four tabs are one
  // Tab stop walked by the arrows, and a panel left open reads as open after a reload
  await screen("inspector-overview", {
    open: async () => {
      await evaluate(`localStorage.setItem("remuda.footprint", "true")`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-body > .footprint .overview"), 10))) throw new Error("the Overview did not open in the details panel");
      check((await count(".overview .hc-section")) >= 1, "the Overview shows no fact");
      check(await evaluate(`[...document.querySelectorAll(".overview .hc-label")].some((el) => /^(Machine|Машина)$/.test(el.textContent.trim()))`), "the Overview does not name the machine");
      check(!(await evaluate(`/\\bNone\\b|Нет\\b/.test(document.querySelector(".overview")?.textContent ?? "")`)), "the Overview says None for a missing fact");
      check((await count('.footprint-tabs [role="tab"]')) === 4, `the details panel has ${await count('.footprint-tabs [role="tab"]')} tabs, not four`);
      check((await count('.footprint-tabs [role="tab"][tabindex="0"]')) === 1, "the details panel's tabs are not one Tab stop");
      await evaluate(`document.querySelector('.footprint-tabs [data-tab="overview"]')?.focus()`);
      await key("ArrowRight", "ArrowRight");
      check(await evaluate(`document.activeElement?.dataset?.tab === "agent"`), "→ did not move the focus to the Agent tab");
      await key("End", "End");
      check(await evaluate(`document.activeElement?.dataset?.tab === "project"`), "End did not move the focus to the last enabled tab on the terminal lens");
      await key("Home", "Home");
      check(await evaluate(`document.activeElement?.dataset?.tab === "overview"`), "Home did not move the focus to the Overview tab");
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-body > .footprint"), 10))) failed("a panel left open is closed after a reload");
      check(await present('.panel-toggle[aria-pressed="true"]'), "the toggle does not read as open after a reload");
    },
    expect: [".pane-body > .footprint .overview"],
    close: async () => {
      await evaluate(`localStorage.setItem("remuda.footprint", "false")`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the Overview");
    },
  });
  // 900 px: the narrow layout — the inspector is a sheet opened from the View menu, never the desk rail
  await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 720, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  await inspectorNarrowScreens();
  await screen("inspector-narrow-resize", {
    open: async () => {
      await evaluate(`localStorage.setItem("remuda.footprint", "true")`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the chat did not come back at 900 px");
      await sleep(300);
      check((await count(".pane-body > .footprint")) === 0, "at 900 px a saved footprint pref still mounts the desk inspector");
      await tap(".view-btn");
      if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the View menu did not open at 900 px");
      if (!(await pressMenuItem(pass.lang === "ru" ? "Файлы…" : "Files…"))) throw new Error("the View menu offers no Files… row at 900 px");
      if (!(await until(() => present(".modal.inspector-sheet .footprint.is-sheet"), 5))) throw new Error("Files… opened no sheet at 900 px");
      await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await sleep(450);
      if (!(await until(async () => !(await present(".modal.inspector-sheet")), 4))) failed("widening past 920 px left the sheet open");
      check((await evaluate(`localStorage.getItem("remuda.footprint")`)) === "true", "widening past 920 px changed the saved footprint");
      if (!(await until(() => present(".pane-body > .footprint"), 4))) failed("at 1280 px the saved footprint shows no desk inspector");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="project"]')?.getAttribute("aria-selected") === "true"`), "the desk inspector did not follow the saved Project tab");
      await send("Emulation.setDeviceMetricsOverride", { width: 900, height: 720, deviceScaleFactor: 1, mobile: false });
      await sleep(450);
      check((await count(".modal.inspector-sheet")) === 0, "narrowing back to 900 px reopened the sheet");
      check((await count(".pane-body > .footprint")) === 0, "at 900 px the desk inspector is still mounted");
    },
    expect: [".pane-area .pane-body"],
    close: async () => {
      await evaluate(`(() => { localStorage.setItem("remuda.footprint", "false"); localStorage.removeItem("remuda.footprint.tab"); })()`);
      await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
      await sleep(350);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the narrow inspector");
    },
  });
}

// REM-61 under 920 px: no desk inspector is mounted; Files… in the ⋯ menu (compact) or the View menu (769–920 px)
// opens the inspector's sheet at a press, on an agent pane; Esc and the × give the focus back; nothing is saved and a
// reload, a resize or the sharing veil never reopen it
async function inspectorNarrowScreens() {
  // a tooltip (opened by the focus a menu hands back, or the pointer left where a row was) takes Esc first, and a
  // sheet still rising moves under a tap: both let go before the sheet's keys and tabs
  const settle = async () => {
    await evaluate(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(pass.width / 2), y: Math.round(pass.height / 2) });
    await until(async () => !(await present(".tip")), 3);
  };
  await screen("inspector-narrow", {
    open: async () => {
      const menu = pass.phone ? ".tools-btn" : ".view-btn";
      const filesWords = pass.lang === "ru" ? "Файлы…" : "Files…";
      const hasFilesRow = () => evaluate(`[...document.querySelectorAll(".menu .menu-item")].some((row) => row.textContent.includes(${JSON.stringify(filesWords)}))`);
      const openMenu = async () => {
        await tap(menu);
        if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the page's menu did not open");
      };
      const viaFiles = async () => {
        await openMenu();
        if (!(await pressMenuItem(filesWords))) throw new Error("the menu offers no Files… row");
        if (!(await until(async () => !(await present(".menu .menu-item")), 3))) throw new Error("the page's menu did not close after Files…");
        if (!(await until(() => present(".modal.inspector-sheet .footprint.is-sheet"), 5))) throw new Error("Files… opened no sheet");
        await sleep(300); // the sheet's rise done before a tap measures it
      };
      // a saved desk rail opens nothing here
      await evaluate(`(() => { localStorage.setItem("remuda.footprint", "true"); localStorage.removeItem("remuda.footprint.tab"); })()`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the page did not come back at the narrow width");
      await sleep(350);
      check((await count(".pane-body > .footprint")) === 0, "under 920 px a footprint pref still mounts the desk inspector");
      check((await count(".modal.inspector-sheet")) === 0, "under 920 px a saved footprint pref opens the sheet by itself");
      check((await count(".footprint")) === 0, "under 920 px the page draws a files rail");
      // the agent pane's menu offers Files…; it opens the sheet on the saved tab, the focus inside it
      await openMenu();
      check(await hasFilesRow(), "the narrow page's menu offers no Files… row on an agent pane");
      if (!(await pressMenuItem(filesWords))) throw new Error("the menu's Files… row could not be pressed");
      if (!(await until(async () => !(await present(".menu .menu-item")), 3))) throw new Error("the page's menu did not close after Files…");
      if (!(await until(() => present(".modal.inspector-sheet .footprint.is-sheet"), 5))) throw new Error("Files… opened no sheet");
      check(await evaluate(`!!document.querySelector(".modal.inspector-sheet .footprint")?.contains(document.activeElement)`), "the sheet did not take the focus");
      check(await evaluate(`document.querySelector('.modal.inspector-sheet [data-tab="project"]')?.getAttribute("aria-selected") === "true"`), "the sheet's Files… did not open on Project");
      check((await count(".pane-body > .footprint")) === 0, "the sheet mounted the desk inspector too");
      // Esc closes the sheet and gives the focus back to the menu button it opened from
      await settle();
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".modal.inspector-sheet")), 4))) failed("Esc did not close the sheet");
      check(await evaluate(`document.activeElement?.matches?.(${JSON.stringify(menu)}) === true`), `closing the sheet left the focus on ${await evaluate("document.activeElement?.className || document.activeElement?.tagName")}, not the menu button`);
      // the saved tab: Project stays, and opening again lands on it
      await viaFiles();
      await settle();
      await tap('.modal.inspector-sheet [data-tab="project"]');
      if (!(await until(() => evaluate(`document.querySelector('.modal.inspector-sheet [data-tab="project"]')?.getAttribute("aria-selected") === "true"`), 4))) failed("the sheet's Project tab did not open");
      check((await evaluate(`localStorage.getItem("remuda.footprint.tab")`)) === '"project"', "picking Project in the sheet did not keep footprint.tab=project");
      await settle();
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".modal.inspector-sheet")), 4))) failed("Esc did not close the sheet after Project");
      await viaFiles();
      if (!(await until(() => evaluate(`document.querySelector('.modal.inspector-sheet [data-tab="project"]')?.getAttribute("aria-selected") === "true"`), 4))) failed("the sheet did not reopen on the saved Project tab");
      // a reload never reopens the sheet, and nothing about it is saved
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the page did not come back after the sheet's reload");
      await sleep(350);
      check((await count(".modal.inspector-sheet")) === 0, "a reload reopened the sheet");
      check((await count(".footprint")) === 0, "a reload with the sheet open left a files rail");
      check(!(await evaluate(`Object.keys(localStorage).some((k) => k.toLowerCase().includes("sheet"))`)), "a pref for the sheet was written to storage");
      // a shell pane has no inspector: its menu offers no Files… row
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneN)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the shell pane did not come up");
      await sleep(350);
      await openMenu();
      check(!(await hasFilesRow()), "a shell pane's menu offers a Files… row although it has no inspector");
      await key("Escape", "Escape");
      await until(async () => !(await present(".menu .menu-item")), 3);
      // while the sharing veil is over the pane the sheet closes and does not come back with the veil gone
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the agent pane did not come back");
      await sleep(350);
      await viaFiles();
      await setPref("sharing", { on: true, all: true, folders: [], machines: [] });
      if (!(await until(() => present(".sharing-veil"), 6))) failed("sharing drew no veil over the narrow pane");
      if (!(await until(async () => !(await present(".modal.inspector-sheet")), 4))) failed("the sharing veil did not close the sheet");
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      if (!(await until(async () => !(await present(".sharing-veil")), 6))) failed("turning sharing off left the veil");
      await sleep(350);
      check((await count(".modal.inspector-sheet")) === 0, "the sheet came back once the sharing veil went");
      check((await count(".footprint")) === 0, "the narrow page drew a files rail after sharing went");
    },
    expect: [".pane-area .pane-body"],
    close: async () => {
      // the saved tab (Project, picked in the sheet) stays for the 900 px checks that follow on the desk pass
      await evaluate(`localStorage.setItem("remuda.footprint", "false")`);
    },
  });
  // the sheet on the files (its screenshot is the narrow pass's evidence), opened by the page's own menu
  await screen("inspector-files-sheet", {
    open: async () => {
      const menu = pass.phone ? ".tools-btn" : ".view-btn";
      const filesWords = pass.lang === "ru" ? "Файлы…" : "Files…";
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the agent pane did not come back for the sheet's screen");
      await sleep(350);
      await tap(menu);
      if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("the page's menu did not open");
      if (!(await pressMenuItem(filesWords))) throw new Error("the menu offers no Files… row");
      if (!(await until(async () => !(await present(".menu .menu-item")), 3))) throw new Error("the page's menu did not close after Files…");
      if (!(await until(() => present(".modal.inspector-sheet .footprint.is-sheet"), 5))) throw new Error("Files… opened no sheet");
      await sleep(300);
      check((await count(".pane-body > .footprint")) === 0, "under 920 px the sheet also mounted the desk inspector");
      check(await evaluate(`document.querySelector('.modal.inspector-sheet [data-tab="project"]')?.getAttribute("aria-selected") === "true"`), "the sheet did not open on the saved Project tab");
      check(await present('[data-toast^="plan-offer-"]'), "the plan-offer toast is not up beside the sheet, so the sheet's screen proves nothing about toasts");
      check(await evaluate(`(() => { const sheet = document.querySelector(".modal.inspector-sheet")?.getBoundingClientRect(); const stack = document.querySelector(".toasts")?.getBoundingClientRect(); return !!sheet && [...document.querySelectorAll(".toast")].every((toast) => Math.min(toast.getBoundingClientRect().bottom, stack ? stack.bottom : Infinity) <= sheet.top + 0.5); })()`), "a toast lies over the inspector's sheet");
      // REM-107: the stack's highest reach stays below the status bar's safe area: a 59 px top inset is emulated for
      // the measurement alone and put back before the screen's own checks and the screenshot
      await send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59 } });
      try {
        const reads = await until(() => evaluate(`(() => { const d = document.createElement("div"); d.style.paddingTop = "env(safe-area-inset-top)"; document.body.append(d); const pad = getComputedStyle(d).paddingTop; d.remove(); return pad === "59px"; })()`), 2);
        if (!reads) failed("the safe-area override did not take, so the toasts' reach under the status bar is unchecked");
        else {
          const reach = await evaluate(`(() => { const stack = document.querySelector(".toasts"); const max = stack ? parseFloat(getComputedStyle(stack).maxHeight) : NaN; return stack && Number.isFinite(max) ? stack.getBoundingClientRect().bottom - max : null; })()`);
          check(reach !== null && reach >= 59 - 0.5, `the toasts can rise to ${reach} px with the sheet open, under a 59 px status bar`);
        }
      } finally {
        await send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
      }
    },
    expect: [".modal.inspector-sheet .footprint-tabs"],
    close: async () => {
      await settle();
      await tap(".footprint-close");
      if (!(await until(async () => !(await present(".modal.inspector-sheet")), 4))) failed("the sheet's × did not close it");
    },
  });
}

async function workspaceNavScreens() {
  if (pass.phone) {
    // under 920 px the header keeps the lens switch beside the usage pill and the tab strip offers no Files button
    await screen("nav-phone", {
      open: async () => {
        check((await count(".topbar .lens-switch")) === 1, "under 920 px the header draws no lens switch");
        check((await count(".topbar .title-agent")) === 1, "under 920 px the header does not name the pane's agent");
        check((await count(".tabstrip .lens-switch, .panel-toggle")) === 0, "under 920 px the tab strip draws a lens switch or a Files button");
      },
      expect: [".topbar .lens-switch", ".topbar .title-agent"],
      close: async () => {},
    });
    // full screen on a phone: the tools menu enters it, the row at the top of the pane area holds the count and the
    // Leave button (44 px), the header goes, and the button leaves with the pane, lens and draft kept
    const enterPhoneFull = async () => {
      await tap(".tools-btn");
      await pickMenu(pass.lang === "ru" ? "На весь экран" : "Full screen");
      if (!(await until(inFull, 4))) throw new Error("the tools menu's Full screen did not enter full screen");
      await sleep(350);
    };
    await screen("phone-full", {
      open: async () => {
        await palette("lens:chat");
        if (!(await until(() => present(".lens-pane:not([hidden]) .composer textarea"), 10))) throw new Error("the chat composer did not come up");
        await evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.focus()`);
        await send("Input.insertText", { text: "draft-59" });
        if (!(await until(() => evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.value === "draft-59"`), 3))) throw new Error("the draft did not reach the composer");
        await enterPhoneFull();
        check(await evaluate(`!document.querySelector(".topbar") || getComputedStyle(document.querySelector(".topbar")).display === "none"`), "full screen on a phone still draws the header");
        check(await present(".full-row .full-leave"), "full screen on a phone has no Leave button in its row");
        check(await present(".full-row .full-needs"), "full screen on a phone has no count of the other agents in its row");
        check(await evaluate(`(() => { const el = document.querySelector(".full-row .full-leave"); if (!el) return false; const r = el.getBoundingClientRect(); return r.height >= 44; })()`), `full screen's Leave button is ${await evaluate(`Math.round(document.querySelector(".full-row .full-leave")?.getBoundingClientRect().height ?? 0)`)} px tall under a finger, not 44`);
        check(await evaluate(`(() => { const row = document.querySelector(".full-row")?.getBoundingClientRect(); const body = document.querySelector(".pane-body")?.getBoundingClientRect(); return !!row && !!body && row.bottom <= body.top + 1; })()`), "full screen's row lies over the pane body on a phone");
      },
      expect: [".app.is-full", ".full-row .full-leave"],
      close: async () => {
        const before = await evaluate(`location.search`);
        await tap(".full-row .full-leave");
        if (!(await until(async () => !(await inFull()), 4))) failed("the Leave button did not leave full screen on a phone");
        await sleep(250);
        check((await evaluate(`location.search`)) === before, "leaving full screen on a phone moved the address");
        check(await evaluate(`document.querySelector(".lens-switch [data-lens=chat]")?.getAttribute("aria-selected") === "true"`), "leaving full screen on a phone moved the lens from Chat");
        check((await evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.value`)) === "draft-59", "leaving full screen on a phone lost the composer's draft");
        await evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.select()`);
        await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
        if (!(await until(() => evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.value === ""`), 3))) failed("the composer's draft was not cleared on a phone");
        await sleep(200);
      },
    });
    await screen("phone-full-terminal", {
      open: async () => {
        await onAgents();
        await palette("lens:terminal");
        if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 10))) throw new Error("the terminal lens did not come up on a phone");
        await enterPhoneFull();
        check(await present(".full-row .full-leave"), "full screen on a phone over the terminal has no Leave button in its row");
        check(await present(".lens-pane:not([hidden]) .xterm-screen"), "full screen on a phone left the terminal");
        check(await evaluate(`!document.querySelector(".topbar") || getComputedStyle(document.querySelector(".topbar")).display === "none"`), "full screen on a phone over the terminal still draws the header");
      },
      expect: [".app.is-full", ".full-row .full-leave", ".lens-pane:not([hidden]) .xterm-screen"],
      close: async () => {
        await tap(".full-row .full-leave");
        if (!(await until(async () => !(await inFull()), 4))) failed("the Leave button did not leave full screen over the terminal on a phone");
        await sleep(250);
        check(await evaluate(`document.querySelector(".lens-switch [data-lens=terminal]")?.getAttribute("aria-selected") === "true"`), "leaving full screen over the terminal on a phone moved the lens");
      },
    });
    await inspectorNarrowScreens();
    return;
  }

  // the first visit at a desk (AC-008): the details panel is open on an agent pane, nothing is saved, the header names
  // project and branch and holds the panel toggle, the lens switch is in the tabs row
  await screen("nav-first-visit", {
    open: async () => {
      await evaluate(`localStorage.removeItem("remuda.footprint")`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the Agents page did not come back for the first visit");
      if (!(await until(() => present(".pane-body > .footprint"), 5))) failed("the details panel is not open on a first visit at a desk");
      check((await evaluate(`localStorage.getItem("remuda.footprint")`)) === null, "a first visit wrote a footprint pref");
      await deskNav();
      check(await present('.panel-toggle[aria-pressed="true"]'), "the panel toggle is not on screen reading as open");
      check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="overview"]')?.getAttribute("aria-selected") === "true"`), "a first visit's panel does not show the Overview");
      const order = await evaluate(`[...document.querySelector(".tabstrip .tabs-tools").children].map((el) => el.matches(".lens-switch") ? "lens" : el.matches(".view-btn") ? "view" : "other")`);
      const iLens = order.indexOf("lens"), iView = order.indexOf("view");
      check(iLens >= 0 && iLens < iView, `the tab strip's tools are ordered ${order.join(", ")}`);
      check(await branchMatches(), `the header does not name the workspace's branch as the status bar does: ${await evaluate(`document.querySelector(".topbar .title-branch-name")?.textContent ?? "(none)"`)} in ${await evaluate(`document.querySelector(".status-bar .status-branch-name")?.textContent ?? "(none)"`)}`);
    },
    expect: [".tabstrip .tabs-tools > .lens-switch", ".topbar .panel-toggle", ".topbar .title-branch-name"],
    close: async () => {
      await evaluate(`localStorage.setItem("remuda.footprint", "false")`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the first visit");
    },
  });

  await screen("nav-1280", {
    open: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await sleep(350);
      await deskNav();
      check((await count(".footprint")) === 0, "the files rail is on screen at 1280 px with nothing opened");
      check(await branchMatches(), "at 1280 px the header's branch is not the status bar's");
      await fitCheck(1280);
      check(await evaluate(`(() => { const r = document.querySelector(".tabstrip .tabs-tools").getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= 0; })()`), "the tab strip's tools run past the screen at 1280 px");
      check(await present(".status-bar"), "at 1280 px a desk draws no status bar");
      const overlap = await evaluate(`(() => { const b = (s) => document.querySelector(s)?.getBoundingClientRect(); const parts = [".status-limits", ".status-place", ".status-machine-side"].map((s) => [s, b(s)]).filter((p) => p[1] && p[1].width > 0); const out = []; for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const [an, a] = parts[i], [bn, c] = parts[j]; const w = Math.min(a.right, c.right) - Math.max(a.left, c.left); const h = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top); if (w > 2 && h > 2) out.push(an + " over " + bn); } return out; })()`);
      for (const o of overlap) failed(`the status bar's groups overlap: ${o}`);
    },
    expect: [".tabstrip .lens-switch", ".panel-toggle", ".status-bar"],
    close: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
    },
  });

  // the Files button opens the rail beside the lens, its edge resizes it, and both survive a reload
  await screen("nav-files", {
    open: async () => {
      await onAgents();
      const before = await navBoxes();
      if (!(await stampPane("files"))) throw new Error("no lens on screen to stamp");
      await tap(".panel-toggle");
      if (!(await until(() => present(".footprint"), 5))) throw new Error("the Files button opened no rail");
      check(await evaluate(`document.querySelector(".panel-toggle")?.getAttribute("aria-pressed") === "true"`), "the Files button does not read as pressed with the rail open");
      check((await evaluate(`localStorage.getItem("remuda.footprint")`)) === "true", "opening the rail through Files did not keep footprint=true");
      const after = await navBoxes();
      check(sameBox(before.lens, after.lens) && sameBox(before.files, after.files) && sameBox(before.view, after.view), `opening the rail moved the lens switch, Files or View: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      check(await paneShown("files"), "opening the rail remounted the lens on screen");
      // the rail's own edge: two ← widen it by 32 px and keep it on this device
      await evaluate(`document.querySelector(".pane-body > .resizer-left")?.focus()`);
      if (!(await until(() => evaluate(`document.activeElement?.matches?.(".pane-body > .resizer-left") === true`), 3))) throw new Error("the rail's edge did not take the focus");
      await key("ArrowLeft", "ArrowLeft");
      await key("ArrowLeft", "ArrowLeft");
      if (!(await until(() => evaluate(`Math.round(document.querySelector(".footprint")?.getBoundingClientRect().width ?? 0) === 332`), 3))) failed(`← on the rail's edge left it ${await evaluate(`document.querySelector(".footprint")?.getBoundingClientRect().width`)} px wide, not 332`);
      check((await evaluate(`localStorage.getItem("remuda.panel.rail")`)) === "332", "the rail's edge did not keep panel.rail=332");
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .tab"), 15))) throw new Error("the page did not come back with the rail open");
      if (!(await until(() => present(".footprint"), 6))) failed("the rail opened before the reload is closed after it");
      check(await evaluate(`document.querySelector(".panel-toggle")?.getAttribute("aria-pressed") === "true"`), "the Files button reads closed after the reload");
      check(await evaluate(`Math.round(document.querySelector(".footprint")?.getBoundingClientRect().width ?? 0) === 332`), `the reloaded rail is ${await evaluate(`document.querySelector(".footprint")?.getBoundingClientRect().width`)} px wide, not the 332 px it was dragged to`);
      await tap(".panel-toggle");
      if (!(await until(async () => !(await present(".footprint")), 4))) throw new Error("the Files button did not close the rail");
      check((await evaluate(`localStorage.getItem("remuda.footprint")`)) === "false", "closing the rail through Files did not keep footprint=false");
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .tab"), 15))) throw new Error("the page did not come back with the rail closed");
      await sleep(300);
      check((await count(".footprint")) === 0, "the rail closed before the reload is open after it");
    },
    expect: [".tabstrip .lens-switch", ".panel-toggle"],
    close: async () => {
      await evaluate(`(() => { localStorage.setItem("remuda.footprint", "false"); localStorage.removeItem("remuda.panel.rail"); })()`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .tab"), 15))) failed("the Agents page did not come back");
    },
  });
  // the last desk pass checks the one contextual inspector and its sheet at 900 px (REM-61)
  if (pass === PASSES.filter((p) => !p.phone).at(-1)) await inspectorDeskScreens();

  // switching lenses, opening the find bar and coming back moves nothing and mounts no lens twice
  await screen("nav-lenses", {
    open: async () => {
      await onAgents();
      const boxes = await navBoxes();
      const same = async (what) => {
        const now = await navBoxes();
        check(sameBox(boxes.lens, now.lens) && sameBox(boxes.files, now.files) && sameBox(boxes.view, now.view), `switching to ${what} moved the lens switch, Files or View: ${JSON.stringify(boxes)} → ${JSON.stringify(now)}`);
      };
      await palette("lens:chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .composer"), 8))) throw new Error("the chat lens did not come up");
      if (!(await stampPane("chat"))) throw new Error("no chat lens on screen to stamp");
      await same("chat");
      await palette("lens:changes");
      if (!(await until(() => present(".lens-pane:not([hidden]) .review-head"), 8))) throw new Error("the Changes lens did not come up");
      await same("changes");
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 8))) throw new Error("the terminal lens did not come up");
      await same("terminal");
      await sleep(350);
      await tap(".find-toggle");
      if (!(await until(() => present(".find-bar input"), 4))) throw new Error("the find bar did not open in the tab strip");
      await sleep(250);
      await same("terminal with its find bar open");
      await tap(".find-toggle");
      await sleep(250);
      await palette("lens:chat");
      if (!(await until(() => paneShown("chat"), 6))) failed("going back to the chat mounted a new lens on screen");
      await palette("lens:terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 6))) failed("returning to the terminal mounted a new lens on screen");
    },
    expect: [".tabstrip .lens-switch", ".panel-toggle"],
    close: async () => {
      await closeAll();
    },
  });

  // both sides of 920 px: the lens switch moves between the header and the tabs row, the lens stays mounted
  await screen("nav-920", {
    open: async () => {
      await onAgents();
      if (!(await stampPane("cross920"))) throw new Error("no lens on screen to stamp");
      const at = async (w) => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: 720, deviceScaleFactor: 1, mobile: false });
        await sleep(350);
      };
      await at(921);
      check((await count(".tabstrip .lens-switch")) === 1 && (await count(".topbar .lens-switch")) === 0, "at 921 px the lens switch is not in the tab strip alone");
      check(await present(".panel-toggle"), "at 921 px the Files button is not on screen");
      check(await paneShown("cross920"), "crossing to 921 px remounted the lens on screen");
      await at(920);
      check((await count(".lens-switch")) === 1, `at 920 px the page draws ${await count(".lens-switch")} lens switches`);
      check((await count(".topbar .lens-switch")) === 1 && (await count(".tabstrip .lens-switch")) === 0, "at 920 px the lens switch is not in the header alone");
      check((await count(".panel-toggle")) === 0, "at 920 px the page still draws the Files button");
      check((await count("#lens-tab-chat")) === 1, `at 920 px the page holds ${await count("#lens-tab-chat")} elements with the id lens-tab-chat`);
      check(await paneShown("cross920"), "crossing to 920 px remounted the lens on screen");
      check(await evaluate(`document.querySelector(".topbar .title-agent")?.textContent?.includes("Claude Code") === true`), "at 920 px the header does not name the pane's agent");
      await at(921);
      check((await count(".tabstrip .lens-switch")) === 1 && (await count(".topbar .lens-switch")) === 0, "back at 921 px the lens switch is not in the tab strip alone");
      check(await paneShown("cross920"), "back at 921 px the lens on screen was remounted");
      check((await count(".footprint")) === 0, "back at 921 px a rail stands with nothing opened");
    },
    expect: [".tabstrip .lens-switch", ".panel-toggle"],
    close: async () => {
      await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
    },
  });

  // full screen: the quiet count and the Leave button lead the tab strip's tools without moving the right group's edge;
  // the opened rail and the header go; leaving by the button keeps the widths, the lens, the address and the chat's scroll
  let fullLeaveState = null;
  await screen("nav-full", {
    open: async () => {
      await onAgents();
      timelineChat = true;
      await onLens("chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .chat-log .turn"), 10))) throw new Error("the chat lens did not come up with its turns");
      if (!(await present(".footprint"))) await tap(".panel-toggle");
      if (!(await until(() => present(".footprint"), 5))) throw new Error("the rail did not open before full screen");
      const before = await navBoxes();
      const state = await evaluate(`(() => {
        const log = document.querySelector(".lens-pane:not([hidden]) .chat-log");
        if (!log) return null;
        log.scrollTop = Math.max(0, (log.scrollHeight - log.clientHeight) / 2);
        return { scroll: log.scrollTop, side: document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0, rail: document.querySelector(".footprint")?.getBoundingClientRect().width ?? 0, query: location.search, lens: document.getElementById("lens-tab-chat")?.getAttribute("aria-selected") };
      })()`);
      if (!state) throw new Error("no chat log to record before full screen");
      fullLeaveState = { before, state };
      await palette("full");
      if (!(await until(inFull, 4))) throw new Error("full screen did not open");
      await sleep(350);
      check(await present(".tabstrip .full-tools .full-leave"), "in full screen the tab strip has no Leave button");
      check(await evaluate(`document.querySelector(".tabstrip .tabs-tools")?.firstElementChild?.classList.contains("full-tools") === true`), "in full screen the strip's tools do not lead with full screen's controls");
      check(await present(".tabstrip .full-tools .full-needs"), "in full screen the strip's tools have no count of the other agents");
      check(await present(".tabstrip .lens-switch"), "in full screen at a desk the lens switch is gone");
      check(await evaluate(`(() => { const el = document.querySelector(".panel-toggle"); return !el || getComputedStyle(el).display === "none" || el.getBoundingClientRect().width === 0; })()`), "in full screen the panel toggle (the header's) shows");
      check(await evaluate(`(() => { const el = document.querySelector(".footprint"); return !el || getComputedStyle(el).display === "none"; })()`), "the opened rail is not hidden in full screen");
      const after = await navBoxes();
      check(after.view && before.view && Math.abs(after.view[2] - before.view[2]) <= 1, `full screen moved the right group's edge: ${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      check(await evaluate(`document.querySelector(".tabstrip .full-tools").getBoundingClientRect().right <= document.querySelector(".tabstrip .lens-switch").getBoundingClientRect().left + 1`), "full screen's controls overlap or follow the lens switch");
      const nowState = await evaluate(`({ query: location.search, lens: document.getElementById("lens-tab-chat")?.getAttribute("aria-selected") })`);
      check(nowState.query === state.query && nowState.lens === state.lens, `entering full screen moved the address or the lens: ${JSON.stringify(state)} → ${JSON.stringify(nowState)}`);
    },
    expect: [".tabstrip .lens-switch", ".app.is-full", ".tabstrip .full-tools .full-leave"],
    close: async () => {
      await tap(".tabstrip .full-tools .full-leave");
      if (!(await until(async () => !(await inFull()), 4))) failed("the Leave button did not leave full screen");
      await sleep(300);
      if (fullLeaveState) {
        const { state } = fullLeaveState;
        const back = await evaluate(`(() => {
          const log = document.querySelector(".lens-pane:not([hidden]) .chat-log");
          return { scroll: log?.scrollTop ?? -1, side: document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0, rail: document.querySelector(".footprint")?.getBoundingClientRect().width ?? 0, query: location.search, lens: document.getElementById("lens-tab-chat")?.getAttribute("aria-selected") };
        })()`);
        check(back.side === state.side && back.rail === state.rail, `leaving full screen moved the sidebar or the rail: ${JSON.stringify(state)} → ${JSON.stringify(back)}`);
        check(back.query === state.query && back.lens === state.lens, `leaving full screen moved the address or the lens: ${JSON.stringify(state)} → ${JSON.stringify(back)}`);
        check(Math.abs(back.scroll - state.scroll) <= 2, `leaving full screen moved the chat's scroll from ${state.scroll} to ${back.scroll}`);
      }
      fullLeaveState = null;
      timelineChat = false;
      await sleep(250);
      if (await present('.panel-toggle[aria-pressed="true"]')) await tap(".panel-toggle");
      if (!(await until(async () => !(await present(".footprint")), 4))) failed("the Files button did not close the rail after full screen");
      await onLens("terminal");
    },
  });

  // the chord from the terminal: it enters and leaves full screen without one byte reaching the terminal, the focus stays
  let keyTerminalBefore = "";
  await screen("nav-full-key-terminal", {
    open: async () => {
      await onAgents();
      await onLens("terminal");
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 10))) throw new Error("the terminal lens did not come up");
      await tap(".lens-pane:not([hidden]) .xterm .xterm-screen");
      await evaluate(`document.querySelector(".lens-pane:not([hidden]) .xterm-helper-textarea")?.focus()`);
      if (!(await until(() => evaluate(`document.activeElement?.closest?.(".xterm") !== null`), 3))) throw new Error("the terminal did not take the focus");
      const text = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .xterm-rows")?.textContent ?? ""`);
      // the shell's own prompt may still be arriving: read once it has held still for two looks
      let before = await text();
      for (let steady = 0, i = 0; steady < 2 && i < 20; i++) {
        await sleep(250);
        const next = await text();
        steady = next === before && next.trim() !== "" ? steady + 1 : 0;
        before = next;
      }
      keyTerminalBefore = before;
      await fullChord();
      if (!(await until(inFull, 4))) throw new Error("the chord did not enter full screen from the terminal");
      check(await evaluate(`document.activeElement?.closest?.(".xterm") !== null`), "entering full screen from the terminal moved the focus out of it");
    },
    expect: [".app.is-full"],
    close: async () => {
      await fullChord();
      if (!(await until(async () => !(await inFull()), 4))) failed("the chord did not leave full screen from the terminal");
      // full screen taller than the pane showed other scrollback rows of its own: read the terminal once it is back the
      // size it was, where a bare Enter from the chord would leave a new prompt line in the scrollback
      const text = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .xterm-rows")?.textContent ?? ""`);
      let now = await text();
      for (let steady = 0, i = 0; steady < 2 && i < 12; i++) {
        await sleep(250);
        const next = await text();
        steady = next === now ? steady + 1 : 0;
        now = next;
      }
      check(now === keyTerminalBefore, "the full-screen chord typed into the terminal");
      keyTerminalBefore = "";
    },
  });

  // the chord from the composer: enters and leaves with the draft untouched and nothing sent
  await screen("nav-full-key-composer", {
    open: async () => {
      await onAgents();
      await onLens("chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .composer textarea"), 10))) throw new Error("the chat composer did not come up");
      await evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.focus()`);
      await send("Input.insertText", { text: "draft-59" });
      const draft = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.value ?? null`);
      if (!(await until(async () => (await draft()) === "draft-59", 3))) throw new Error("the draft did not reach the composer");
      await fullChord();
      if (!(await until(inFull, 4))) throw new Error("the chord did not enter full screen from the composer");
      check((await draft()) === "draft-59", `entering full screen from the composer changed the draft to ${JSON.stringify(await draft())}`);
    },
    expect: [".app.is-full", ".lens-pane:not([hidden]) .composer textarea"],
    close: async () => {
      await fullChord();
      if (!(await until(async () => !(await inFull()), 4))) failed("the chord did not leave full screen from the composer");
      await sleep(200);
      const draft = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.value ?? null`);
      check((await draft()) === "draft-59", `leaving full screen from the composer changed the draft to ${JSON.stringify(await draft())}`);
      check(await present(".lens-pane:not([hidden]) .composer"), "leaving full screen from the composer lost the composer");
      await evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.select()`);
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      if (!(await until(async () => (await draft()) === "", 3))) failed(`the composer's draft was not cleared: ${JSON.stringify(await draft())}`);
    },
  });

  // Esc with a nested menu or the keyboard sheet open: the overlay closes, full screen stays; a second Esc leaves
  await screen("nav-full-esc-nested", {
    open: async () => {
      await onAgents();
      await palette("full");
      if (!(await until(inFull, 4))) throw new Error("full screen did not open");
      await tap(".tabstrip .view-btn");
      if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("the View menu did not open in full screen");
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".menu .menu-item")), 3))) throw new Error("Esc did not close the View menu");
      check(await inFull(), "Esc that closed the View menu also left full screen");
      await evaluate(`document.activeElement?.blur?.()`);
      await key("?", "Slash", 8);
      if (!(await until(() => present(".keys-dialog .keys-row"), 4))) throw new Error("? did not open the keyboard sheet in full screen");
      check(
        await evaluate(`[...document.querySelectorAll(".keys-dialog .keys-row")].some((row) => {
          const caps = row.querySelector(".keys-caps")?.textContent?.replace(/\\s+/g, "") ?? "";
          return caps === (${JSON.stringify(mac)} ? "⌘⇧↵" : "Ctrl⇧↵") && row.textContent.includes(${JSON.stringify(pass.lang === "ru" ? "на весь экран" : "full screen: the lens alone")});
        })`),
        "the keyboard sheet does not list the full-screen chord",
      );
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".modal")), 3))) throw new Error("Esc did not close the keyboard sheet");
      check(await inFull(), "Esc that closed the keyboard sheet also left full screen");
    },
    expect: [".app.is-full"],
    close: async () => {
      await evaluate(`document.activeElement?.blur?.()`);
      await key("Escape", "Escape");
      if (!(await until(async () => !(await inFull()), 4))) failed("a second Esc did not leave full screen");
      await sleep(200);
    },
  });

  // a third agent starts asking while in full screen: the count and its live region move, the pane, lens and focus stay,
  // and nothing is written to the server; pressing the count opens the next agent that needs the person
  await screen("nav-full-attention", {
    open: async () => {
      await onAgents();
      await palette("full");
      if (!(await until(inFull, 4))) throw new Error("full screen did not open");
      if (!(await until(() => evaluate(`document.querySelector(".tabstrip .full-needs-count")?.textContent === "2"`), 4))) throw new Error(`the indicator does not count the two other agents that need the person: ${await evaluate(`document.querySelector(".tabstrip .full-needs-count")?.textContent`)}`);
      await mark(`document.querySelector(".tabstrip .tab.on .tab-main")`, "attention-focus");
      await evaluate(`document.querySelector('[data-e2e="attention-focus"]')?.focus()`);
      if (!(await until(() => evaluate(`document.activeElement?.getAttribute("data-e2e") === "attention-focus"`), 3))) throw new Error("the tab did not take the focus");
      const state = await evaluate(`({ query: location.search, lens: [...document.querySelectorAll(".lens-switch [role=tab][aria-selected=true]")].map((el) => el.id).join(" ") })`);
      writeWatch.armed = true;
      writeWatch.count = 0;
      const saved = DRESS[paneN];
      DRESS[paneN] = { agent: "claude", status: "input", title: "Review the migration", radar: { state: "blocked", since: Date.now() - 30e3, last_active: Date.now() - 30e3 } };
      try {
        await rosterMute();
        if (!(await until(() => evaluate(`document.querySelector(".tabstrip .full-needs-count")?.textContent === "3"`), 10))) throw new Error("the indicator did not count the newly asking agent");
        writeWatch.armed = false;
        check((await evaluate(`document.querySelector(".tabstrip .full-needs")?.classList.contains("is-vacant")`)) === false, "with three other agents needing the person the indicator reads vacant");
        check((await evaluate(`document.querySelector(".tabstrip .full-tools .sr-only[role=status]")?.textContent ?? ""`)) === (pass.lang === "ru" ? "Ещё 3 агента ждут вас" : "3 other agents need you"), `the live region says ${JSON.stringify(await evaluate(`document.querySelector(".tabstrip .full-tools .sr-only[role=status]")?.textContent ?? ""`))}`);
        const now = await evaluate(`({ query: location.search, lens: [...document.querySelectorAll(".lens-switch [role=tab][aria-selected=true]")].map((el) => el.id).join(" "), focus: document.activeElement?.getAttribute("data-e2e") ?? null })`);
        check(now.query === state.query && now.lens === state.lens, `a second agent asking changed the pane or the lens: ${JSON.stringify(state)} → ${JSON.stringify(now)}`);
        check(now.focus === "attention-focus", `a second agent asking moved the focus to ${JSON.stringify(now.focus)}`);
        check(writeWatch.count === 0, `a second agent asking sent ${writeWatch.count} write(s) to the server`);
      } finally {
        writeWatch.armed = false;
        DRESS[paneN] = saved;
      }
    },
    expect: [".app.is-full", ".tabstrip .full-needs:not(.is-vacant) .full-needs-count"],
    close: async () => {
      await tap(".tabstrip .full-tools .full-needs");
      if (!(await until(() => evaluate(`location.search.includes(${JSON.stringify(`pane=${encodeURIComponent(paneA2)}`)})`), 5))) failed(`pressing the indicator did not open the next agent that needs the person: ${await evaluate("location.search")}`);
      check(await inFull(), "pressing the indicator left full screen");
      await rosterUnmute();
      await sleep(500);
      await until(() => evaluate(`document.title.startsWith("(2) ")`), 20);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the attention screen");
      await sleep(300);
    },
  });

  // the pane on screen goes while in full screen: the fallback pane keeps full screen and its Leave button, and Esc leaves
  await screen("nav-full-gone", {
    open: async () => {
      await onAgents();
      await palette("full");
      if (!(await until(inFull, 4))) throw new Error("full screen did not open");
      if (!(await until(() => present(".tabstrip .full-tools .full-leave"), 4))) throw new Error("no Leave button in the tab strip");
      dressGone = paneA1;
      await rosterMute();
      if (!(await until(() => evaluate(`!location.search.includes(${JSON.stringify(`pane=${encodeURIComponent(paneA1)}`)}) && location.search.includes("pane=")`), 10))) throw new Error(`the pane on screen going picked no fallback pane: ${await evaluate("location.search")}`);
      await sleep(350);
      check(await inFull(), "the pane on screen going left full screen");
      check(await present(".pane-area .pane-body"), "the pane on screen going blanked the pane area");
      check(await evaluate(`!!document.querySelector(".tabstrip .full-tools .full-leave") || !!document.querySelector(".full-row .full-leave")`), "the fallback pane has no Leave button");
    },
    expect: [".app.is-full"],
    close: async () => {
      await evaluate(`document.activeElement?.blur?.()`);
      await key("Escape", "Escape");
      if (!(await until(async () => !(await inFull()), 4))) failed("Esc did not leave full screen after the pane went");
      dressGone = "";
      await rosterUnmute();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the gone-pane screen");
      await sleep(300);
    },
  });

  // nobody else needs the person in full screen: the indicator keeps its room unseen and inert, and the live region is quiet
  let quietSaved = null;
  await screen("nav-full-quiet", {
    open: async () => {
      quietSaved = { A2: DRESS[paneA2], B: DRESS[paneB] };
      DRESS[paneA2] = { ...DRESS[paneA2], status: "run", radar: { state: "working", since: now - 2 * 60e3, last_active: now - 30e3 } };
      DRESS[paneB] = { ...DRESS[paneB], status: "run", radar: { state: "working", since: now - 2 * 60e3, last_active: now - 30e3 } };
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) throw new Error("the Agents page did not come up for the quiet screen");
      if (!(await until(() => evaluate(`document.title === "remuda"`), 10))) throw new Error(`putting every need to rest did not reach the roster: ${await evaluate("document.title")}`);
      await palette("full");
      if (!(await until(inFull, 4))) throw new Error("full screen did not open");
      if (!(await until(() => evaluate(`!!document.querySelector(".tabstrip .full-tools .full-needs")`), 4))) throw new Error("no indicator in full screen");
      check(await evaluate(`(() => { const el = document.querySelector(".tabstrip .full-tools .full-needs"); if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return el.classList.contains("is-vacant") && r.width > 0 && s.visibility === "hidden" && el.getAttribute("tabindex") === "-1" && el.hasAttribute("inert") && el.getAttribute("aria-hidden") === "true"; })()`), "with nobody else needing the person the indicator does not keep its room unseen, inert and unfocusable");
      check((await evaluate(`document.querySelector(".tabstrip .full-tools .sr-only[role=status]")?.textContent ?? ""`)) === "", "with nobody else needing the person the live region still says something");
    },
    expect: [".app.is-full", ".tabstrip .full-tools .full-leave"],
    close: async () => {
      await fullChord();
      if (!(await until(async () => !(await inFull()), 4))) failed("the chord did not leave full screen from the quiet screen");
      if (quietSaved) {
        DRESS[paneA2] = quietSaved.A2;
        DRESS[paneB] = quietSaved.B;
        quietSaved = null;
      }
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back after the quiet screen");
      await until(() => evaluate(`document.title.startsWith("(2) ")`), 10);
      await sleep(300);
    },
  });

  // crossing 768 px and 920 px in full screen: full screen stays, a Leave button stays reachable at every width, no lens remounts
  await screen("nav-full-resize", {
    open: async () => {
      await onAgents();
      if (!(await until(() => present(".lens-pane:not([hidden])"), 8))) throw new Error("no lens came up before full screen");
      if (!(await stampPane("full-resize"))) throw new Error("no lens on screen to stamp");
      await palette("full");
      if (!(await until(inFull, 4))) throw new Error("full screen did not open");
      check(await present(".tabstrip .full-tools .full-leave"), "no Leave button in the tab strip at 1440 px in full screen");
      const at = async (width, height, mobile = false) => {
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
        await sleep(400);
      };
      await at(390, 844, true);
      check(await present(".full-row .full-leave"), "in full screen at 390 px the row has no Leave button");
      check((await count(".tabstrip")) === 0, "in full screen at 390 px the tab strip is still drawn");
      check(await inFull(), "crossing to 390 px left full screen");
      check(await paneShown("full-resize"), "crossing to 390 px in full screen remounted the lens on screen");
      await at(900, 720);
      check(await present(".tabstrip .full-tools .full-leave"), "in full screen at 900 px the tab strip has no Leave button");
      check((await count(".full-row")) === 0, "in full screen at 900 px the compact row is drawn");
      check(await inFull(), "crossing to 900 px left full screen");
      check(await paneShown("full-resize"), "crossing to 900 px in full screen remounted the lens on screen");
      await at(1440, 900);
      check(await present(".tabstrip .full-tools .full-leave"), "back at 1440 px the tab strip has no Leave button");
      check(await paneShown("full-resize"), "back at 1440 px the lens on screen was remounted");
    },
    expect: [".app.is-full"],
    close: async () => {
      await fullChord();
      if (!(await until(async () => !(await inFull()), 4))) failed("the chord did not leave full screen after the resize");
      await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
    },
  });

  // while screen sharing hides the folder, the header names no branch
  await screen("nav-sharing", {
    open: async () => {
      await onAgents();
      if (!(await present(".topbar .title-branch-name"))) throw new Error("the header names no branch before sharing");
      await setPref("sharing", { on: true, all: true, folders: [], machines: [] });
      if (!(await until(async () => (await count(".topbar .title-branch")) === 0, 4))) failed("while sharing hides the folder, the header still shows a branch");
    },
    expect: [".sharing-chip"],
    close: async () => {
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      await sleep(250);
      if (!(await until(() => present(".topbar .title-branch-name"), 4))) failed("the branch did not come back once sharing ended");
    },
  });

  // a deep link picks the lens in the tabs row; stepping back closes the file viewer and leaves the rail and the lens
  await screen("nav-link", {
    open: async () => {
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=git` });
      if (!(await until(() => present(".pane-area .tab"), 15))) throw new Error("the deep link did not come up");
      if (!(await until(() => present(".tabstrip .lens-switch"), 5))) failed("the deep link came up without the lens switch in the tab strip");
      check(await evaluate(`document.getElementById("lens-tab-git")?.getAttribute("aria-selected") === "true" && document.querySelectorAll(".tabstrip #lens-tab-git").length === 1`), "the deep link ?lens=git does not select the Git lens in the tab strip");
      if (!(await until(() => present("#lens-panel-git"), 6))) failed("the deep link ?lens=git shows no Git panel");
      await tap(".panel-toggle");
      if (!(await until(() => present(".footprint"), 5))) throw new Error("the Files button opened no rail");
      if (!(await stampPane("git"))) throw new Error("no lens on screen to stamp");
      await tap(".footprint .footprint-tabs [data-tab=\"project\"]");
      if (!(await until(() => evaluate(`!!(${treeRow("README.md")})`), 10))) throw new Error("the Project tab lists no README.md");
      await tap(await mark(`${treeRow("README.md")}?.querySelector('.tree-open')`, "tree-readme"));
      if (!(await until(() => present(".fv"), 6))) throw new Error("the file viewer did not open from the rail");
      await evaluate("history.back()");
      if (!(await until(async () => !(await present(".fv")), 6))) failed("history back did not close the file viewer");
      await sleep(300);
      check(await present(".footprint"), "history back closed the files rail");
      check(await paneShown("git"), "history back remounted the lens on screen");
      check(await evaluate(`document.getElementById("lens-tab-git")?.getAttribute("aria-selected") === "true"`), "history back moved the lens from Git");
    },
    expect: [".tabstrip .lens-switch", ".footprint"],
    close: async () => {
      if (await present('.panel-toggle[aria-pressed="true"]')) await tap(".panel-toggle");
      await sleep(250);
      await palette("lens:terminal");
    },
  });

  // a transcript on its own: no tab strip, no lens switch, no Files button, the header says transcript
  await screen("nav-transcript", {
    open: async () => {
      viewerChat = true;
      await palette("lens:chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .tool-fold > summary"), 10))) throw new Error("the chat lens lists no settled calls to unfold");
      // every run of settled calls may hide its own rows: the Agent call stands in one of them
      await evaluate(`[...document.querySelectorAll(".lens-pane:not([hidden]) .tool-fold:not([open]) > summary")].forEach((s) => s.click())`);
      if (!(await until(() => present(".subagent-open"), 4))) throw new Error("the chat lens lists no subagent to open");
      await evaluate(`document.querySelector(".subagent-open")?.scrollIntoView({ block: "center" })`);
      await sleep(250);
      await tap(".subagent-open");
      if (!(await until(() => present(".viewer-bar"), 6))) throw new Error("opening the subagent showed no transcript");
      check((await count(".tabstrip")) === 0, "a transcript on its own still draws the tab strip");
      check((await count(".lens-switch")) === 0, "a transcript on its own draws a lens switch");
      check((await count(".panel-toggle")) === 0, "a transcript on its own draws a Files button");
      check(await evaluate(`document.querySelector(".topbar .title-agent")?.textContent?.includes("transcript") === true || document.querySelector(".topbar .title-agent")?.textContent?.includes("расшифровк") === true`), "the header does not name a transcript");
      // REM-61: the transcript has the inspector with its one Prompts tab, inside the viewer's pane body
      await palette("prompts-viewer");
      if (!(await until(() => present(pass.phone ? ".modal.inspector-sheet .footprint" : ".viewer-bar + .pane-body > .footprint"), 6))) throw new Error("the transcript's Prompts opened no inspector");
      check(await evaluate(`!!document.querySelector('.footprint [data-tab="prompts"]') && !document.querySelector('.footprint [data-tab="agent"]')`), "the transcript's inspector offers more than its one Prompts tab");
      // the sharing veil covers the transcript's pane body: the inspector is not rendered and no sheet shows
      await setPref("sharing", { on: true, all: true, folders: [], machines: [] });
      if (!(await until(() => present(".sharing-veil"), 6))) failed("sharing drew no veil over the transcript");
      check((await count(".footprint")) === 0, "the transcript's inspector shows while the sharing veil covers it");
      check((await count(".modal.inspector-sheet")) === 0, "the transcript's sheet shows while the sharing veil covers it");
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      if (!(await until(async () => !(await present(".sharing-veil")), 6))) failed("turning sharing off left the transcript's veil");
      await sleep(300);
      if (!pass.phone) {
        if (!(await until(() => present(".viewer-bar + .pane-body > .footprint"), 4))) failed("the transcript's inspector did not come back with sharing off");
        await tap(".footprint-close");
        if (!(await until(async () => !(await present(".footprint")), 4))) failed("the transcript inspector's × did not close it");
        check(await evaluate(`document.activeElement?.matches?.(".viewer-bar .view-btn") === true`), `the transcript inspector's × left the focus on ${await evaluate("document.activeElement?.className || document.activeElement?.tagName")}, not the viewer bar's View button`);
      } else check((await count(".modal.inspector-sheet")) === 0, "the transcript's sheet came back once sharing went");
    },
    expect: [".viewer-bar"],
    close: async () => {
      const dismiss = pass.lang === "ru" ? "Скрыть" : "Dismiss";
      await evaluate(`document.querySelector('.viewer-bar button[aria-label="${dismiss}"]')?.click()`);
      viewerChat = false;
      await sleep(300);
      if (await present(".viewer-bar")) failed("Dismiss did not close the transcript");
      await palette("lens:terminal");
    },
  });

  // the last desk pass also follows a viewer link: the lens switch of a desk, Changes disabled, Files still toggles the rail
  if (pass === PASSES.filter((p) => !p.phone).at(-1)) {
    let viewerKey = "";
    await screen("nav-viewer", {
      open: async () => {
        const madeKey = await api("POST", "/api/viewer-keys", { name: "e2e nav" });
        viewerKey = madeKey.id;
        await send("Network.enable").catch(() => {});
        await send("Network.clearBrowserCookies");
        await send("Page.navigate", { url: madeKey.link });
        if (!(await until(() => present(".topbar"), 15))) throw new Error("the viewer link did not sign in");
        await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
        if (!(await until(() => present(".pane-area .tab"), 15))) throw new Error("the viewer's Agents page did not come up");
        if (!(await until(() => present(".tabstrip .lens-switch"), 5))) failed("a viewer link draws no lens switch in the tab strip");
        if (!(await until(() => present(".topbar .viewonly-badge"), 6))) failed("the viewer link did not read as viewing only");
        check(await evaluate(`document.getElementById("lens-tab-changes")?.disabled === true`), "a viewer link's Changes lens is not disabled");
        if (!(await stampPane("viewer"))) throw new Error("no lens on screen to stamp");
        await tap(".panel-toggle");
        if (!(await until(() => present(".footprint"), 5))) failed("a viewer link's Files button opened no rail");
        check(await paneShown("viewer"), "a viewer link's Files button remounted the lens");
        await tap(".panel-toggle");
        if (!(await until(async () => !(await present(".footprint")), 4))) failed("a viewer link's Files button did not close the rail");
        // a viewer's Settings lists this device's sections alone, and the search finds none of the cockpit's
        await palette("usage");
        if (!(await until(() => present(".settings-dialog .settings-nav"), 6))) failed("a viewer's palette row for Usage opens no Settings");
        check((await count(".settings-nav-group")) === 1, "a viewer's Settings does not list its one group");
        check((await count('.settings-nav [role="tab"]')) === 3, "a viewer's Settings does not list the three device sections");
        check(await evaluate(`[...document.querySelectorAll('.settings-nav [role="tab"]')].every((tab) => ["look", "sidebar", "general"].includes(tab.dataset.section))`), "a viewer's Settings lists a section beyond this device's");
        await tap(".settings-find");
        await send("Input.insertText", { text: "backups" });
        if (!(await until(() => present(".settings-results-empty"), 3))) failed("a viewer's Settings does not say that no setting matches");
        check((await count(".settings-hit")) === 0, "a viewer's search lists a cockpit setting");
        await closeAll();
        // REM-60: a viewer sees the queue's reasons and opens a waiting row with nothing typed
        await sidebarOpen();
        if (!(await until(() => present(".needs-you .inbox-row .inbox-reason"), 6))) failed("a viewer link's Needs you row names no reason");
        const viewerReason = pass.lang === "ru" ? "Разрешение" : "Permission";
        check(await evaluate(`[...document.querySelectorAll(".needs-you .inbox-row .inbox-reason")].some((el) => el.textContent === ${JSON.stringify(viewerReason)})`), "a viewer link's Needs you row does not say its reason");
        await installInputRecorder();
        const viewerBefore = await evaluate(`new URLSearchParams(location.search).get("pane") ?? ""`);
        await tap(".needs-you .inbox-row");
        if (!(await until(async () => (await evaluate(`new URLSearchParams(location.search).get("pane") ?? ""`)) !== viewerBefore, 5))) failed("a viewer link's Needs you row did not open its pane");
        const viewedSent = await restoreInputRecorder();
        check(viewedSent.length === 0, `a viewer link's queue sent input: ${viewedSent.join("; ")}`);
        // a viewer's activity inbox has no way to mark anything read
        FEED.entries = [{ id: FEED.id - 5, at: iso(Date.now() - 60e3), kind: "done", machine: "local", pane: paneA1, title: "app finished", unread: true }];
        await palette("activity");
        if (!(await until(() => present(".activity-row"), 6))) throw new Error("the viewer's activity inbox lists no entry");
        check((await count(".activity-dialog .activity-mark")) === 0, "a viewer link's activity rows offer Mark as read");
        check((await count(".activity-dialog .modal-head-controls .btn")) === 0, "a viewer link's activity head draws Mark all as read");
        await closeAll();
        FEED.entries = [];
      },
      expect: [".topbar .viewonly-badge", ".tabstrip .lens-switch", ".panel-toggle"],
      close: async () => {
        await restoreInputRecorder();
        if (viewerKey) await api("DELETE", `/api/viewer-keys/${encodeURIComponent(viewerKey)}`).catch(() => {});
        await evaluate(`localStorage.setItem("remuda.footprint", "false")`).catch(() => {});
        await send("Network.clearBrowserCookies").catch(() => {});
        await send("Page.navigate", { url: `${base}/?token=${encodeURIComponent(token)}&machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
        if (!(await until(async () => !(await evaluate("location.search")).includes("token=") && (await present(".topbar")), 15))) failed("the person's own sign-in did not come back after the viewer link");
      },
    });
  }
}


// layoutTransitions checks the desk's side of the compact layout: 768 px compact, 769 px not, and by 920/921 the rail
// moves from the foot to the left edge with the tab strip shown throughout
async function layoutTransitions() {
  await screen("layout-transitions", {
    open: async () => {
      const at = async (w, h, compact) => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        await fitCheck(w);
        const seen = await evaluate(`({ picker: !!document.querySelector(".agent-picker"), strip: !!document.querySelector(".tabstrip"), tools: !!document.querySelector(".tools-btn") })`);
        check(seen.picker === compact && seen.strip === !compact && seen.tools === compact, `at ${w}×${h} the layout is ${JSON.stringify(seen)}`);
      };
      await at(768, 900, true);
      await at(769, 900, false);
      const railAt = async (w) => {
        await send("Emulation.setDeviceMetricsOverride", { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        return evaluate(`(() => { const r = document.querySelector(".rail").getBoundingClientRect(); return { bottom: r.top > innerHeight / 2, left: r.right < innerWidth / 2 }; })()`);
      };
      const at920 = await railAt(920);
      check(at920.bottom && !at920.left, `at 920 px the rail is ${JSON.stringify(at920)}, not along the bottom`);
      await fitCheck(920);
      const at921 = await railAt(921);
      check(at921.left && !at921.bottom, `at 921 px the rail is ${JSON.stringify(at921)}, not down the left`);
      await fitCheck(921);
      // back to the pass's own screen before the shared checks: the status bar at 921 px is the desk's existing layout
      await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
    },
    expect: [".tabstrip"],
    close: async () => {},
  });
  await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
}

// REDUCED_MOTION_QUERY is the OS setting that stills motion (web/src/lib/media.ts)
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
// workingMarks reads the braille mark of every working agent shape in the sidebar
const workingMarks = () => evaluate(`[...document.querySelectorAll(".agent-shape.is-working")].map((el) => el.textContent.trim())`);
// runningAnimations names every Web Animation the page still runs for real: a loop or one with a duration above the
// reduced-motion rule's 0.01 ms (a 0.01 ms transition the browser's touch release has only just queued is not motion)
const runningAnimations = () =>
  evaluate(`document.getAnimations().filter((a) => a.playState === "running").flatMap((a) => {
    const timing = a.effect?.getComputedTiming?.();
    const duration = typeof timing?.duration === "number" ? timing.duration : 0;
    if (duration <= 0.02 && timing?.iterations !== Infinity) return [];
    const kind = a.animationName ? "animation " + a.animationName : a.transitionProperty ? "transition " + a.transitionProperty : a.constructor.name;
    const target = a.effect?.target;
    const cls = typeof target?.className === "string" ? target.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
    return [kind + " (" + (timing?.iterations === Infinity ? "infinite" : duration + " ms") + ") on " + (target ? target.tagName.toLowerCase() + (cls ? "." + cls : "") : "?")];
  })`);
// motionScreens holds the page under reduced motion: the working marks still, no animation running in the drawer, a
// menu or a dialog, and the marks turning again once motion is allowed
async function motionScreens() {
  const reduced = () => evaluate(`matchMedia(${JSON.stringify(REDUCED_MOTION_QUERY)}).matches`);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await until(reduced, 2);
  try {
    await screen("reduced-motion-still", {
      open: async () => {
        if (pass.phone) await sidebarOpen();
        const found = await workingMarks();
        if (!found.length) throw new Error("no working agent is marked in the sidebar");
        const stilled = await until(async () => {
          const marks = await workingMarks();
          return marks.length > 0 && marks.every((mark) => mark === "⣷");
        }, 2);
        if (!stilled) failed(`a working agent shows ${(await workingMarks()).join(" ")} under reduced motion, not ⣷`);
        const before = await workingMarks();
        await sleep(600);
        const after = await workingMarks();
        if (after.join("") !== before.join("")) failed(`the working mark changes under reduced motion: ${before.join(" ")} → ${after.join(" ")}`);
        for (const one of await runningAnimations()) failed(`an animation still runs under reduced motion: ${one}`);
      },
    });
    await screen("reduced-motion-menu", {
      open: async () => {
        await tap(pass.phone ? ".tools-btn" : ".view-btn");
        if (!(await until(() => present(".menu"), 4))) throw new Error("the View menu did not open under reduced motion");
        await sleep(150);
        for (const one of await runningAnimations()) failed(`an animation still runs under reduced motion: ${one}`);
      },
      expect: [".menu"],
    });
    await screen("reduced-motion-dialog", {
      open: async () => {
        await palette("note");
        if (!(await until(() => present(".modal"), 4))) throw new Error("the note dialog did not open under reduced motion");
        await sleep(150);
        for (const one of await runningAnimations()) failed(`an animation still runs under reduced motion: ${one}`);
      },
      expect: [".modal"],
    });
  } finally {
    await send("Emulation.setEmulatedMedia", { features: [] });
  }
  await until(async () => !(await reduced()), 2);
  where = `${pass.name} › motion-back`;
  const before = await workingMarks();
  if (!before.length) failed("no working agent is marked once reduced motion is off");
  else if (!(await until(async () => (await workingMarks()).join("") !== before.join(""), 0.6))) failed(`the working mark stays still once reduced motion is off: ${before.join(" ")}`);
}

async function runPass() {
  await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: pass.phone });
  await send("Emulation.setTouchEmulationEnabled", { enabled: pass.phone, maxTouchPoints: pass.phone ? 5 : 0 });
  fakeOpinionState = null;
  const prefs = { lang: pass.lang, footprint: false, ...pass.look };
  await evaluate(`(() => { localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(prefs)})) localStorage.setItem("remuda." + k, JSON.stringify(v)); })()`);
  await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
  if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come up");
  const spoken = await evaluate("document.documentElement.lang");
  if (spoken !== pass.lang) failed(`the page speaks ${spoken}, not ${pass.lang}`);
  const worn = await evaluate(`document.documentElement.dataset.flavor + " " + document.documentElement.dataset.theme`);
  const asked = `${pass.look["theme.dark"] ?? pass.look["theme.light"]} ${pass.look.theme}`;
  if (worn !== asked) failed(`the page wears ${worn}, not ${asked}`);
  const dressed = await evaluate(`(document.documentElement.dataset.text ?? "normal") + " " + (document.documentElement.dataset.density ?? "comfortable")`);
  const dressAsked = `${pass.look["text.size"] ?? "normal"} ${pass.look.density ?? "comfortable"}`;
  if (dressed !== dressAsked) failed(`the page is dressed ${dressed}, not ${dressAsked}`);
  const sizes = await evaluate(`(() => {
    const probe = document.createElement("div");
    const turn = document.createElement("div");
    turn.className = "turn";
    const md = document.createElement("div");
    md.className = "md";
    md.textContent = "x";
    turn.append(md);
    const btn = document.createElement("button");
    btn.className = "btn";
    btn.textContent = "x";
    probe.append(turn, btn);
    document.body.append(probe);
    const read = parseFloat(getComputedStyle(btn).fontSize) + " " + parseFloat(getComputedStyle(md).fontSize);
    probe.remove();
    return read;
  })()`);
  const scale = { small: 0.92, normal: 1, large: 1.1, larger: 1.2 }[pass.look["text.size"] ?? "normal"];
  const [buttonSize, chatSize] = sizes.split(" ").map(Number);
  const chatWant = (pass.phone ? 16 : 15) * scale;
  if (Math.abs(buttonSize - 14 * scale) > 0.1) failed(`a button's text is ${buttonSize} px, not ${14 * scale}`);
  if (Math.abs(chatSize - chatWant) > 0.1) failed(`the chat's text is ${chatSize} px, not ${chatWant}`);
  if ((await evaluate(`matchMedia("(pointer: coarse)").matches`)) !== pass.phone) failed(`the browser does not take itself for a ${pass.phone ? "phone" : "desk"}: (pointer: coarse) says otherwise`);
  where = pass.name;
  if (pass.phone) await phoneFitScreens();
  await workspaceNavScreens();
  await motionScreens();

  // the card Claude's plan limit holds is offered on Codex in the corner, once: dismissed, it stays gone on this device
  await screen("plan-offer-toast", {
    open: async () => {
      if (!(await until(() => present('[data-toast^="plan-offer-"] .btn.primary'), 10))) failed("no toast offers the held card on the other vendor");
      check(await evaluate(`/Codex/.test(document.querySelector('[data-toast^="plan-offer-"] .btn.primary')?.textContent ?? "")`), "the offer's button does not name Codex");
    },
    expect: ['[data-toast^="plan-offer-"]'],
    close: async () => {
      await tap('[data-toast^="plan-offer-"] .icon-btn');
      if (!(await until(async () => !(await present('[data-toast^="plan-offer-"]')), 3))) failed("the offer's toast stays once dismissed");
    },
  });
  await usageSummaryScreens();
  await activityScreens();
  // sidebarReadChecks (REM-69) checks what the sidebar really draws on the fixture: the known command in code type on
  // its own line, whole, at the full width of the row's text; the selected agent's title whole in its two lines at its
  // 12 px size; the card's first line free of counters, age and the fresh badge, the badge first in the second line's
  // tail in the metadata ink; the open folder head free of counts; one machine's Needs-you row naming no machine
  const sidebarReadChecks = async (label, { singleLine = true } = {}) => {
    const read = await evaluate(`(() => {
      const box = (el) => el?.getBoundingClientRect();
      const card = ${firstCardOf("app")};
      const line = card?.querySelector(".ws-line");
      const sub = card?.querySelector(".ws-sub");
      const tail = sub?.querySelector(".ws-tail");
      const badge = tail?.querySelector(".ws-badge");
      const rows = [...document.querySelectorAll(".needs-you .inbox-row")];
      const row = rows.find((el) => el.querySelector(".inbox-ask")?.textContent === "go build ./...");
      const ask = row?.querySelector(".inbox-ask");
      const why = row?.querySelector(".inbox-why");
      const text = row?.querySelector(".inbox-text");
      const reason = row?.querySelector(".inbox-reason");
      const mono = document.createElement("span");
      mono.style.fontFamily = "var(--mono)";
      const size = document.createElement("span");
      size.style.fontSize = "calc(12px * var(--text-scale))";
      document.body.append(mono, size);
      const monoFamily = getComputedStyle(mono).fontFamily;
      const wordSize = getComputedStyle(size).fontSize;
      mono.remove();
      size.remove();
      const askStyle = ask ? getComputedStyle(ask) : null;
      const selWords = document.querySelector(".ws-agent-line.on .ws-agent-words");
      const selStyle = selWords ? getComputedStyle(selWords) : null;
      const selLine = document.querySelector(".ws-agent-line.on");
      const selPin = selLine?.querySelector(":scope > .agent-pin");
      const selShape = selLine?.querySelector(":scope > .agent-shape, :scope > .needs-pill");
      const head = ${folderHead("app")};
      const age = document.querySelector(".ws-item .ws-agent-line .ws-age");
      const machineLabel = document.querySelector(".machine-label")?.textContent ?? "";
      return {
        askPresent: !!ask,
        askText: ask?.textContent ?? "",
        askCode: ask?.classList.contains("is-command") ?? false,
        askMono: !!askStyle && askStyle.fontFamily === monoFamily,
        askLines: askStyle ? Math.round(ask.clientHeight / parseFloat(askStyle.lineHeight)) : 0,
        askClipY: ask ? ask.scrollHeight - ask.clientHeight : 99,
        askClipX: ask ? ask.scrollWidth - ask.clientWidth : 99,
        askBelow: ask && why ? box(ask).top >= box(why).bottom - 1 : false,
        askWidth: ask && text && why && box(ask) && box(text) && box(why) ? { ask: box(ask).width, text: box(text).width, dx: Math.abs(box(ask).left - box(why).left) } : null,
        reason: reason?.textContent ?? "",
        head: why?.querySelector(".inbox-head")?.textContent ?? "",
        square: why?.querySelector(".agent-shape.is-asking-square")?.textContent?.trim() === "?",
        selClip: selWords ? selWords.scrollHeight - selWords.clientHeight : 99,
        selLines: selStyle ? Math.round(selWords.clientHeight / parseFloat(selStyle.lineHeight)) : 0,
        selSize: selStyle?.fontSize ?? "",
        wantSize: wordSize,
        selAge: !!selLine?.querySelector(".ws-age"),
        selInside: !!selLine && !!selPin && !!selShape && box(selPin).left >= box(selLine).left - 0.5 && box(selPin).right <= box(selLine).right + 0.5 && box(selShape).left >= box(selLine).left - 0.5 && box(selShape).right <= box(selLine).right + 0.5 && box(selPin).top >= box(selShape).bottom - 1,
        lineAge: !!line?.querySelector(".ws-age"),
        lineBadge: !!line?.querySelector(".ws-badge"),
        lineCtx: !!line?.querySelector(".radar-ctx"),
        fresh: badge?.textContent?.trim() ?? "",
        freshFirst: !!badge && tail?.firstElementChild === badge,
        subInk: sub ? getComputedStyle(sub).color : "",
        ageInk: age ? getComputedStyle(age).color : "",
        openCounts: !!head && (!!head.querySelector(".radar-mark") || !!head.querySelector(".head-summary")),
        machines: row ? rows.filter((r) => r.querySelector(".inbox-machine")).length : -1,
        aria: row?.getAttribute("aria-label") ?? "",
        machineLabel,
      };
    })()`);
    const permission = pass.lang === "ru" ? "Разрешение" : "Permission";
    check(read.askPresent && read.askText === "go build ./...", `${label}: the waiting command is not the whole “go build ./...” (${JSON.stringify(read.askText)})`);
    check(read.askCode && read.askMono, `${label}: the known command is not drawn as code`);
    check(read.askClipY <= 1 && read.askClipX <= 1, `${label}: the command is clipped (${read.askClipY} × ${read.askClipX})`);
    check(read.askLines >= 1 && read.askLines <= (singleLine ? 1 : 2), `${label}: the command takes ${read.askLines} lines`);
    check(read.askBelow, `${label}: the command does not stand on a line of its own under its reason`);
    check(!!read.askWidth && read.askWidth.dx <= 1 && read.askWidth.text > 0 && read.askWidth.ask >= read.askWidth.text - 1, `${label}: the command does not span the text column`);
    check(read.reason === permission && read.head === "Bash command" && read.square, `${label}: the row's reason, its head or its ? square is wrong (${JSON.stringify([read.reason, read.head, read.square])})`);
    // the whole title in its two lines at every pass; a phone wearing the largest text keeps the budget instead (its
    // 320 px drawer and the pin leave a long title at two lines with the end clamped)
    if (!pass.phone || (pass.look["text.size"] ?? "normal") !== "larger") check(read.selClip <= 1, `${label}: the selected agent's title is clipped (${read.selClip} px)`);
    else check(read.selLines >= 1 && read.selLines <= 2, `${label}: the selected agent's title takes ${read.selLines} lines, not its two-line budget`);
    check(read.selSize === read.wantSize && read.selSize !== "", `${label}: the selected agent's title is ${read.selSize}, not ${read.wantSize}`);
    check(!read.selAge, `${label}: the selected agent's line still draws its age`);
    check(read.selInside, `${label}: the selected agent's state mark or pin leaves its line`);
    check(read.selLines >= 1 && read.selLines <= 2, `${label}: the selected agent's title takes ${read.selLines} lines, not its two-line budget`);
    check(!read.lineAge && !read.lineBadge && !read.lineCtx, `${label}: the card's first line still shows an age, a fresh badge or a context chip`);
    check(read.fresh === "4" && read.freshFirst, `${label}: the fresh badge is not first in the second line's tail (${JSON.stringify([read.fresh, read.freshFirst])})`);
    check(read.subInk === read.ageInk && read.subInk !== "", `${label}: the card's metadata ink is ${read.subInk}, not the agent line's age ${read.ageInk}`);
    check(!read.openCounts, `${label}: an open folder head still draws its agents' counts`);
    check(read.machines === 0, `${label}: one machine's Needs-you rows name a machine`);
    check(read.machineLabel !== "" && read.aria.includes(read.machineLabel), `${label}: a row's name omits the machine (${JSON.stringify([read.machineLabel, read.aria])})`);
    // folding the folder shows its summary with the needs chip, and opening it again takes the counts away
    await tap(await mark(folderHead("app"), "app-folder-head"));
    check(await until(() => evaluate(`!!${folderHead("app")}?.querySelector(".head-summary .needs-chip")`), 3), `${label}: folding the app folder shows no needs chip`);
    await tap(await mark(folderHead("app"), "app-folder-head"));
    check(await until(() => evaluate(`!${folderHead("app")}?.querySelector(".head-summary") && !!${firstCardOf("app")}`), 3), `${label}: opening the app folder again leaves its summary or loses its cards`);
    // at a desk the pointer resting on the card shows its ⋯ and moves neither the name nor anything beside it
    if (!pass.phone) {
      const width = () => evaluate(`(() => { const n = document.querySelector('[data-e2e="app-card-main"] .ws-name'); return n ? Math.round(n.clientWidth * 10) / 10 : -1; })()`);
      await mark(`${firstCardOf("app")}?.querySelector(".ws-main")`, "app-card-main");
      const before = await width();
      await hover('[data-e2e="app-card-main"]');
      await sleep(150);
      check((await width()) === before, `${label}: hovering the card moves its name by ${(await width()) - before} px`);
      check(await evaluate(`getComputedStyle(document.querySelector('[data-e2e="app-card-main"] .ws-menu-btn')).visibility === "visible"`), `${label}: hovering the card does not show its ⋯ button`);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
      await sleep(150);
    }
  };
  // sidebarFits (REM-74) reads the sidebar as the person sees it and names what breaks its box: when it runs sideways,
  // which element is painted past it; a control whose box leaves the sidebar or whose centre the pointer cannot reach
  // (something shown over it; the scroll's sticky foot aside); and a focused control whose ring would be cut at the edge
  const sidebarFits = async (label) =>
    evaluate(`(() => {
      const label = ${JSON.stringify(label)};
      const problems = [];
      const S = document.querySelector(".sidebar");
      if (!S) return [label + ": there is no sidebar"];
      const name = (el) => {
        const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).join(".") : "";
        const words = el.getAttribute("aria-label") || (el.innerText || "").trim().split("\\n")[0].slice(0, 40);
        return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (words ? " «" + words + "»" : "");
      };
      const shown = (el) => {
        if (!el || !el.isConnected || el.closest(".sr-only, [hidden], [inert]")) return false;
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const box = S.getBoundingClientRect();
      const L = box.left + S.clientLeft, R = L + S.clientWidth;
      const T = box.top + S.clientTop, B = T + S.clientHeight;
      const foot = S.querySelector(":scope > .sidebar-foot");
      const F = foot && shown(foot) ? foot.getBoundingClientRect().top : B;
      const sideways = S.scrollWidth - S.clientWidth;
      if (sideways > 1) {
        const out = [...S.querySelectorAll("*")].filter((el) => {
          if (!shown(el) || el.getBoundingClientRect().right <= R + 0.5) return false;
          for (let a = el.parentElement; a && a !== S; a = a.parentElement) if (getComputedStyle(a).overflowX !== "visible") return false;
          return true;
        });
        const outer = out.filter((el) => !out.some((o) => o !== el && o.contains(el)));
        problems.push(label + ": the sidebar runs sideways by " + sideways + " px, past " + (outer.slice(0, 3).map(name).join(", ") || "nothing found"));
      }
      for (const el of S.querySelectorAll('button, [role="button"], a[href]')) {
        if (!shown(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.left < L - 0.5 || r.right > R + 0.5) {
          problems.push(label + ": " + name(el) + " stands outside the sidebar (" + Math.round(r.left - L) + " to " + Math.round(r.right - L) + " px of " + Math.round(S.clientWidth) + ")");
          continue;
        }
        const inFoot = !!el.closest(".sidebar-foot");
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (cy < T || cy >= (inFoot ? B : F)) continue;
        const hit = document.elementFromPoint(cx, cy);
        // a tooltip its trigger opens on hover or focus floats above the page; it is not layout
        if (hit?.closest(".tip, [data-radix-popper-content-wrapper]")) continue;
        if (!hit || (hit !== el && !el.contains(hit))) problems.push(label + ": " + name(el) + " is covered at its centre by " + (hit ? name(hit) : "nothing"));
      }
      const active = document.activeElement;
      if (active && active !== S && S.contains(active) && shown(active)) {
        const r = active.getBoundingClientRect();
        if (r.left - 3 < L - 0.5 || r.right + 3 > R + 0.5) problems.push(label + ": the focus ring of " + name(active) + " is cut at the sidebar's edge (" + Math.round(r.left - 3 - L) + " to " + Math.round(r.right + 3 - L) + " px of " + Math.round(S.clientWidth) + ")");
      }
      return problems;
    })()`);
  // narrowClose puts the sidebar back as the screens after it expect: the 304 px width, the machine open, the folders
  // open, the counters as the fixtures dress them, the pointer in the corner and nothing focused
  const narrowClose = async () => {
    await evaluate(`document.activeElement?.blur?.()`);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pass.width - 5, y: pass.height - 5 });
    await sleep(150);
    dressCounters = false;
    await evaluate(`(() => { localStorage.removeItem("remuda.panel.sidebar"); dispatchEvent(new StorageEvent("storage", { key: "remuda.panel.sidebar" })); })()`);
    await setPref("collapsed", {});
    await setPref("wsFolded", {});
    if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 304`), 3))) failed("giving up the saved width does not put the sidebar back at 304 px");
    if (!(await until(() => present(".ws-item"), 3))) failed("opening the machine again does not bring its cards back");
  };
  await screen("sidebar", {
    open: async () => {
      await sidebarOpen();
      if (pass.name === "desk-en") check((await evaluate(`document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0`)) === 304, "the sidebar is not 304 px wide at its default");
    },
    expect: [".ws-folder-head", ".ws-item", ".machine-head", ".ws-item .collide-mark.is-lines", ".needs-you .inbox-row", ".ws-item .ws-agent-line", ".sidebar-foot"],
    close: async () => {},
  });
  // the sidebar's agents after Orca: "Needs you" with what the Codex asks on its screen and a mark per kind, a line per
  // agent under every card (two under the repository's), the selected line with the accent and its title whole, the
  // subagents folded by default and opened on demand, the main checkout's primary tag and the selected card's distance
  // from its upstream, the foot's link to the one waiting
  await screen("sidebar-agents", {
    open: async () => {
      await sidebarOpen();
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".needs-you .inbox-ask")].some((el) => el.textContent.includes("go build ./..."))`), 15))) failed("the inbox does not say what the Codex asks");
      await sidebarReadChecks("sidebar-agents");
      // REM-73: the selected line keeps its pin's place unseen, so the pointer resting on it moves neither its title
      // nor the row; keyboard focus lifts the two-line hold with the whole title in view
      if (!pass.phone) {
        const measured = () =>
          evaluate(`(() => {
            const line = document.querySelector(".ws-agent-line.on");
            const words = line?.querySelector(".ws-agent-words");
            const pin = line?.querySelector(":scope > .agent-pin");
            const style = words ? getComputedStyle(words) : null;
            const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left * 10) / 10, Math.round(r.top * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]; };
            return {
              line: box(line),
              words: box(words),
              pin: pin ? getComputedStyle(pin).visibility : "",
              on: line?.matches(":focus-visible") ?? false,
              clamp: style ? (style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp")) : "",
              display: style?.display ?? "",
              clip: words ? words.scrollHeight - words.clientHeight : 99,
            };
          })()`);
        const rest = await measured();
        check(rest.pin === "hidden", `the selected line shows its pin at rest (${rest.pin})`);
        const line = await mark(`${firstCardOf("app")}?.querySelector(".ws-agent-line.on")`, "agent-line-on");
        await hover(line);
        await sleep(150);
        const over = await measured();
        check(over.pin === "visible", "hovering the selected line does not show its pin");
        check(JSON.stringify(over.words) === JSON.stringify(rest.words) && JSON.stringify(over.line) === JSON.stringify(rest.line), `hovering the selected line moves its title or row (${JSON.stringify([rest, over])})`);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
        await sleep(150);
        await key("Tab", "Tab");
        await evaluate(`document.querySelector(".ws-agent-line.on")?.focus()`);
        await sleep(100);
        const focused = await measured();
        check(focused.on, "the selected line does not take keyboard focus");
        check(focused.clamp === "none" && focused.display === "block" && focused.clip <= 1, `the selected line's title stays clamped in keyboard focus (${JSON.stringify(focused)})`);
        await evaluate(`document.activeElement?.blur?.()`);
        await sleep(100);
      }
      const permission = pass.lang === "ru" ? "Разрешение" : "Permission";
      check(
        await evaluate(`(() => { const row = [...document.querySelectorAll(".needs-you .inbox-row")].find((el) => el.querySelector(".inbox-ask")?.textContent.includes("go build ./...")); const label = row?.getAttribute("aria-label") ?? ""; return row?.querySelector(".inbox-reason")?.textContent === ${JSON.stringify(permission)} && label.includes(${JSON.stringify(permission)}) && label.includes("Codex"); })()`),
        "the asking row does not name its reason in words, its agent in its name, or both",
      );
      check(await present(".sidebar-find"), "the sidebar has no Find an agent entry");
      const lines = await evaluate(`${firstCardOf("app")}?.querySelectorAll(".ws-agent-line").length ?? 0`);
      check(lines === 2, `the repository's card has ${lines} agent lines, not its two agents'`);
      check(await evaluate(`(() => { const words = document.querySelector(".ws-agent-line .radar-cache-words"); return !!words && getComputedStyle(words).display === "none"; })()`), "the cache countdown words show on an agent line narrower than 300 px");
      check(
        await evaluate(`(() => { const pill = ${firstCardOf("app")}?.querySelector(".ws-agent-line.shape-asking .needs-pill"); return !!pill && pill.textContent === ${JSON.stringify(pass.lang === "ru" ? "Ждёт" : "Waiting")}; })()`),
        "the asking agent's line wears no Waiting pill",
      );
      check(await evaluate(`!!document.querySelector(".needs-you .inbox-row .agent-shape.is-asking-square") && document.querySelector(".needs-you .inbox-row .agent-shape.is-asking-square").textContent.trim() === "?"`), "a waiting Needs you row does not wear the ? square");
      const fold = await mark(`${firstCardOf("app")}?.querySelector(".ws-agent-line.shape-working + .subagents-row .subagents-fold")`, "subagents-fold");
      check(await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(fold)}); return !!b && b.getAttribute("aria-expanded") === "false" && b.textContent.includes("3"); })()`), "the subagents are not folded in a row saying 3 subagents");
      check(await evaluate(`!${firstCardOf("app")}?.querySelector(".sub-tree .sub-line")`), "the folded subagents still draw their tree");
      await tap(fold);
      if (!(await until(() => evaluate(`${firstCardOf("app")}?.querySelectorAll(".sub-tree .sub-line").length === 3`), 3))) failed("opening the subagents row does not show the three sub-lines");
      check(await evaluate(`!!document.querySelector(".ws-item.on .ws-agent-line.on")`), "the selected agent's line is not marked on");
      check(await evaluate(`(() => { const line = document.querySelector(".ws-item.on .ws-agent-line.on"); const card = line?.closest(".ws-item"); return !!card && getComputedStyle(card, "::before").content === "none"; })()`), "the selected card still draws its own accent edge beside its selected line");
      check(await evaluate(`!!${firstCardOf("app")}?.querySelector(".primary-tag")`), "the main checkout beside its worktree wears no primary tag");
      check(await evaluate(`${firstCardOf("app")}?.querySelector(".ws-sync")?.textContent === "↑2 ↓1"`), "the selected card does not say how far it stands from its upstream");
      check(await evaluate(`!!document.querySelector(".sidebar-foot .sidebar-foot-needs")`), "the foot does not link to the agent waiting");
      // REM-44: under a finger the card's and the line's small controls take a 24 px target without growing the rows
      if (pass.phone) for (const selector of [".sidebar .ws-note", ".sidebar .subagents-fold", ".sidebar .agent-pin", ".sidebar .ws-menu-btn", ".sidebar .ws-folder-menu"]) for (const p of await probeTargets(selector, 24, 24, true)) failed(p);
    },
    expect: [".needs-you .inbox-row", ".sub-tree .sub-line", ".ws-agent-line.shape-working", ".ws-agent-line.shape-done"],
    close: async () => {
      await setPref("sidebar.subagents.folded", {});
    },
  });
  if (!pass.phone) {
    // REM-69: the same sidebar read at 1280 px, where the default 304 px width holds
    await screen("sidebar-agents-1280", {
      open: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
        await sleep(350);
        await sidebarOpen();
        if (!(await until(() => evaluate(`[...document.querySelectorAll(".needs-you .inbox-ask")].some((el) => el.textContent === "go build ./...")`), 15))) failed("at 1280 px the inbox does not say what the Codex asks");
        check((await evaluate(`document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0`)) === 304, "the sidebar is not 304 px wide at 1280 px");
        await sidebarReadChecks("sidebar-agents-1280");
      },
      expect: [".needs-you .inbox-ask.is-command", ".ws-item.on .ws-agent-line.on"],
      close: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
      },
    });
    // REM-69: at the narrowest saved width (200 px) the command wraps within two lines, the reason stays whole and
    // the sidebar does not run sideways; REM-74: the folded machine's head shows the needs count alone, the row hides
    // its command's head, and no control of the narrow sidebar is outside its box; giving the width back puts it at
    // 304 px
    await screen("sidebar-agents-narrow", {
      open: async () => {
        await sidebarOpen();
        await setPref("panel.sidebar", 200);
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 200`), 3))) failed("the saved 200 px width is not applied");
        await tap(".machine-toggle");
        if (!(await until(() => evaluate(`!document.querySelector(".ws-item") && !!document.querySelector(".needs-you .inbox-row")`), 3))) failed("folding the machine does not leave the Needs-you row alone");
        await sleep(150);
        const read = await evaluate(`(() => {
          const sidebar = document.querySelector(".sidebar");
          const rows = [...document.querySelectorAll(".needs-you .inbox-row")];
          const row = rows.find((el) => el.querySelector(".inbox-ask")?.textContent === "go build ./...");
          const ask = row?.querySelector(".inbox-ask");
          const reason = row?.querySelector(".inbox-reason");
          const style = ask ? getComputedStyle(ask) : null;
          return {
            present: !!ask,
            clipY: ask ? ask.scrollHeight - ask.clientHeight : 99,
            lines: style ? Math.round(ask.clientHeight / parseFloat(style.lineHeight)) : 0,
            reason: reason?.textContent ?? "",
            reasonClipX: reason ? reason.scrollWidth - reason.clientWidth : 99,
            overflow: sidebar ? sidebar.scrollWidth - sidebar.clientWidth : 99,
          };
        })()`);
        check(read.present && read.lines >= 1 && read.lines <= 2 && read.clipY <= 1, `at 200 px the command wraps past two lines or is clipped (${JSON.stringify(read)})`);
        check(read.reason === (pass.lang === "ru" ? "Разрешение" : "Permission") && read.reasonClipX <= 1, `at 200 px the row's reason is not whole (${JSON.stringify(read)})`);
        check(read.overflow <= 1, `at 200 px the sidebar runs sideways by ${read.overflow} px`);
        for (const p of await sidebarFits("at 200 px, the machine folded")) failed(p);
        // the folded machine's needs chip shows the count alone; the words stay its title and a reader's text
        const needsWords = pass.lang === "ru" ? "1 ждёт вас" : "1 needs you";
        const chip = await evaluate(`(() => {
          const chip = document.querySelector(".machine-head .needs-chip");
          const words = chip?.querySelector(".needs-chip-words");
          const count = chip?.querySelector(".needs-chip-count");
          return {
            present: !!chip,
            words: words ? getComputedStyle(words).display : "",
            count: count ? getComputedStyle(count).display : "",
            countText: count?.textContent?.trim() ?? "",
            title: chip?.getAttribute("title") ?? "",
            sr: chip?.querySelector(".sr-only")?.textContent?.trim() ?? "",
          };
        })()`);
        check(chip.present && chip.words === "none" && chip.count !== "none" && chip.countText === "1", `at 200 px the folded machine's needs chip does not show the count alone (${JSON.stringify(chip)})`);
        check(chip.title === needsWords && chip.sr === needsWords, `at 200 px the folded machine's needs chip does not carry its words (${JSON.stringify(chip)})`);
        check(await evaluate(`[...document.querySelectorAll(".needs-you .inbox-head")].every((el) => getComputedStyle(el).display === "none")`), "at 200 px the Needs-you row still shows its command's head");
      },
      expect: [".needs-you .inbox-ask.is-command"],
      close: async () => {
        await evaluate(`(() => { localStorage.removeItem("remuda.panel.sidebar"); dispatchEvent(new StorageEvent("storage", { key: "remuda.panel.sidebar" })); })()`);
        await setPref("collapsed", {});
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 304`), 3))) failed("giving up the saved width does not put the sidebar back at 304 px");
        if (!(await until(() => present(".ws-item"), 3))) failed("opening the machine again does not bring its cards back");
      },
    });
    // REM-74: at 200 px with the machine open every control stays inside the sidebar, whole and reachable — everything
    // open, the app folder folded and open again, the pointer on a card and on an agent line, the card's and the
    // folder's ⋯, the machine's ⋯ and the card's PR focused, and after a poll raised the counters; the narrow
    // presentation hides the shortcut hint, the machine's +, the issue chip, the ports, the extra requests and the
    // primary tag, their places taken by the menus and the card's details
    await screen("sidebar-narrow-open", {
      open: async () => {
        await sidebarOpen();
        await setPref("panel.sidebar", 200);
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 200`), 3))) failed("the saved 200 px width is not applied");
        check(await evaluate(`getComputedStyle(document.querySelector(".sidebar-find-key")).display === "none"`), "at 200 px the find button still shows its shortcut hint");
        check(await evaluate(`getComputedStyle(document.querySelector(".machine-head .machine-new")).display === "none"`), "at 200 px the machine head still shows its + button");
        const card = await evaluate(`(() => {
          const c = ${firstCardOf("app")};
          const sub = c?.querySelector(".ws-sub");
          const sb = sub?.getBoundingClientRect();
          const shown = (el) => !!el && getComputedStyle(el).display !== "none";
          const hidden = (sel) => [...(c?.querySelectorAll(sel) ?? [])].every((el) => getComputedStyle(el).display === "none");
          const inside = (sel) => { const el = c?.querySelector(sel); return shown(el) && !!sb && el.getBoundingClientRect().right <= sb.right + 0.5; };
          const orphans = [...document.querySelectorAll(".sidebar .ws-sub .jira-chip + .ws-words")].filter((el) => shown(el) && getComputedStyle(el, "::before").content !== "none").length;
          return { jira: hidden(".jira-chip"), ports: hidden(".ws-ports"), more: hidden(".ws-pr-more"), primary: hidden(".primary-tag"), pr: inside(".ws-tail .ws-pr"), note: inside(".ws-tail .ws-note"), orphans };
        })()`);
        check(card.jira && card.ports && card.more && card.primary, `at 200 px the card keeps its issue chip, its ports, its extra requests or its primary tag: ${JSON.stringify(card)}`);
        check(card.pr && card.note, `at 200 px the card's pull request or note is not whole inside its line: ${JSON.stringify(card)}`);
        check(card.orphans === 0, "a hidden issue chip leaves its separator before the card's words");
        for (const p of await sidebarFits("at 200 px, everything open")) failed(p);
        // the app folder folded: its head's needs chip shows the count alone, the words kept for a reader
        await tap(await mark(folderHead("app"), "app-folder-head"));
        if (!(await until(() => evaluate(`!!${folderHead("app")}?.querySelector(".head-summary .needs-chip")`), 3))) failed("at 200 px folding the app folder shows no needs chip");
        check(
          await evaluate(`(() => { const h = ${folderHead("app")}; const words = h?.querySelector(".needs-chip-words"); const count = h?.querySelector(".needs-chip-count"); return !!words && getComputedStyle(words).display === "none" && !!count && getComputedStyle(count).display !== "none" && count.textContent.trim() === "1"; })()`),
          "at 200 px the folded app folder's needs chip does not show the count alone",
        );
        for (const p of await sidebarFits("at 200 px, the app folder folded")) failed(p);
        await tap('[data-e2e="app-folder-head"]');
        if (!(await until(() => evaluate(`!${folderHead("app")}?.querySelector(".head-summary") && !!${firstCardOf("app")}`), 3))) failed("opening the app folder again leaves its summary or loses its cards");
        // the pointer on the card and on an agent line: the ⋯ and the pin come out and the sidebar still fits
        const main = await mark(`${firstCardOf("app")}?.querySelector(".ws-main")`, "narrow-card-main");
        await hover(main);
        await sleep(150);
        check(await evaluate(`getComputedStyle(document.querySelector('[data-e2e="narrow-card-main"] .ws-menu-btn')).visibility === "visible"`), "at 200 px hovering the card does not show its ⋯ button");
        for (const p of await sidebarFits("at 200 px, the pointer on a card")) failed(p);
        const line = await mark(`${firstCardOf("app")}?.querySelector(".ws-agent-line")`, "narrow-agent-line");
        await hover(line);
        await sleep(150);
        check(await evaluate(`(() => { const pin = document.querySelector('[data-e2e="narrow-agent-line"] .agent-pin'); return !!pin && getComputedStyle(pin).display !== "none" && getComputedStyle(pin).visibility !== "hidden"; })()`), "at 200 px hovering an agent line does not show its pin");
        for (const p of await sidebarFits("at 200 px, the pointer on an agent line")) failed(p);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pass.width - 5, y: pass.height - 5 });
        await sleep(150);
        // each ⋯ and the card's PR focused: the ring stays inside the sidebar (a control the row shows only under the
        // pointer or focus is reached from its own row: a visibility: hidden button takes no focus)
        for (const [expr, what, reveal] of [
          [`${firstCardOf("app")}?.querySelector(".ws-menu-btn")`, "the card's ⋯", `${firstCardOf("app")}?.querySelector(".ws-main")`],
          [`document.querySelector(".machine-head [data-machine-menu]")`, "the machine's ⋯", ""],
          [`${folderHead("app")}?.querySelector(".ws-folder-menu")`, "the folder's ⋯", folderHead("app")],
          [`${firstCardOf("app")}?.querySelector(".ws-pr")`, "the card's pull request", ""],
        ]) {
          const got = await evaluate(`(() => { const el = ${expr}; if (!el) return false; ${reveal ? `const row = ${reveal}; if (row) { row.focus({ focusVisible: true }); if (document.activeElement !== row) return false; }` : ""} el.focus({ focusVisible: true }); return document.activeElement === el; })()`);
          check(got, `at 200 px ${what} cannot take the focus`);
          await sleep(100);
          for (const p of await sidebarFits(`at 200 px, ${what} focused`)) failed(p);
        }
        await evaluate(`document.activeElement?.blur?.()`);
        // after a poll has raised the counters nothing runs sideways
        dressCounters = true;
        await evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);
        if (!(await until(() => evaluate(`(${firstCardOf("app")})?.querySelector(".ws-tail .ws-badge")?.textContent?.trim() === "12"`), 20))) failed("a poll with the counters raised never showed the new fresh count");
        for (const p of await sidebarFits("at 200 px, after a poll")) failed(p);
      },
      expect: [".ws-tail .ws-pr", ".needs-you .inbox-row"],
      close: narrowClose,
    });
    // REM-74: the saved 200 px width survives a reload and the narrow sidebar still fits
    await screen("sidebar-narrow-reload", {
      open: async () => {
        await setPref("panel.sidebar", 200);
        await send("Page.navigate", { url: await evaluate("location.href") });
        if (!(await until(() => present(".topbar"), 15))) failed("the page did not come back after a reload");
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 200`), 5))) failed("the saved 200 px width is not applied after a reload");
        if (!(await until(() => evaluate(`!!document.querySelector(".sidebar .needs-you .inbox-row") && !!document.querySelector(".sidebar .ws-item")`), 15))) failed("the roster did not come back after a reload");
        await sidebarOpen();
        await sleep(200);
        for (const p of await sidebarFits("at 200 px after a reload")) failed(p);
      },
      expect: [".needs-you .inbox-row"],
      close: narrowClose,
    });
    // REM-74: an intermediate saved width (248 px) is still the narrow presentation and fits
    await screen("sidebar-narrow-248", {
      open: async () => {
        await sidebarOpen();
        await setPref("panel.sidebar", 248);
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 248`), 3))) failed("the saved 248 px width is not applied");
        check(await evaluate(`getComputedStyle(document.querySelector(".sidebar-find-key")).display === "none"`), "at 248 px the find button still shows its shortcut hint");
        for (const p of await sidebarFits("at 248 px")) failed(p);
      },
      expect: [".needs-you .inbox-row"],
      close: narrowClose,
    });
    // REM-74: at the default 304 px the full presentation returns — the hint, the machine's + and the chip's words
    await screen("sidebar-narrow-304", {
      open: async () => {
        await sidebarOpen();
        await evaluate(`(() => { localStorage.removeItem("remuda.panel.sidebar"); dispatchEvent(new StorageEvent("storage", { key: "remuda.panel.sidebar" })); })()`);
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 304`), 3))) failed("the default 304 px width is not applied");
        check(await evaluate(`getComputedStyle(document.querySelector(".sidebar-find-key")).display !== "none"`), "at 304 px the find button hides its shortcut hint");
        check(await evaluate(`getComputedStyle(document.querySelector(".machine-head .machine-new")).display !== "none"`), "at 304 px the machine head hides its + button");
        await tap(await mark(folderHead("app"), "app-folder-head"));
        if (!(await until(() => evaluate(`!!${folderHead("app")}?.querySelector(".head-summary .needs-chip")`), 3))) failed("at 304 px folding the app folder shows no needs chip");
        check(
          await evaluate(`(() => { const h = ${folderHead("app")}; const words = h?.querySelector(".needs-chip-words"); const count = h?.querySelector(".needs-chip-count"); return !!words && getComputedStyle(words).display !== "none" && !!count && getComputedStyle(count).display === "none"; })()`),
          "at 304 px the folded app folder's needs chip does not show its words",
        );
        await tap('[data-e2e="app-folder-head"]');
        if (!(await until(() => evaluate(`!${folderHead("app")}?.querySelector(".head-summary") && !!${firstCardOf("app")}`), 3))) failed("opening the app folder again leaves its summary or loses its cards");
        for (const p of await sidebarFits("at 304 px")) failed(p);
      },
      expect: [".needs-you .inbox-row"],
      close: narrowClose,
    });
  } else {
    // REM-74: in the drawer of a 320 px phone the sidebar's content box is narrower than 280 px — the narrow
    // presentation is on and nothing in the drawer stands outside it or is covered
    await screen("sidebar-drawer-320", {
      open: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
        await sleep(400);
        await sidebarOpen();
        check(await evaluate(`getComputedStyle(document.querySelector(".machine-head .machine-new")).display === "none"`), "in a 320 px phone's drawer the machine head still shows its + button");
        for (const p of await sidebarFits("in a 320 px phone's drawer")) failed(p);
      },
      expect: [".sidebar.open .machine-head"],
      close: async () => {
        await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: true });
        await sleep(300);
        await closeAll();
      },
    });
  }
  // REM-73: a selected title past two lines holds its two lines at rest — the whole text stays in the row for a
  // reader, the tooltip and the keyboard, which focus shows in full — and stays masked while the screen is shared; a
  // saved narrower width keeps the line inside the sidebar, and its state mark and pin stay in their column
  await screen("sidebar-selected-long", {
    open: async () => {
      dressLongTitle = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) failed("the page did not load for the long selected title");
      await sidebarOpen();
      if (!(await until(() => evaluate(`document.querySelector(".ws-agent-line.on .ws-agent-words")?.textContent === ${JSON.stringify(LONG_TITLE)}`), 15))) failed("the long fixture title is not on the selected line");
      const read = () =>
        evaluate(`(() => {
          const line = document.querySelector(".ws-agent-line.on");
          const words = line?.querySelector(".ws-agent-words");
          const shape = line?.querySelector(":scope > .agent-shape, :scope > .needs-pill");
          const pin = line?.querySelector(":scope > .agent-pin");
          const style = words ? getComputedStyle(words) : null;
          const r = (el) => { const b = el?.getBoundingClientRect(); return b ? [Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10, Math.round(b.right * 10) / 10, Math.round(b.bottom * 10) / 10] : null; };
          return {
            text: words?.textContent ?? "",
            lines: style ? Math.round(words.clientHeight / parseFloat(style.lineHeight)) : 0,
            clipY: words ? words.scrollHeight - words.clientHeight : 99,
            words: r(words),
            line: r(line),
            shape: r(shape),
            pin: r(pin),
            sidebar: r(document.querySelector(".sidebar")),
            overflow: line ? line.scrollWidth - line.clientWidth : 99,
            title: line?.getAttribute("title") ?? "",
            clamp: style ? (style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp")) : "",
            on: line?.matches(":focus-visible") ?? false,
          };
        })()`);
      const rest = await read();
      check(rest.text === LONG_TITLE && rest.title.includes(LONG_TITLE), `the selected line does not hold its whole title for the reader and tooltip (${JSON.stringify(rest)})`);
      check(rest.clamp === "2" && rest.lines === 2 && rest.clipY > 1, `the long title is not held at two clamped lines (${JSON.stringify(rest)})`);
      check(rest.overflow <= 1 && !!rest.words && !!rest.line && !!rest.sidebar && rest.words[2] <= rest.line[2] + 0.5 && rest.line[2] <= rest.sidebar[2] + 0.5, `the long selected title leaves its line or the sidebar (${JSON.stringify(rest)})`);
      check(!!rest.shape && !!rest.pin && rest.shape[2] <= rest.line[2] + 0.5 && rest.pin[2] <= rest.line[2] + 0.5 && rest.pin[0] >= rest.line[0] && rest.pin[1] >= rest.shape[3] - 1, `the long title pushes the state mark or pin out of their column (${JSON.stringify(rest)})`);
      if (!pass.phone) {
        await key("Tab", "Tab");
        await evaluate(`document.querySelector(".ws-agent-line.on")?.focus()`);
        await sleep(100);
        const focused = await read();
        check(focused.on && focused.clamp === "none" && focused.clipY <= 1 && focused.lines > 2, `keyboard focus does not show the long title whole (${JSON.stringify(focused)})`);
        await evaluate(`document.activeElement?.blur?.()`);
        await sleep(100);
      }
      await setPref("sharing", { on: true, all: true, folders: [], machines: [] });
      if (!(await until(() => evaluate(`document.querySelector(".ws-agent-line.on .ws-agent-words")?.textContent === "Claude Code"`), 4))) failed("sharing the screen does not mask the selected title");
      const masked = await read();
      check(!masked.title.includes(LONG_TITLE) && masked.title.includes("Claude Code"), `the masked selected line's tooltip still names the title (${JSON.stringify(masked)})`);
      if (!pass.phone) {
        await key("Tab", "Tab");
        await evaluate(`document.querySelector(".ws-agent-line.on")?.focus()`);
        await sleep(100);
        check((await read()).text === "Claude Code", "keyboard focus shows the title through the sharing mask");
        await evaluate(`document.activeElement?.blur?.()`);
      }
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      if (!(await until(() => evaluate(`document.querySelector(".ws-agent-line.on .ws-agent-words")?.textContent === ${JSON.stringify(LONG_TITLE)}`), 4))) failed("turning sharing off does not bring the selected title back");
      if (!pass.phone) {
        await setPref("panel.sidebar", 260);
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 260`), 3))) failed("the saved 260 px width is not applied");
        await sleep(150);
        const narrow = await read();
        check(narrow.lines >= 1 && narrow.lines <= 2 && narrow.overflow <= 1 && !!narrow.line && !!narrow.sidebar && narrow.line[2] <= narrow.sidebar[2] + 0.5, `at a saved 260 px width the long selected line does not fit (${JSON.stringify(narrow)})`);
        await evaluate(`(() => { localStorage.removeItem("remuda.panel.sidebar"); dispatchEvent(new StorageEvent("storage", { key: "remuda.panel.sidebar" })); })()`);
        if (!(await until(() => evaluate(`Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width ?? 0) === 304`), 3))) failed("giving up the saved width does not put the sidebar back at 304 px");
        await sleep(150);
        const back = await read();
        check(back.lines === 2 && back.overflow <= 1, `back at 304 px the long selected line is not held at two lines (${JSON.stringify(back)})`);
      }
    },
    expect: [".ws-agent-line.on", ".ws-agent-line.on .agent-shape"],
    close: async () => {
      dressLongTitle = false;
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      await evaluate(`(() => { localStorage.removeItem("remuda.panel.sidebar"); dispatchEvent(new StorageEvent("storage", { key: "remuda.panel.sidebar" })); })()`);
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".topbar"), 15);
    },
  });
  // REM-69: counters changing during a poll move nothing — the waiting row, the selected line and the card's name keep
  // their places, the folded folder and subagents stay folded, and the Needs-you count stays the same
  await screen("sidebar-steady", {
    open: async () => {
      await sidebarOpen();
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".needs-you .inbox-ask")].some((el) => el.textContent === "go build ./...")`), 15))) failed("the steady queue does not show the waiting command");
      await tap(await mark(folderHead("notes"), "notes-folder-head"));
      if (!(await until(() => evaluate(`${folderHead("notes")}?.getAttribute("aria-expanded") === "false"`), 3))) failed("the notes folder did not fold");
      const snap = () =>
        evaluate(`(() => {
          const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.top * 10) / 10, Math.round(r.height * 10) / 10]; };
          const card = ${firstCardOf("app")};
          const name = card?.querySelector(".ws-name");
          const fold = card?.querySelector(".ws-agent-line.shape-working + .subagents-row .subagents-fold");
          return {
            row: box(document.querySelector(".needs-you .inbox-row")),
            line: box(document.querySelector(".ws-agent-line.on")),
            words: box(document.querySelector(".ws-agent-line.on .ws-agent-words")),
            name: name ? [Math.round(name.clientWidth * 10) / 10, Math.round(name.scrollWidth * 10) / 10] : null,
            subFold: fold?.getAttribute("aria-expanded") ?? null,
            notes: ${folderHead("notes")}?.getAttribute("aria-expanded") ?? null,
            count: document.querySelector(".needs-you .badge")?.textContent ?? "",
          };
        })()`);
      const before = await snap();
      check(before.row && before.line && before.words && before.name && before.subFold === "false" && before.notes === "false" && before.count === "1", `the steady sidebar starts wrong: ${JSON.stringify(before)}`);
      dressCounters = true;
      await evaluate(`document.dispatchEvent(new Event("visibilitychange"))`);
      if (!(await until(() => evaluate(`(${firstCardOf("app")})?.querySelector(".ws-tail .ws-badge")?.textContent?.trim() === "12"`), 20))) failed("a poll with the counters raised never showed the new fresh count");
      const after = await snap();
      const near = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 0.5);
      check(near(before.row, after.row), `the waiting row moved during a poll: ${JSON.stringify([before.row, after.row])}`);
      check(near(before.line, after.line), `the selected agent's line moved during a poll: ${JSON.stringify([before.line, after.line])}`);
      check(near(before.words, after.words), `the selected agent's title moved during a poll: ${JSON.stringify([before.words, after.words])}`);
      check(near(before.name, after.name), `the card's name moved during a poll: ${JSON.stringify([before.name, after.name])}`);
      check(after.subFold === "false", "a poll expanded the folded subagents");
      check(after.notes === "false", "a poll expanded the folded folder");
      check(after.count === before.count, `the Needs-you count changed with the counters: ${before.count} → ${after.count}`);
    },
    expect: [".needs-you .inbox-row", ".ws-tail .ws-badge"],
    close: async () => {
      dressCounters = false;
      await setPref("wsFolded", {});
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".topbar"), 15);
    },
  });
  // an agent pinned from its line's pin (under the pointer at a desk, always there on a phone) stands in the pinned
  // group; unpinned again, the group goes
  await screen("sidebar-pinned", {
    open: async () => {
      await sidebarOpen();
      const line = await mark(`${firstCardOf("app")}?.querySelector(".ws-agent-line.shape-working")`, "agent-line");
      await hover(line);
      await sleep(150);
      await tap(`${line} .agent-pin`);
      if (!(await until(() => present(".sidebar-group.pinned .ws-agent-line"), 4))) failed("the pinned agent is not in the pinned group");
    },
    expect: [".sidebar-group.pinned .ws-agent-line .agent-line-where"],
    close: async () => {
      await hover(".sidebar-group.pinned .ws-agent-line");
      await sleep(150);
      await tap(".sidebar-group.pinned .ws-agent-line .agent-pin");
      if (!(await until(async () => !(await present(".sidebar-group.pinned")), 3))) failed("the pinned group stays once its agent is unpinned");
    },
  });
  // the order by priority: sections for the ones that need you, the finished, the working and the idle, with counts
  await screen("sidebar-priority", {
    open: async () => {
      await sidebarOpen();
      await setPref("radar", { order: "priority", rowLabel: "title", freshMinutes: 15, staleMinutes: 120, shells: false });
      if (!(await until(() => present(".ws-section.is-needs .ws-section-head .badge"), 4))) failed("the order by priority draws no Needs you section");
      check(await evaluate(`!!document.querySelector(".ws-section.is-done")`), "the order by priority has no Done section for the finished worktree");
      check(await evaluate(`document.querySelector(".ws-section.is-needs .ws-agent-line .agent-shape.is-asking-square")?.textContent.trim() === "?"`), "under the Needs you heading a question is not the ? square");
    },
    expect: [".ws-section-head", ".ws-section .ws-item"],
    close: async () => {
      await setPref("radar", { order: "active", rowLabel: "title", freshMinutes: 15, staleMinutes: 120, shells: false });
      await until(() => present(".ws-folder-head"), 3);
    },
  });
  await screen("sidebar-find", {
    open: async () => {
      await sidebarOpen();
      check(
        await evaluate(`(() => { const button = document.querySelector(".sidebar-find"); if (!button) return false; const words = button.querySelector(".sidebar-find-words")?.textContent ?? ""; const key = button.querySelector(".sidebar-find-key"); return words === ${JSON.stringify(pass.lang === "ru" ? "Найти агента" : "Find an agent")} && (${pass.phone} ? !key : !!key && /⌘K|Ctrl\\+K/.test(key.textContent ?? "")); })()`),
        "the Find an agent entry does not say its words or show its key to a mouse alone",
      );
      await tap(".sidebar-find");
      if (!(await until(() => present(".palette"), 4))) failed("the sidebar's Find an agent did not open the palette");
    },
    expect: [".palette"],
    close: async () => {
      if (!pass.phone) {
        await key("Escape", "Escape");
        await until(() => evaluate(`document.activeElement?.matches?.(".sidebar-find") === true`), 2);
        check(await evaluate(`document.activeElement?.matches?.(".sidebar-find") === true`), "the palette did not give the focus back to Find an agent");
      }
      await closeAll();
    },
  });
  let savedPaneB = DRESS[paneB];
  await screen("sidebar-blocked", {
    open: async () => {
      DRESS[paneB] = { ...DRESS[paneB], radar: { state: "working", since: now - 30 * 60e3, last_active: now - 25 * 60e3, alert: "quiet for 25 min — working, but nothing written" } };
      dressFleet = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) return failed("the Agents page did not come up with the dressed fleet");
      await sidebarOpen();
      if (!(await until(() => present(".machine-offline"), 10))) return failed("the unreachable machine is not on the screen");
      check(
        await evaluate(`(() => { const note = document.querySelector(".inbox-row.is-note .agent-shape.is-note"); const ask = document.querySelector(".inbox-row:not(.is-note) .agent-shape.is-asking-square"); return note?.textContent.trim() === "!" && ask?.textContent.trim() === "?"; })()`),
        "the Needs you rows do not pair a blocked ! with a waiting ?",
      );
      const stuck = pass.lang === "ru" ? "Застрял" : "Stuck";
      check(await evaluate(`document.querySelector(".inbox-row.is-note .inbox-reason")?.textContent === ${JSON.stringify(stuck)}`), "the stuck row does not name its reason in words");
      check(await evaluate(`!!document.querySelector(".ws-agent-line.shape-note")`), "a watchdog note does not mark its agent line blocked");
      check(await evaluate(`document.querySelector(".machine-offline")?.textContent === ${JSON.stringify(pass.lang === "ru" ? "недоступна" : "unreachable")}`), "the unreachable machine does not say it in words");
      check(await evaluate(`[...document.querySelectorAll(".ws-agent-line .ws-agent-words")].some((el) => el.textContent.includes("Prepare the release notes"))`), "the Pi's long-title workspace is not drawn");
      check((await evaluate(`document.querySelectorAll(".machine").length`)) >= 3, "the dressed fleet draws fewer than this machine, the away one and Pi");
      // REM-69: with several machines every Needs-you row names its machine, the Pi's names Pi, and the stuck note is
      // words, not code
      const fleet = await evaluate(`(() => {
        const rows = [...document.querySelectorAll(".needs-you .inbox-row")];
        const pi = rows.find((row) => row.querySelector(".inbox-workspace")?.textContent === "api");
        const note = rows.find((row) => row.classList.contains("is-note"));
        return {
          rows: rows.length,
          named: rows.filter((row) => row.querySelector(".inbox-machine")).length,
          pi: pi?.querySelector(".inbox-machine")?.textContent ?? "",
          noteCode: note?.querySelector(".inbox-ask")?.classList.contains("is-command") ?? true,
          noteHead: note?.querySelector(".inbox-head")?.textContent ?? "",
          noteWhy: note?.querySelector(".inbox-why")?.querySelector(".agent-shape.is-note")?.textContent?.trim() ?? "",
        };
      })()`);
      check(fleet.rows >= 3 && fleet.named === fleet.rows, `not every Needs-you row of the fleet names its machine: ${JSON.stringify(fleet)}`);
      check(fleet.pi === "Pi box", `the Pi's waiting row names no Pi box: ${JSON.stringify(fleet.pi)}`);
      check(!fleet.noteCode && fleet.noteHead === "" && fleet.noteWhy === "!", `the stuck row draws a note as a command or loses its ! square: ${JSON.stringify(fleet)}`);
    },
    expect: [".inbox-row.is-note", ".ws-agent-line.shape-note", ".machine-offline"],
    close: async () => {
      DRESS[paneB] = savedPaneB;
      dressFleet = false;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".topbar"), 15);
      await closeAll();
    },
  });
  // REM-60: the queue's rows open their panes, Enter and Alt+N move between the waiting agents, and nothing typed into
  // any pane; a browser request or WebSocket frame that would type is recorded and must stay empty
  let savedPaneBInput = DRESS[paneB];
  await screen("sidebar-queue-input", {
    open: async () => {
      DRESS[paneB] = { ...DRESS[paneB], radar: { state: "working", since: now - 30 * 60e3, last_active: now - 25 * 60e3, alert: "quiet for 25 min — working, but nothing written" } };
      await setPref("open.lens", "chat");
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) return failed("the Agents page did not come up with the dressed queue");
      await sidebarOpen();
      if (!(await until(() => evaluate(`document.querySelectorAll(".needs-you .inbox-row").length >= 2`), 10))) return failed("the dressed queue does not show both waiting agents");
      await installInputRecorder();
      const shownPane = () => evaluate(`new URLSearchParams(location.search).get("pane") ?? ""`);
      let before = await shownPane();
      await tap(".needs-you .inbox-row");
      if (!(await until(async () => (await shownPane()) !== before, 5))) failed("tapping the first waiting row did not open its pane");
      await sidebarOpen();
      before = await shownPane();
      await tap(".needs-you .inbox-row + .inbox-row");
      if (!(await until(async () => (await shownPane()) !== before, 5))) failed("tapping the second waiting row did not open its pane");
      if (!pass.phone) {
        await sidebarOpen();
        await evaluate(`document.querySelector(".needs-you .inbox-row")?.focus()`);
        before = await shownPane();
        await activate();
        if (!(await until(async () => (await shownPane()) !== before, 5))) failed("Enter on a waiting row did not open its pane");
        await evaluate("document.activeElement?.blur?.()");
        before = await shownPane();
        await key("n", "KeyN", 1);
        if (!(await until(async () => (await shownPane()) !== before, 5))) failed("Alt+N did not move to the next waiting agent");
        before = await shownPane();
        await key("n", "KeyN", 1);
        if (!(await until(async () => (await shownPane()) !== before, 5))) failed("a second Alt+N did not move on");
      }
      const sent = await restoreInputRecorder();
      check(sent.length === 0, `navigating the queue sent input: ${sent.join("; ")}`);
      await sidebarOpen();
      if (!(await until(() => present(".needs-you .inbox-row"), 3))) failed("the queue is not on screen after navigating it");
    },
    expect: [".needs-you .inbox-row", ".inbox-reason"],
    close: async () => {
      await restoreInputRecorder();
      DRESS[paneB] = savedPaneBInput;
      await setPref("open.lens", "terminal");
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".topbar"), 15);
      await closeAll();
    },
  });
  // REM-60: while sharing the screen, the queue's rows mask the ask and the names, and a hidden row's reason is unknown
  let savedPaneBShare = DRESS[paneB];
  await screen("sidebar-queue-sharing", {
    open: async () => {
      DRESS[paneB] = { ...DRESS[paneB], radar: { state: "working", since: now - 30 * 60e3, last_active: now - 25 * 60e3, alert: "quiet for 25 min — working, but nothing written" } };
      await setPref("sharing", { on: true, all: true, folders: [], machines: [] });
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) return failed("the Agents page did not come up with the dressed queue");
      await sidebarOpen();
      if (!(await until(() => evaluate(`document.querySelectorAll(".needs-you .inbox-row").length >= 2`), 10))) return failed("the shared queue does not show both waiting agents");
      const unknown = pass.lang === "ru" ? "Причина неизвестна" : "Reason unknown";
      const waiting = pass.lang === "ru" ? "ждёт вашего ответа" : "waiting for your answer";
      check(
        await evaluate(`(() => {
          const rows = [...document.querySelectorAll(".needs-you .inbox-row")];
          return rows.length >= 2 && rows.every((row) => {
            const reason = row.querySelector(".inbox-reason")?.textContent ?? "";
            const ask = row.querySelector(".inbox-ask")?.textContent ?? "";
            const ws = row.querySelector(".inbox-workspace")?.textContent ?? "";
            const title = row.getAttribute("title") ?? "";
            const code = row.querySelector(".inbox-ask.is-command") !== null || row.querySelector(".inbox-head") !== null;
            return reason === ${JSON.stringify(unknown)} && ask.includes(${JSON.stringify(waiting)}) && !code && !ask.includes("go build") && !ask.includes("quiet") && !title.includes("go build") && !title.includes("quiet") && ws !== "app" && ws !== "feature-x";
          });
        })()`),
        "the shared queue leaks its ask or a real folder name, or does not say the reason is unknown",
      );
    },
    expect: [".sharing-chip", ".inbox-row.is-note", ".inbox-reason"],
    close: async () => {
      DRESS[paneB] = savedPaneBShare;
      await setPref("sharing", { on: false, all: false, folders: [], machines: [] });
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".topbar"), 15);
      await closeAll();
    },
  });
  // REM-60: with nobody waiting the Needs-you group is gone and the foot says so; Alt+N says so too
  let savedPaneA2Empty = DRESS[paneA2];
  let savedPaneBEmpty = DRESS[paneB];
  await screen("sidebar-queue-empty", {
    open: async () => {
      DRESS[paneA2] = { ...DRESS[paneA2], agent: "codex", status: "run", radar: { state: "working", since: now - 60e3, last_active: now } };
      DRESS[paneB] = { ...DRESS[paneB], radar: { state: "working", since: now - 5 * 60e3, last_active: now } };
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) return failed("the Agents page did not come up with no one waiting");
      await sidebarOpen();
      const nobody = pass.lang === "ru" ? "никто вас не ждёт" : "nobody needs you";
      if (!(await until(() => evaluate(`!document.querySelector(".needs-you") && (document.querySelector(".sidebar-foot")?.textContent ?? "").includes(${JSON.stringify(nobody)})`), 6)))
        failed("an empty queue is not clear in the foot, or its group is still drawn");
      if (!pass.phone) {
        await evaluate("document.activeElement?.blur?.()");
        await key("n", "KeyN", 1);
        const said = pass.lang === "ru" ? "Сейчас никто вас не ждёт" : "Nobody needs you right now";
        if (!(await until(() => evaluate(`[...document.querySelectorAll(".toast")].some((toast) => (toast.textContent ?? "").includes(${JSON.stringify(said)}))`), 2))) failed("Alt+N did not say that nobody needs you");
      }
    },
    expect: [".sidebar-foot"],
    close: async () => {
      DRESS[paneA2] = savedPaneA2Empty;
      DRESS[paneB] = savedPaneBEmpty;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      await until(() => present(".topbar"), 15);
      await closeAll();
    },
  });
  await screen("folder-folded", {
    open: async () => {
      await sidebarOpen();
      await tap(await mark(folderHead("notes"), "folder"));
      if (!(await until(() => evaluate(`${folderHead("notes")}?.getAttribute("aria-expanded") === "false"`), 3))) failed("the folder did not fold");
    },
    expect: [".ws-folder.folded"],
    close: async () => {
      await tap(await mark(folderHead("notes"), "folder"));
    },
  });
  await screen("card-menu", {
    open: async () => {
      await sidebarOpen();
      await hover(await mark(firstCardOf("app") + "?.querySelector('.ws-main')", "card"));
      await sleep(150);
      await tap(await mark(firstCardOf("app") + "?.querySelector('.ws-menu-btn')", "card-menu"));
    },
    expect: ["[role=menu].menu"],
  });
  await cardScreens();
  await screen("folder-menu", {
    open: async () => {
      await sidebarOpen();
      await hover(await mark(folderHead("app"), "folder"));
      await sleep(150);
      await tap(await mark(folderHead("app") + "?.querySelector('.ws-folder-menu')", "folder-menu"));
    },
    expect: ["[role=menu].menu"],
  });
  await screen("folder-new-workspace", {
    open: async () => {
      await sidebarOpen();
      await hover(await mark(folderHead("app"), "folder"));
      await sleep(150);
      await tap(await mark(folderHead("app") + "?.querySelector('.ws-folder-menu')", "folder-menu"));
      if (!(await until(() => present("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]"), 3))) throw new Error("the folder's menu did not open");
      await tap("[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".modal input")].some((i) => i.value.startsWith("worktree/"))`), 4))) failed("a repository folder's new workspace is not a worktree on a branch of its own");
    },
    expect: [".modal"],
  });
  await worktreeScreens();
  if (pass.phone) await noticeWrapScreens();
  await creatingScreens();
  await screen("machine-menu", {
    open: async () => {
      await sidebarOpen();
      await tapUntil('[data-machine-menu="local"]', "[role=menu].menu");
    },
    expect: ["[role=menu].menu"],
  });
  await screen("vitals", {
    open: async () => {
      await sidebarOpen();
      await tapUntil('[data-health-btn="local"]', ".health-pop");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".health-pop .health-list li")].some((li) => li.textContent.includes("claude auth login"))`), 6))) failed("the vitals say nothing of the sign-in ending");
      check(await evaluate(`[...document.querySelectorAll(".health-pop dd")].some((dd) => dd.textContent.startsWith("64 % · "))`), "the vitals say nothing of the battery");
      check(await evaluate(`[...document.querySelectorAll(".health-pop .health-limit.is-amber")].some((row) => row.textContent.includes("≈"))`), "the vitals do not say Claude's 5 hours run out early at this pace");
    },
    expect: [".health-pop", ".health-pop .health-list li.bad"],
  });
  await sleepScreens();
  await screen("tab-strip", { open: () => onAgents(), expect: [pass.phone ? ".agent-picker" : ".tabstrip .tab", ".lens-pane:not([hidden]) .xterm-screen"] });
  await screen("shell-tab", {
    open: async () => {
      const agentBoxes = pass.phone ? null : await navBoxes();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneN)}&lens=chat` });
      if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 15))) failed("a ?lens=chat link to a shell pane did not land on its terminal");
      check(!(await present(".lens-pane:not([hidden]) .chat-log, .lens-pane:not([hidden]) .review")), "a shell pane shows a chat or the changes");
      check((await count(".topbar .usage-pill")) === 0, "a shell pane draws a usage pill");
      check(await evaluate(`(() => { const nav = document.querySelector(".lens-switch"); return !!nav && nav.classList.contains("is-vacant") && getComputedStyle(nav).visibility === "hidden" && nav.getBoundingClientRect().width > 0; })()`), "a shell pane's lens switch is drawn, or gave up its room");
      if (pass.phone) check((await count(".panel-toggle")) === 0, "a phone draws a Files button");
      else {
        check(await evaluate(`(() => { const el = document.querySelector(".panel-toggle"); if (!el) return false; return el.classList.contains("is-vacant") && getComputedStyle(el).visibility === "hidden" && el.getBoundingClientRect().width > 0 && el.getAttribute("aria-hidden") === "true" && el.inert === true; })()`), "a shell pane's Files button is not drawn unseen and inert with its room kept");
        const shellBoxes = await navBoxes();
        check(sameBox(agentBoxes.lens, shellBoxes.lens) && sameBox(agentBoxes.files, shellBoxes.files) && sameBox(agentBoxes.view, shellBoxes.view), `going from an agent's tab to a shell's moved the lens switch, Files or View: ${JSON.stringify(agentBoxes)} → ${JSON.stringify(shellBoxes)}`);
      }
      if (!(await until(() => evaluate(`new URLSearchParams(location.search).get("lens") === "terminal"`), 3))) failed(`a shell pane's address says lens=${await evaluate(`new URLSearchParams(location.search).get("lens")`)}`);
      check((await count("[role=tabpanel]")) === 0, `a shell pane exposes ${await count("[role=tabpanel]")} tab panels`);
      await key("k", "KeyK", CMD);
      if (!(await until(() => present(".palette-row"), 4))) throw new Error("the palette did not open");
      check(!(await evaluate(`!!document.querySelector('.palette-row[data-entry="lens:chat"], .palette-row[data-entry="lens:changes"], .palette-row[data-entry="split"]')`)), "the palette offers a shell pane its chat, its changes or the split");
      await key("Escape", "Escape");
    },
    expect: [pass.phone ? ".agent-picker" : ".tabstrip .tab"],
    close: async () => {
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back");
    },
  });
  // an agent appearing in a pane: started at a shell's prompt, the terminal stays; an agent's pane a restart passed
  // through a shell goes back to its chat — herdr's agent field played by the browser's dressed roster (desks only)
  if (!pass.phone)
    await screen("agent-in-a-shell", {
      open: async () => {
        const lensShown = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-log, .lens-pane:not([hidden]) .composer") ? "chat" : document.querySelector(".lens-pane:not([hidden]) .xterm-screen") ? "terminal" : ""`);
        const vacant = () => evaluate(`!!document.querySelector(".lens-switch.is-vacant")`);
        await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneN)}&lens=chat` });
        if (!(await until(async () => (await lensShown()) === "terminal", 15))) throw new Error("the shell pane did not come up on its terminal");
        DRESS[paneN] = { agent: "claude", status: "run", title: "claude, typed at the prompt", radar: { state: "working", since: now, last_active: now } };
        if (!(await until(async () => !(await vacant()), 30))) throw new Error("the page never saw the agent start in the shell");
        await sleep(600);
        check((await lensShown()) === "terminal", "an agent started at a shell's prompt turned the pane to its chat");
        check(await evaluate(`new URLSearchParams(location.search).get("lens") === "terminal"`), "the address of a shell an agent started in does not say its terminal");
        delete DRESS[paneN];
        const agentPane = DRESS[paneA1];
        await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=chat` });
        if (!(await until(async () => (await lensShown()) === "chat", 15))) throw new Error("the agent's pane did not come up on its chat");
        DRESS[paneA1] = { ...agentPane, agent: "" };
        if (!(await until(vacant, 30))) throw new Error("the page never saw the agent leave for its restart");
        DRESS[paneA1] = agentPane;
        if (!(await until(async () => !(await vacant()), 30))) throw new Error("the page never saw the agent come back");
        await sleep(600);
        check((await lensShown()) === "chat", "an agent's pane a restart passed through a shell did not go back to its chat");
      },
      expect: [".tabstrip .tab"],
      close: async () => {
        delete DRESS[paneN];
        await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
        if (!(await until(() => present(".pane-area .pane-body"), 15))) failed("the Agents page did not come back");
      },
    });
  await statusBarScreens();
  await screen("new-tab-menu", { open: async () => tap(pass.phone ? ".agent-picker" : ".tab-add"), expect: [".menu"] });
  await screen("view-menu", {
    open: async () => {
      await tap(pass.phone ? ".tools-btn" : ".view-btn");
      if (!(await until(() => present(".menu"), 4))) throw new Error("the View menu did not open");
      const label = pass.lang === "ru" ? "Файлы, которых касался агент" : "Files the agent touched";
      check(!(await evaluate(`[...document.querySelectorAll(".menu .menu-item")].some((row) => row.textContent.trim().startsWith(${JSON.stringify(label)}))`)), "the View menu still offers the files rail row");
    },
    expect: [".menu"],
  });
  if (!pass.phone)
    await screen("nav-palette-rail", {
      open: async () => {
        await onAgents();
        await palette("rail");
        if (!(await until(() => present(".footprint"), 5))) throw new Error("the palette's rail command opened no rail");
        await palette("rail");
        if (!(await until(async () => !(await present(".footprint")), 4))) failed("the palette's rail command did not hide the rail");
        check((await evaluate(`localStorage.getItem("remuda.footprint")`)) === "false", "the palette's rail command did not keep footprint=false");
      },
      expect: [".tabstrip .lens-switch"],
    });
  await screen("chat-lens", { open: async () => palette("lens:chat"), expect: [".lens-pane:not([hidden]) .chat-log, .lens-pane:not([hidden]) .composer"], close: async () => palette("lens:terminal") });
  // the calls the agent was denied without asking, over the composer: one warn line whose count is the disclosure
  // (REM-68) and a dismissal; opened, the reason, the calls and the way to its terminal — collapsed again before the
  // next screen, so no screen after this starts with details left open
  await screen("chat-denied", {
    open: async () => {
      await palette("lens:chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .chat-denied .chat-denied-toggle .chat-denied-head"), 10))) throw new Error("the denied notice is not a line whose count is the disclosure");
      check(await evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-denied")?.classList.contains("warn") === true`), "the denied notice is not in the warn tone");
      check(await evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-denied .chat-denied-more")?.hidden === true`), "the denied calls are shown before the count is pressed");
      const head = await evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-denied .chat-denied-toggle .chat-denied-head")?.textContent ?? ""`);
      const denied = pass.lang === "ru" ? "вызова отклонены" : "calls denied";
      check(/\b2\b/.test(head) && head.includes(denied), `the denied line reads ${JSON.stringify(head)}, not 2 calls denied`);
      await tap(".lens-pane:not([hidden]) .chat-denied .chat-denied-toggle");
      if (!(await until(() => evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-denied .chat-denied-toggle")?.getAttribute("aria-expanded") === "true"`), 4))) failed("the denied count does not say it opened the denied calls");
    },
    expect: [".lens-pane:not([hidden]) .chat-denied-reason", ".lens-pane:not([hidden]) .chat-denied .chat-denied-call", ".lens-pane:not([hidden]) .chat-denied-more .linkish"],
    close: async () => {
      const open = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-denied .chat-denied-toggle")?.getAttribute("aria-expanded") === "true"`);
      if (await open()) {
        await tap(".lens-pane:not([hidden]) .chat-denied .chat-denied-toggle");
        if (!(await until(async () => !(await open()), 4))) failed("the denied details did not collapse before the next screen");
        check(await evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-denied .chat-denied-more")?.hidden === true`), "the denied calls stay shown after the count collapsed them");
      }
      await palette("lens:terminal");
    },
  });
  // the event timeline over the chat: the recorded events, the worth-a-look list and the jump to its turn
  await screen("chat-timeline", {
    open: async () => {
      timelineChat = true;
      timelineOn = false;
      await palette("lens:chat");
      if (pass.phone && !(await evaluate(`!!document.querySelector(".lens-pane:not([hidden]) .timeline-track")`))) {
        timelineOn = true;
        await palette("timeline");
      }
      if (!(await until(() => evaluate(`document.querySelectorAll(".lens-pane:not([hidden]) .timeline-track .timeline-mark.is-failure, .lens-pane:not([hidden]) .timeline-track .timeline-mark.is-retry").length > 0`), 20))) throw new Error("the chat lens draws no timeline of recorded events");
      const words = await evaluate(`document.querySelector(".lens-pane:not([hidden]) .timeline-words")?.textContent ?? ""`);
      check(words.trim() !== "", "the timeline's line under the track says nothing");
      await tap(".lens-pane:not([hidden]) .timeline-events-btn");
      if (!(await until(() => present(".timeline-popover .timeline-event.is-retry") && present(".timeline-popover .timeline-event.is-fixed"), 6))) throw new Error("Events does not list the retry and the failure it fixed");
      const kinds = await evaluate(`[...document.querySelectorAll(".timeline-popover .timeline-event")].every((row) => (row.querySelector(".timeline-event-kind")?.textContent ?? "").trim() !== "")`);
      check(kinds, "a listed event says no kind word");
      const out = await evaluate(`document.querySelector(".timeline-popover .timeline-event.is-fixed .timeline-event-out")?.textContent ?? ""`);
      check(out.includes("--- FAIL: TestScreens"), `the failed row's output says ${JSON.stringify(out)}`);
    },
    expect: [".timeline-popover .timeline-event.is-retry", ".timeline-popover .timeline-event.is-fixed"],
    close: async () => {
      await tap(".timeline-popover .timeline-event.is-retry");
      if (!(await until(() => present('.chat-log .turn.turn-hit[data-ids~="e2e-rb-answer"]'), 6))) failed("a press on the retry row does not hit its turn");
      const inside = await evaluate(`(() => {
        const turn = document.querySelector('.chat-log .turn.turn-hit[data-ids~="e2e-rb-answer"]');
        const log = document.querySelector(".chat-log");
        if (!turn || !log) return false;
        const t = turn.getBoundingClientRect();
        const l = log.getBoundingClientRect();
        return t.top < l.bottom && t.bottom > l.top;
      })()`);
      check(inside, "the retry's turn is not in the log's view");
      await sleep(300); // the closed list's focus restore settles a tick after the tap
      // the track is one tab stop: End picks the last stretch and speaks it, Enter lists it, Escape closes and gives the focus back
      await evaluate(`document.querySelector(".lens-pane:not([hidden]) .timeline-track")?.focus()`);
      await key("End", "End");
      if (!(await until(async () => ((await evaluate(`document.querySelector(".lens-pane:not([hidden]) .timeline .sr-only[aria-live]")?.textContent ?? ""`)) ?? "").trim() !== "", 4))) failed("End on the track says no stretch");
      await activate();
      if (!(await until(() => evaluate(`document.querySelector(".timeline-popover")?.contains(document.activeElement) === true`), 4))) failed("Enter on the track opens no list");
      await key("Escape", "Escape");
      if (!(await until(() => evaluate(`document.activeElement === document.querySelector(".lens-pane:not([hidden]) .timeline-track")`), 2))) failed("Escape does not return the focus to the track");
      // a press on the track while a list is open picks that stretch and keeps the list open on it
      await activate();
      if (!(await until(() => evaluate(`document.querySelector(".timeline-popover")?.contains(document.activeElement) === true`), 4))) failed("Enter on the track opens no list");
      const spot = await evaluate(`(() => { const r = document.querySelector(".lens-pane:not([hidden]) .timeline-track").getBoundingClientRect(); return [r.left + 4, r.top + r.height / 2]; })()`);
      await press(spot);
      if (!(await until(() => present(".timeline-popover .timeline-event.is-prompt"), 4))) failed("a press on the track while a list is open does not pick that stretch");
      await key("Escape", "Escape");
      await sleep(300);
      // under reduced motion the timeline runs no animation of its own and a listed failure still jumps to its turn
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await tap(".lens-pane:not([hidden]) .timeline-events-btn");
      if (!(await until(() => present(".timeline-popover .timeline-event.is-failure"), 5))) failed("Events does not open under reduced motion");
      await sleep(250); // the popover takes a frame to sit where it belongs
      await key("ArrowDown", "ArrowDown");
      check(await evaluate(`document.activeElement?.classList.contains("timeline-event") === true && document.activeElement.className.includes("is-failure")`), "ArrowDown does not walk to the next row of the list");
      await tap(".timeline-popover .timeline-event.is-failure");
      if (!(await until(() => present('.chat-log .turn.turn-hit[data-ids~="e2e-rb-answer"]'), 6))) failed("a press on the failure row under reduced motion does not hit its turn");
      await sleep(350);
      const still = await evaluate(`document.querySelector(".timeline")?.getAnimations({ subtree: true }).length ?? 0`);
      check(still === 0, `the timeline runs ${still} animations under reduced motion`);
      await send("Emulation.setEmulatedMedia", { features: [] });
      if (timelineOn) await palette("timeline");
      timelineChat = false;
      await palette("lens:terminal");
    },
  });
  // an answer whose changes the cockpit kept offers Undo this turn in its ⋯ menu, which opens the undo on that very turn
  await screen("chat-undo", {
    open: async () => {
      undoChat = true;
      await palette("lens:chat");
      if (!(await until(() => present('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-undo-answer"] > .turn-head .turn-more'), 20))) throw new Error("the answer's ⋯ offers no Undo this turn");
      await tap('.lens-pane:not([hidden]) .chat-log .turn[data-ids~="e2e-undo-answer"] > .turn-head .turn-more');
      if (!(await until(() => present('.menu .menu-item[data-item="undo"]'), 3))) throw new Error("the answer's ⋯ menu has no Undo this turn row");
      await tap('.menu .menu-item[data-item="undo"]');
    },
    expect: [".modal .undo-files"],
    close: async () => {
      undoChat = false;
      await closeAll();
      await palette("lens:terminal");
    },
  });
  // the chat's own: an answer's calls as one card, a message sent while the agent worked in its turn, its last call
  // still running and the spinner's progress over the composer — then the prompts list beside the log (a sheet on a
  // phone) with a card opened in place
  await screen("chat-working", {
    open: async () => {
      promptsChat = true;
      await palette("lens:chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .part-sent"), 20))) throw new Error("the message sent while the agent worked is not in its turn");
      await evaluate(`(() => { const log = document.querySelector(".lens-pane:not([hidden]) .chat-log"); if (log) log.scrollTop = log.scrollHeight; })()`);
      if (!(await until(() => evaluate(`!!document.querySelector(".lens-pane:not([hidden]) .chat-progress")?.textContent.includes("Refactoring")`), 10))) failed("the progress line does not say what the spinner says");
    },
    expect: [".lens-pane:not([hidden]) .tool-card .tool-spin", ".lens-pane:not([hidden]) .part-sent .part-sent-mark", ".lens-pane:not([hidden]) .chat-progress"],
    close: async () => {},
  });
  // the progress line's clock ticks outside every live region; the chat's one hidden status region stays quiet while
  // the time changes and says what changed: the spinner's verb, the agent asking, the turn finished
  {
    const line = await evaluate(`(() => { const p = document.querySelector(".lens-pane:not([hidden]) .chat-progress"); return !!p && !p.hasAttribute("role") && !p.hasAttribute("aria-live") && !p.closest("[role=status], [aria-live]"); })()`);
    check(line, "the progress line with its ticking clock is or lies inside a live region");
    check((await count(".lens-pane:not([hidden]) .sr-only[role=status]")) === 1, `the shown chat has ${await count(".lens-pane:not([hidden]) .sr-only[role=status]")} hidden status regions, not one`);
    check(
      await evaluate(`(() => { const shells = document.querySelector(".lens-pane:not([hidden]) .chat-shells"); return !shells || (!shells.hasAttribute("role") && !!shells.querySelector(".chat-shells-count[role=status]")); })()`),
      "the shells line is a live region, or its count is not",
    );
    const said = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .sr-only[role=status]")?.textContent ?? ""`);
    const ticking = () => evaluate(`document.querySelector(".lens-pane:not([hidden]) .chat-progress-words")?.textContent ?? ""`);
    const [before, at] = [await said(), await ticking()];
    check(before === "Refactoring…", `the chat's status region says ${JSON.stringify(before)}, not the spinner's verb`);
    if (!(await until(async () => (await ticking()) !== at, 5))) failed("the progress line's time does not tick");
    check((await said()) === before, `the ticking clock changed the chat's status region to ${JSON.stringify(await said())}`);
  }
  // REM-48: the finished calls of a run fold behind one summary line — a failure a later identical call fixed among
  // them, the live turn's call still showing its spinner; opening the line brings the run back and the failed call to
  // its own output, and the open find bar shows every fold while the person's own choice wins once it closes
  await screen("chat-tools", {
    open: async () => {
      promptsChat = true;
      if (!(await present(".lens-pane:not([hidden]) .chat-log"))) await palette("lens:chat");
      if (!(await until(() => present(".lens-pane:not([hidden]) .tool-fold > summary"), 20))) throw new Error("the answer's finished calls are not folded behind one line");
      const line = await evaluate(`document.querySelector(".lens-pane:not([hidden]) .tool-fold > summary")?.textContent ?? ""`);
      const fixed = pass.lang === "ru" ? "исправлена повтором" : "fixed on retry";
      check(/\b4\b/.test(line) && line.includes("Read") && line.includes("Bash") && line.includes(fixed), `the fold line reads ${JSON.stringify(line)}, not 4 calls with the failure fixed on retry`);
      check(await evaluate(`document.querySelector(".lens-pane:not([hidden]) .tool-mark.is-failed") === null`), "the failed call is shown before its run is opened");
      check(await present(".lens-pane:not([hidden]) .tool-card .tool-spin"), "the running call is not shown beside the folded run");
      await tap(".lens-pane:not([hidden]) .tool-fold > summary");
      if (!(await until(() => present(".lens-pane:not([hidden]) .tool-fold[open] .tool-mark.is-failed"), 5))) throw new Error("opening the fold does not show the failed call");
      const names = await evaluate(`[...document.querySelectorAll(".lens-pane:not([hidden]) .tool-fold .tool-call .tool-name")].map((e) => e.textContent)`);
      check(JSON.stringify(names) === JSON.stringify(["Read", "Edit", "Bash", "Bash"]), `opening the fold lists ${JSON.stringify(names)}, not the run's four calls in order`);
      await tap(".lens-pane:not([hidden]) .tool-fold .tool-call.is-failed > .tool-row > summary");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".lens-pane:not([hidden]) .tool-fold .tool-call.is-failed .tool-io")].some((e) => e.textContent.includes("--- FAIL: TestPrompts"))`), 5))) failed("the failed call's own output is not reachable inside the opened fold");
      await palette("find");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".lens-pane:not([hidden]) .tool-fold")].every((d) => d.open)`), 5))) failed("the open find bar did not show every fold");
      if (!(await until(() => evaluate(`document.activeElement?.matches?.(".find-bar input") === true`), 4))) failed("the find bar did not take the focus");
      await key("Escape", "Escape");
      if (!(await until(() => evaluate(`document.querySelector(".lens-pane:not([hidden]) .find-bar") === null`), 4))) failed("Escape did not close the find bar");
      check(await evaluate(`document.querySelector(".lens-pane:not([hidden]) .tool-fold")?.open === true`), "closing the find bar closed the fold the person had opened");
    },
    expect: [".lens-pane:not([hidden]) .tool-fold[open] .tool-mark.is-failed", ".lens-pane:not([hidden]) .tool-fold .tool-call.is-failed .tool-io", ".lens-pane:not([hidden]) .tool-card .tool-spin"],
    close: async () => {},
  });
  if (!pass.phone) await chatFocusScreens();
  // REM-61: the prompts list is the inspector's Prompts tab — the same area beside the log at a desk, the bottom
  // sheet on a phone — never a column of its own
  await screen("chat-prompts", {
    open: async () => {
      promptsChat = true;
      if (!(await present(".lens-pane:not([hidden]) .chat-log"))) await palette("lens:chat"); // the screen before left it on
      if (!(await until(() => present(".lens-pane:not([hidden]) .tool-card"), 20))) throw new Error("the answer's calls are not one card");
      // a hand in the composer as a person pressing ⌘K has: the palette's opener, and so the sheet's way back
      await evaluate(`document.querySelector(".lens-pane:not([hidden]) .composer textarea")?.focus()`);
      await palette("prompts");
      if (!(await until(() => present(".prompts .prompt"), 10))) throw new Error("the prompts list did not open");
      check((await count(".chat-main > .prompts")) === 0, "the prompts list is still a column beside the log");
      check((await count(".prompts-scrim")) === 0, "the prompts list draws a scrim of its own");
      if (pass.phone) {
        if (!(await until(() => present(".modal.inspector-sheet .footprint.is-sheet"), 5))) failed("the prompts opened no bottom sheet on the phone");
        check(await evaluate(`!!document.querySelector(".modal.inspector-sheet .footprint")?.contains(document.activeElement)`), "the sheet did not take the focus");
      } else {
        check((await count(".pane-body > .footprint")) === 1, `the desk draws ${await count(".pane-body > .footprint")} inspectors beside the lenses, not one`);
        check(await evaluate(`document.querySelector('.pane-body > .footprint [data-tab="prompts"]')?.getAttribute("aria-selected") === "true"`), "the inspector's Prompts tab is not the one shown");
      }
      await tap(".prompts .prompt:nth-child(2) .prompt-head");
      if (!(await until(() => present(".prompts .prompt.is-open .prompt-reply"), 5))) failed("a card of the prompts list did not open in place");
    },
    expect: [".lens-pane:not([hidden]) .tool-fold", ".prompts .prompt.is-live .prompt-working", ".prompts .prompt.is-open .prompt-reply"],
    close: async () => {
      if (pass.phone) {
        if (await present(".footprint-close")) await tap(".footprint-close");
        if (!(await until(async () => !(await present(".modal.inspector-sheet")), 4))) failed("the sheet's × did not close the prompts list");
        check(await evaluate(`document.activeElement !== document.body`), "closing the sheet left the focus on the page's body");
      } else {
        if (await present(".prompts")) await palette("prompts");
        if (!(await until(async () => !(await present(".footprint")), 4))) failed("the Prompts switch did not close the inspector");
        check((await evaluate(`localStorage.getItem("remuda.footprint")`)) === "false", "hiding the prompts through its switch did not keep footprint=false");
      }
      promptsChat = false;
      await palette("lens:terminal");
    },
  });
  if (pass.phone) {
    await phoneWidthScreens();
    await phoneHeaderScreens();
    await phoneChatScreens();
  } else await layoutTransitions();
  if (!pass.phone)
    await screen("split-view", {
      open: async () => {
        await palette("split");
        check(await evaluate(`document.getElementById("lens-tab-chat")?.getAttribute("aria-selected") === "true" && document.getElementById("lens-tab-terminal")?.getAttribute("aria-selected") === "true"`), "in the split both shown lenses are not read as selected");
        check(await evaluate(`document.querySelector(".lens-switch")?.getAttribute("aria-multiselectable") === "true"`), "the split's lens switch does not say it holds more than one selected lens");
      },
      expect: [".split-chat", ".split-terminal"],
      close: async () => {
        await palette("split");
        check(await evaluate(`!document.querySelector(".lens-switch")?.hasAttribute("aria-multiselectable")`), "the lens switch still says multiselectable once the split is closed");
        check((await count(".lens-switch [role=tab][aria-selected=true]")) === 1, "once the split is closed, not exactly one lens is selected");
      },
    });
  // the header's lens switch with the keyboard: one Tab stop on the selected lens, ← → Home End walk the enabled lenses
  // without opening one, ↵ opens the one in focus, and the keyboard sheet it opened gives the focus back to its tab
  if (!pass.phone)
    await screen("lens-keys", {
      open: async () => {
        await onAgents();
        await palette("lens:chat");
        if (!(await until(() => present(".lens-pane:not([hidden]) .composer"), 10))) throw new Error("the agent's chat lens did not come up for its keys");
        const focused = () => evaluate(`document.activeElement?.id ?? ""`);
        const address = () => evaluate(`new URLSearchParams(location.search).get("lens")`);
        await evaluate(`document.querySelector(".tabstrip .view-btn")?.focus()`);
        await key("Tab", "Tab", 8);
        if (!(await until(async () => (await focused()) === "lens-tab-chat", 3))) return failed(`Shift+Tab from the View button lands on ${JSON.stringify(await focused())}, not the selected Chat lens`);
        await key("ArrowRight", "ArrowRight");
        if (!(await until(async () => (await focused()) === "lens-tab-terminal", 3))) return failed(`→ from Chat focuses ${JSON.stringify(await focused())}, not Terminal`);
        check(await present(".lens-pane:not([hidden]) .composer"), "→ alone left the chat lens");
        check(!(await present(".lens-pane:not([hidden]) .xterm-screen")), "→ alone attached the terminal");
        check((await address()) === "chat", `→ alone moved the address's lens to ${await address()}`);
        await key("End", "End");
        if (!(await until(async () => (await focused()) === "lens-tab-git", 3))) return failed(`End focuses ${JSON.stringify(await focused())}, not Git`);
        await key("Home", "Home");
        if (!(await until(async () => (await focused()) === "lens-tab-chat", 3))) return failed(`Home focuses ${JSON.stringify(await focused())}, not Chat`);
        await key("ArrowLeft", "ArrowLeft");
        if (!(await until(async () => (await focused()) === "lens-tab-git", 3))) return failed(`← from Chat wraps to ${JSON.stringify(await focused())}, not Git`);
        await key("ArrowDown", "ArrowDown");
        await sleep(150);
        check((await focused()) === "lens-tab-git", `↓ on a lens tab moved the focus to ${JSON.stringify(await focused())}`);
        check((await address()) === "chat", `↓ moved the address's lens to ${await address()}`);
        check(
          await evaluate(`(() => { const rings = [...document.querySelectorAll(".lens-switch :focus-visible")]; const el = rings[0]; return rings.length === 1 && el?.id === "lens-tab-git" && getComputedStyle(el).outlineStyle !== "none" && getComputedStyle(el).zIndex === "1"; })()`),
          "the lens tab in focus does not wear the one visible ring, drawn over its neighbours",
        );
        await activate();
        if (!(await until(() => evaluate(`!!document.getElementById("lens-panel-git") && !document.getElementById("lens-panel-git").hidden`), 8))) return failed("↵ on the Git lens tab did not open the Git lens");
        check((await focused()) === "lens-tab-git", `after ↵ the focus is on ${JSON.stringify(await focused())}, not the Git lens tab`);
        check(
          await evaluate(`(() => { const tabs = [...document.querySelectorAll(".lens-switch [role=tab]")]; return tabs.length === 4 && tabs.every((b) => b.getAttribute("aria-selected") === String(b.id === "lens-tab-git") && b.tabIndex === (b.id === "lens-tab-git" ? 0 : -1)); })()`),
          "after ↵ the lens tabs' selected and tab stop states do not match the Git lens",
        );
        const controls = await evaluate(`[...document.querySelectorAll(".lens-switch [role=tab]")].map((b) => b.id + ":" + b.getAttribute("aria-controls")).join(",")`);
        check(controls === "lens-tab-chat:lens-panel-chat,lens-tab-terminal:lens-panel-terminal,lens-tab-changes:lens-panel-changes,lens-tab-git:lens-panel-git", `the lens tabs do not name their panels: ${controls}`);
        check(
          await evaluate(`(() => { const p = document.getElementById("lens-panel-git"); return !!p && p.getAttribute("role") === "tabpanel" && p.getAttribute("aria-labelledby") === "lens-tab-git" && !p.hidden; })()`),
          "the shown Git panel is not a tabpanel labelled by its tab",
        );
        await key("Tab", "Tab");
        await sleep(150);
        check(await evaluate(`!document.activeElement?.closest?.(".lens-switch")`), "Tab from a lens tab stays inside the switch");
        check(await evaluate(`document.activeElement?.classList?.contains("view-btn") === true`), `Tab from a lens tab lands on ${await evaluate("document.activeElement?.className")}, not the View button beside it`);
        await key("Tab", "Tab", 8);
        if (!(await until(async () => (await focused()) === "lens-tab-git", 3))) return failed(`Shift+Tab back lands on ${JSON.stringify(await focused())}, not the selected Git lens`);
        await key("?", "Slash", 8);
        if (!(await until(() => present(".modal"), 4))) return failed("? on a lens tab did not open the keyboard sheet");
        await key("Escape", "Escape");
        if (!(await until(async () => (await focused()) === "lens-tab-git", 4))) return failed(`closing the keyboard sheet left the focus on ${JSON.stringify(await focused())}, not the Git lens tab`);
      },
      expect: [".lens-switch [role=tab]", "#lens-panel-git", ".lens-pane:not([hidden])"],
      close: async () => {
        await palette("lens:terminal");
      },
    });
  await changesScreens();
  await gitScreens();
  await filesScreens();
  await screen("previews", {
    open: async () => {
      await onAgents();
      await palette("previews");
      if (!(await until(() => evaluate(`[...document.querySelectorAll(".modal .preview-row")].some((r) => r.textContent.includes("${devPort}"))`), 20))) failed(`the previews dialog does not list the dev server's port ${devPort}`);
    },
    expect: [".modal .preview-row"],
  });
  await screen("triggers", {
    open: async () => {
      await onAgents();
      await palette("triggers-here");
      if (!(await until(async () => (await count(".modal .trigger-row")) === 2, 15))) failed(`the triggers dialog lists ${await count(".modal .trigger-row")} rules for the folder, not 2`);
      await tap(".modal .trigger-row .btn");
      if (!(await until(() => present(".modal .trigger-form"), 5))) failed("a trigger's form did not open");
    },
    expect: [".modal .trigger-form", ".modal .trigger-try"],
  });
  await sceneScreens();
  await prScreens({ screen, palette, tap, present, until, evaluate, count, failed, check, onAgents, sleep });
  // a GitLab merge request's failed jobs: the card's badge menu opens the dialog of its head and child pipelines, a job
  // unfolds to its reason and the end of its log on demand (the "!9" badge is dressed on the notes workspace's pane)
  await screen("pr-pipeline", {
    open: async () => {
      await onAgents();
      await sidebarOpen();
      DRESS[paneN] = {
        agent: "claude",
        status: "run",
        title: "Inspect the failed jobs",
        radar: { state: "working", since: now, last_active: now },
        pr: {
          url: "https://gitlab.example.com/team/app/-/merge_requests/9",
          label: "MR !9",
          status: { title: "Draw the failed jobs", state: "OPEN", draft: false, mergeable: "MERGEABLE", review: "", checks: { total: 2, pass: 1, fail: 1, pending: 0, skipped: 0 }, at: iso(now) },
        },
      };
      const badgeOf = `[...document.querySelectorAll('.ws-pr')].find((b) => b.querySelector('.ws-pr-num')?.textContent === '!9')`;
      const cardOf = `[...document.querySelectorAll('.ws-item')].find((item) => item.querySelector('.ws-pr-num')?.textContent === '!9')`;
      if (!(await until(() => evaluate(`!!${badgeOf}`), 30))) throw new Error("the card of MR !9 never came");
      const notesHead = `[...document.querySelectorAll('.ws-folder-head')].find((h) => h.querySelector('.ws-folder-name')?.textContent === 'notes')`;
      if (await evaluate(`!!${notesHead}?.closest('.ws-folder.folded')`)) await tap(await mark(notesHead, "notes-folder"));
      await tap(await mark(badgeOf, "mr-badge"));
      if (!(await until(() => present("[role=menu] [role=menuitem]"), 2))) {
        // a touch screen's tap on the badge opens the card's details; the workspace's ⋯ menu offers the same row
        await key("Escape", "Escape");
        await sleep(250);
        await tap(await mark(`${cardOf}?.querySelector('.ws-menu-btn')`, "mr-menu"));
      }
      const row = `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((i) => i.textContent.includes(${JSON.stringify(pass.lang === "ru" ? "Упавшие задания MR !9" : "Failed jobs of MR !9")}))`;
      if (!(await until(() => evaluate(`!!${row}`), 3))) throw new Error("the merge request's menu offers no failed jobs");
      await tap(await mark(row, "pipeline-row"));
      if (!(await until(() => present(".pr-pipeline .pr-group"), 6))) throw new Error("the failed jobs dialog did not open");
      check((await count(".pr-pipeline .pr-check-name")) === 4, `the dialog lists ${await count(".pr-pipeline .pr-check-name")} failed jobs, not the head's three and the child's one`);
      check(
        await evaluate(`!![...document.querySelectorAll(".pr-pipeline .pr-check-row")].find((r) => r.textContent.includes("audit"))?.querySelector(".is-dim")`),
        "a failure allowed to fail is not drawn skipped",
      );
      await evaluate(`[...document.querySelectorAll('.pr-pipeline .pr-check-name')].find((b) => b.textContent.trim() === 'unit')?.click()`);
      if (!(await until(() => present(".pr-pipeline .pr-check-body"), 4))) failed("a failed job does not unfold");
      const show = pass.lang === "ru" ? "Показать конец лога" : "Show the end of the log";
      await evaluate(`[...document.querySelectorAll('.pr-pipeline .pr-check-body .linkish')].find((b) => b.textContent.includes(${JSON.stringify(show)}))?.click()`);
      if (!(await until(() => present(".pr-pipeline .pr-log"), 6))) failed("the end of the log does not load on demand");
    },
    expect: [".pr-pipeline .pr-group", ".pr-pipeline .pr-check-name", ".pr-pipeline .pr-log"],
    close: async () => {
      delete DRESS[paneN];
      await closeAll();
    },
  });
  await issueScreens();
  await repoScreens();
  await screen("float-terminal", {
    open: async () => {
      await key("`", "Backquote", 2);
    },
    expect: [".float-term"],
    settle: 1200,
    close: async () => {
      await key("`", "Backquote", 2);
      await sleep(300);
    },
  });
  await screen("sharing", {
    open: async () => {
      await palette("sharing");
      await tap(".sharing-chip");
    },
    expect: [".sharing-chip", ".menu"],
    close: async () => {
      await closeAll();
      await palette("sharing");
    },
  });
  await screen("icon-dialog", { open: async () => palette("folder-icon"), expect: [".icon-dialog"], settle: 800, close: async () => {} });
  for (const [i, tab] of ["automatic", "emoji", "site", "picture"].entries())
    await screen(`icon-dialog-${tab}`, {
      open: async () => {
        await evaluate(`[...document.querySelectorAll('.icon-dialog .fv-tabs button')][${i}]?.click()`);
      },
      expect: [".icon-dialog"],
      settle: 500,
      close: async () => (i === 3 ? closeAll() : undefined),
    });

  // ---- the Jira mode: the search first, the JQL behind Filter, the list's states, a long issue and the launch foot ----
  const sessionsNow = async () => (await api("GET", "/api/roster")).machines.reduce((n, m) => n + (m.sessions?.length ?? 0), 0);
  const sessionsBefore = await sessionsNow();
  await setPref("jira.jql", "");
  await setPref("jira.start", {});
  // jiraField sets a controlled field the way typing does: its own value setter, then the input event React hears
  const jiraField = (selector, text) =>
    evaluate(`(() => { const field = document.querySelector(${JSON.stringify(selector)}); if (!field) return false; const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(field, ${JSON.stringify(text)}); field.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  const jiraRows = () => count(".tasks-list .jira-row:not(.is-skeleton)");
  const jiraKeys = () => evaluate(`[...document.querySelectorAll(".tasks-list .jira-row .jira-key")].map((k) => k.textContent).join(",")`);
  const jiraWords = () => evaluate(`(document.querySelector(".jira-filter-btn")?.textContent ?? "").trim()`);
  const jiraEnter = async (jql) => {
    await jiraField("#jira-filter textarea", jql);
    await evaluate(`document.querySelector("#jira-filter textarea")?.focus()`);
    await sleep(60);
    await key("Enter", "Enter");
  };
  const jiraNotice = () => evaluate(`document.querySelector(".tasks-notice")?.textContent ?? ""`);
  let jiraDefaultWords = "";

  await screen("jira-list", {
    open: async () => {
      if (pass.phone) await palette("mode:jira");
      else await tap('.rail-btn[aria-label="Jira"]');
      if (!(await until(() => present(".jira-search input"), 8))) throw new Error("the Jira mode shows no search field");
      if (!pass.phone) check(await evaluate(`document.activeElement === document.querySelector(".jira-search input")`), "the search field did not take the focus at a desk");
      if (!(await until(async () => (await jiraRows()) === 3, 10))) throw new Error(`the Jira list shows ${await jiraRows()} rows, not 3`);
      jiraDefaultWords = await jiraWords();
      check((await evaluate(`document.querySelector(".jira-filter-btn")?.getAttribute("aria-expanded")`)) === "false", "the filter is open on entry");
      check(!(await present(".jira-filter-dot")), "a custom filter shows though none is set");
    },
    expect: [".tasks-list .jira-row", ".jira-row .jira-row-meta", ".jira-filter-btn"],
    close: async () => {},
  });
  await screen("jira-search-key", {
    open: async () => {
      await jiraField(".jira-search input", "rem-2");
      if (!(await until(async () => (await jiraRows()) === 1 && (await jiraKeys()) === "REM-2", 8))) throw new Error(`searching rem-2 lists ${await jiraKeys()}`);
      await tap(".jira-search .icon-btn");
      if (!(await until(async () => (await jiraRows()) === 3, 8))) throw new Error(`clearing the search lists ${await jiraRows()} rows, not 3`);
      check(await evaluate(`document.activeElement === document.querySelector(".jira-search input")`), "clearing the search left the focus away from it");
    },
    expect: [".tasks-list .jira-row"],
    close: async () => {},
  });
  await screen("jira-search-text", {
    open: async () => {
      await jiraField(".jira-search input", "markdown parser");
      if (!(await until(async () => (await jiraRows()) === 1 && (await jiraKeys()) === "REM-2", 8))) throw new Error(`searching the words lists ${await jiraKeys()}`);
      await jiraField(".jira-search input", "zzzz-nothing");
      if (!(await until(() => present(".tasks-list .empty-state"), 8))) throw new Error("a search with no match shows no empty state");
      check(!(await present(".notice.error")), "a nothing-matches state shows under an error");
      check((await jiraRows()) === 0, "rows stand beside the empty state");
    },
    expect: [".tasks-list .empty-state"],
    settle: 400,
    close: async () => {
      await jiraField(".jira-search input", "");
      await until(async () => (await jiraRows()) === 3, 8);
    },
  });
  await screen("jira-filter", {
    open: async () => {
      await tap(".jira-filter-btn");
      if (!(await until(() => present("#jira-filter textarea"), 4))) throw new Error("the Filter button opens no JQL field");
      check(await evaluate(`document.activeElement === document.querySelector("#jira-filter textarea")`), "the JQL field did not take the focus");
      check((await evaluate(`document.querySelector(".jira-filter-btn")?.getAttribute("aria-expanded")`)) === "true", "the Filter button does not say the filter is open");
      await jiraEnter("project = REM ORDER BY key ASC");
      if (!(await until(async () => (await present(".jira-filter-dot")) && (await jiraRows()) === 3, 8))) throw new Error("applying the JQL marks no custom filter");
      check((await jiraWords()) !== jiraDefaultWords, `the Filter button still reads ${JSON.stringify(await jiraWords())} for a custom JQL`);
      check((await count("#jira-filter .btn")) >= 1, "a custom JQL offers no Reset");
    },
    expect: ["#jira-filter textarea", ".jira-filter-dot"],
    close: async () => {},
  });
  await screen("jira-invalid", {
    open: async () => {
      await jiraEnter("project = NOPE");
      if (!(await until(() => present(".tasks-notice"), 8))) throw new Error("an invalid JQL shows no error");
      check((await jiraNotice()).includes("NOPE"), `the error does not carry Jira's words: ${JSON.stringify(await jiraNotice())}`);
      check((await count(".tasks-notice .jira-notice-actions .btn")) === 3, "the error notice does not offer Retry, Edit filter and Reset filter");
      check((await jiraRows()) === 0, "rows stand under the error");
      check(!(await present(".tasks-list .empty-state")), "a nothing-matches state shows under the error");
    },
    expect: [".tasks-notice.error"],
    close: async () => {},
  });
  await screen("jira-down", {
    open: async () => {
      await jiraEnter("project = DOWN");
      if (!(await until(async () => /503/.test(await jiraNotice()), 10))) throw new Error(`a down site shows no error naming 503: ${JSON.stringify(await jiraNotice())}`);
      check(!(await present(".tasks-list .empty-state")), "a nothing-matches state shows under the error");
    },
    expect: [".tasks-notice.error"],
    close: async () => {},
  });
  await screen("jira-reset", {
    open: async () => {
      // the notice's last button is Reset filter
      await tap(".tasks-notice .jira-notice-actions .btn:last-child");
      if (!(await until(async () => (await jiraRows()) === 3 && !(await present(".jira-filter-dot")), 8))) throw new Error("Reset filter did not return to the default list");
      check((await jiraWords()) === jiraDefaultWords, `the Filter button still reads ${JSON.stringify(await jiraWords())} after Reset`);
      check((await evaluate(`document.querySelector("#jira-filter textarea")?.value ?? ""`)) === "", "the JQL field still holds the old JQL after Reset");
      // focus and leave the field: nothing old applies again
      await evaluate(`document.querySelector("#jira-filter textarea")?.focus()`);
      await evaluate(`document.querySelector("#jira-filter textarea")?.blur()`);
      await sleep(400);
      check((await jiraRows()) === 3 && !(await present(".jira-filter-dot")), "leaving the JQL field applied the old JQL again");
      await tap(".jira-filter-btn");
      if (!(await until(async () => !(await present("#jira-filter textarea")), 4))) throw new Error("the Filter button closes no disclosure");
    },
    expect: [".tasks-list .jira-row"],
    close: async () => {},
  });
  await screen("jira-long", {
    open: async () => {
      await evaluate(`[...document.querySelectorAll(".tasks-list .jira-row")].find((r) => r.querySelector(".jira-key")?.textContent === "REM-3")?.click()`);
      if (!(await until(() => present(".jira-detail .md"), 8))) throw new Error("the long issue does not open");
      await sleep(300);
      check(await evaluate(`(() => { const d = document.querySelector(".jira-detail"); return !!d && d.scrollHeight > d.clientHeight + 1; })()`), "the long description does not overflow the panel");
      const foot = await evaluate(`(() => { const b = document.querySelector(".jira-foot .btn.primary"); if (!b) return null; const r = b.getBoundingClientRect(); const d = document.querySelector(".jira-detail").getBoundingClientRect(); return { bottom: r.bottom, left: r.left, right: r.right, h: innerHeight, w: innerWidth, top: d.top, floor: d.bottom }; })()`);
      check(foot && foot.bottom <= foot.h + 0.5 && foot.left >= 0 && foot.right <= foot.w + 0.5, `the launch button is not in the viewport: ${JSON.stringify(foot)}`);
      if (pass.phone) check(foot && foot.top <= 0.5 && foot.floor >= foot.h - 0.5, `the phone's issue panel does not cover the screen: ${JSON.stringify(foot)}`);
      check(await present(".jira-start-why"), "a missing repository pick shows no reason");
      check(await evaluate(`document.querySelector(".jira-foot .btn.primary")?.disabled === true`), "Start agent is enabled with no repository chosen");
      check(await evaluate(`document.querySelector(".jira-detail .tasks-detail-head .icon-btn:not(.tasks-close)")?.disabled === false`), "Open in Jira is disabled on a loaded issue");
    },
    expect: [".jira-detail .md", ".jira-foot"],
    settle: 400,
    close: async () => {},
  });
  await screen("jira-send-menu", {
    open: async () => {
      await tap(".jira-send");
      if (!(await until(() => present(".menu .menu-item"), 4))) throw new Error("Send to an agent opens no menu");
      check((await count(".menu .menu-item")) === 2, `the Send menu offers ${await count(".menu .menu-item")} rows, not two`);
      check(!(await present(".modal")), "the Send menu opened a dialog by itself");
    },
    expect: [".menu .menu-item"],
    settle: 300,
    close: async () => {
      await key("Escape", "Escape");
      await sleep(200);
    },
  });
  await screen("jira-start", {
    open: async () => {
      // back to REM-1: the long issue above is open
      await evaluate(`[...document.querySelectorAll(".tasks-list .jira-row")].find((r) => r.querySelector(".jira-key")?.textContent === "REM-1")?.click()`);
      if (!(await until(() => evaluate(`document.querySelector(".jira-detail .jira-title")?.textContent?.startsWith("Replace remuda's own task list") === true`), 6))) throw new Error("REM-1 does not open");
      // where the agent starts is the person's pick: nothing is preselected until one was saved for the issue's project
      await tap(".jira-place .sel");
      if (!(await until(() => present(".sel-pop .sel-opt"), 4))) failed("the Jira detail offers no repository to start in");
      await tap(".sel-pop .sel-opt");
      if (!(await until(async () => !(await present(".jira-start-why")) && (await evaluate(`document.querySelector(".jira-foot .btn.primary")?.disabled === false`)), 4))) throw new Error("picking a repository leaves the reason up or Start agent disabled");
      // the checkout's fetch may leave an error toast over the actions (the seeded remote wants a login): it is put
      // away first, as a person would, so the press reaches the button under it
      await dismissNotice();
      await tap(".jira-detail .jira-actions .btn.primary");
      if (!(await until(() => present(".modal"), 6))) failed("Start agent opens no worktree dialog");
      const branch = await evaluate(`document.querySelector(".modal input.mono")?.value ?? ""`);
      check(branch.startsWith("rem-1-"), `the dialog's branch is ${JSON.stringify(branch)}, not the issue's`);
      const repository = await evaluate(`document.querySelector(".modal .sel .sel-label")?.textContent ?? ""`);
      check(repository === "app", `the dialog opens on ${JSON.stringify(repository)}, not the chosen repository`);
      const prompt = await evaluate(`document.querySelector(".modal textarea")?.value ?? ""`);
      check(prompt.startsWith("REM-1: Replace remuda's own task list"), "the dialog's first prompt is not the issue's");
      check(prompt.includes("## Context"), "the prompt lacks the issue's description");
      check(prompt.trim().endsWith("Do not change the issue in Jira unless I ask."), "the prompt does not end with the Jira guard");
    },
    expect: [".modal"],
    settle: 600,
    close: async () => {
      // the dialog is closed without pressing Create
      await key("Escape", "Escape");
      if (!(await until(async () => !(await present(".modal")), 4))) failed("Escape does not close the worktree dialog");
    },
  });
  check((await sessionsNow()) === sessionsBefore, `a Jira flow started a workspace: ${sessionsBefore} → ${await sessionsNow()}`);
  // REM-106: a folder's Issues… lists its projects for now — the pref jira.jql is never written by it, Reset goes back to
  // the person's own JQL, and a folder whose branches name no issue leaves the filter as it was
  const openFolderIssues = async () => {
    await sidebarOpen();
    await tap(await mark(`${folderHead("app")}?.querySelector(".ws-folder-menu")`, "app-folder-menu"));
    if (!(await until(() => present(".menu .menu-item"), 3))) throw new Error("the app folder's ⋯ opened no menu");
    const row = `[...document.querySelectorAll(".menu .menu-item")].find((i) => i.textContent.includes("Issues…"))`;
    await tap(await mark(row, "folder-issues"));
    if (!(await until(() => present(".jira-search input"), 8))) throw new Error("Issues… opened no Jira mode");
  };
  await screen("jira-folder-scope", {
    open: async () => {
      const custom = "project = REM ORDER BY key ASC";
      await setPref("jira.jql", custom);
      if (!(await until(() => present(".jira-filter-dot"), 8))) throw new Error("a custom JQL marks no custom filter");
      const customWords = await jiraWords();
      const pref = () => evaluate(`localStorage.getItem("remuda.jira.jql")`);
      dressJiraBranch = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up");
      await openFolderIssues();
      check((await pref()) === JSON.stringify(custom), `Issues… changed the person's jira.jql to ${await pref()}`);
      check((await jiraWords()).includes("REM") && (await jiraWords()) !== customWords, `Issues… does not name the folder's project: ${await jiraWords()}`);
      // opening the filter and leaving the field untouched writes nothing and keeps the folder's scope
      await tap(".jira-filter-btn");
      if (!(await until(() => present("#jira-filter textarea"), 4))) throw new Error("the Filter button opens no JQL field");
      check((await evaluate(`document.querySelector("#jira-filter textarea")?.value ?? ""`)).startsWith('project = "REM"'), "the JQL field does not hold the folder's projects");
      await evaluate(`document.querySelector("#jira-filter textarea")?.focus()`);
      await evaluate(`document.querySelector("#jira-filter textarea")?.blur()`);
      await sleep(400);
      check((await pref()) === JSON.stringify(custom), "leaving the untouched JQL field wrote the folder's projects into jira.jql");
      check((await jiraWords()).includes("REM"), `leaving the untouched JQL field ended the folder's scope: ${await jiraWords()}`);
      // Reset returns to the person's own JQL without writing it
      await tap("#jira-filter .btn");
      if (!(await until(async () => (await evaluate(`document.querySelector("#jira-filter textarea")?.value ?? ""`)) === custom && (await jiraWords()) === customWords, 4))) throw new Error(`Reset did not return to the person's own JQL: ${await jiraWords()}`);
      check((await pref()) === JSON.stringify(custom), "Reset from the folder's scope changed the person's jira.jql");
      // a folder whose branches name no issue leaves the filter exactly as it was
      dressJiraBranch = false;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up again");
      await openFolderIssues();
      check((await jiraWords()) === customWords, `a folder whose branches name no issue changed the filter to ${await jiraWords()}`);
      check((await pref()) === JSON.stringify(custom), "a folder whose branches name no issue changed the person's jira.jql");
    },
    expect: [".jira-filter-btn"],
    settle: 400,
    close: async () => {
      dressJiraBranch = false;
      await setPref("jira.jql", "");
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up after the folder scope screen");
      await closeAll();
    },
  });
  check((await sessionsNow()) === sessionsBefore, `a folder's Issues… started a workspace: ${sessionsBefore} → ${await sessionsNow()}`);
  await screen("review", { open: async () => palette("mode:review"), expect: [".queue-head", ".queue-item .risk-chip.is-high", ".queue-item .collide-mark"] });
  await screen("review-empty", {
    open: async () => {
      dressNoReview = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up");
      await palette("mode:review");
      if (!(await until(() => present(".queue.is-state .empty-state .btn"), 8))) failed("the empty Review place offers no Go to Agents");
    },
    expect: [".queue.is-state .empty-state .btn"],
    close: async () => {
      await tap(".queue.is-state .empty-state .btn");
      if (!(await until(() => present(".pane-area"), 4))) failed("Go to Agents did not open the Agents mode");
      dressNoReview = false;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up");
      await closeAll();
    },
  });
  await screen("review-unreachable", {
    open: async () => {
      dressFleet = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up");
      await palette("mode:review");
      if (!(await until(() => present(".queue-list .notice"), 8))) failed("the Review queue does not warn about a machine it cannot list");
      check(await evaluate(`document.querySelector(".queue-list .notice")?.textContent.includes("Away box")`), "the Review queue's warning does not name Away box");
    },
    expect: [".queue-list .notice", ".queue-item"],
    close: async () => {
      dressFleet = false;
      await closeAll();
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up");
    },
  });
  await screen("code", { open: async () => palette("mode:code"), expect: [".code-mode"] });

  for (const panel of ["usage", "schedules", "activity", "alerts", "arenas"])
    await screen(`panel-${panel}`, { open: async () => palette(panel), expect: panel === "schedules" ? [".modal", ".schedules-settings .empty-state .btn"] : [".modal"], settle: 600 });
  await screen("schedules-overview", {
    open: async () => {
      dressSchedules = true;
      await palette("schedules");
      if (!(await until(() => present(".schedules-overview"), 8))) failed("the Automations section draws no next/latest overview");
      if (!(await until(() => present(".schedules-overview .bad"), 4))) failed("the overview does not tone the latest failed run");
      check(await evaluate(`document.querySelector(".schedules-overview")?.textContent.includes("Morning check")`), "the overview does not name the next automation");
    },
    expect: [".schedules-overview", ".schedules-overview .bad"],
    close: async () => {
      await tap(await mark(`document.querySelector('.settings-dialog .schedules-list .schedule .icon-btn.danger')`, "schedule-delete"));
      if (await until(() => present(".confirm-text"), 3)) {
        const want = pass.lang === "ru" ? "Удалить автоматизацию «Morning check»?" : "Delete the automation “Morning check”?";
        const got = await evaluate(`document.querySelector(".confirm-text")?.textContent ?? ""`);
        check(got === want, `the automation's delete confirm says ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
        await tap(await mark(`[...document.querySelectorAll('.modal')].pop()?.querySelector('.modal-actions .btn:not(.danger)')`, "confirm-cancel"));
        if (!(await until(async () => !(await present(".confirm-text")), 3))) failed("Cancel did not close the automation's confirm");
      } else failed("Delete offers no confirm");
      await closeAll();
      dressSchedules = false;
    },
  });
  // the plan limits seen coming: the 5 hours' run-out in amber, the week lasting, the held card's offer — and its run
  await screen("usage-plan-limits", {
    open: async () => {
      await palette("usage");
      if (!(await until(() => present(".plan-limits .limit-offer .btn.primary"), 6))) failed("the Usage panel does not offer the held schedule on the other vendor");
      check((await count(".plan-limits .limit-forecast")) >= 2, "the plan limits say nothing of when their windows run out");
      check(await present(".plan-limits .limit-forecast.is-amber"), "a window that runs out well before its reset is not told apart");
    },
    expect: [".plan-limits .limit-forecast"],
    close: async () => {
      const before = planOfferRuns;
      await evaluate(`document.querySelector(".plan-limits .limit-offer .btn.primary")?.scrollIntoView({ block: "center" })`);
      await tap(".plan-limits .limit-offer .btn.primary");
      if (!(await until(() => planOfferRuns > before, 4))) failed("the offer's button ran nothing");
      if (!(await until(() => present('[data-toast="notice"]'), 4))) failed("the offer's run says nothing");
      await closeAll();
    },
  });
  // the year on the Spend tab: a square a day toned by spend, the figures under it, a day named at a press; on a desk
  // with an overlay scrollbar (emulated), a Sunday square in the column before today is clear of the bar and names its
  // day (REM-105: YearSection.tsx's TOP 16, PITCH 13, CELL 10)
  const HEAT_TOP = 16;
  const HEAT_PITCH = 13;
  const HEAT_CELL = 10;
  await screen("usage-year", {
    open: async () => {
      if (!pass.phone) await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false, scrollbarType: "overlay" });
      await palette("usage");
      if (!(await until(() => present(".usage-year .usage-heat path.usage-heat-l4"), 6))) throw new Error("the Usage panel draws no year");
      check(await evaluate(`[...document.querySelectorAll('.usage-year-value')].every((el) => el.textContent.trim() !== "…")`), "the year's figures still read as being read");
      check((await evaluate(`document.querySelector('.usage-year-figures')?.textContent ?? ""`)).includes("Opus 5.5"), "the year names no favourite model");
      for (const width of pass.phone ? [pass.width] : [1280, pass.width]) {
        if (!pass.phone) {
          await send("Emulation.setDeviceMetricsOverride", { width, height: pass.height, deviceScaleFactor: 1, mobile: false, scrollbarType: "overlay" });
          await sleep(400);
        }
        await evaluate(`document.querySelector('.usage-year')?.scrollIntoView({ block: "center" })`);
        await tap(".usage-heat-today");
        if (!(await until(() => present(".usage-heat-line .usage-heat-day"), 4))) failed(`a press on a square names no day${width === pass.width ? "" : ` at ${width} px`}`);
        // scroll the strip to its end, as a person scrolling does, so an overlay scrollbar shows under the squares
        if (pass.phone) {
          await evaluate(`(() => { const s = document.querySelector('.usage-year .usage-heat-scroll'); if (s) s.scrollLeft = s.scrollWidth; })()`);
          await sleep(150);
        } else {
          await evaluate(`(() => { const s = document.querySelector('.usage-year .usage-heat-scroll'); if (s) s.scrollLeft = 0; })()`);
          const strip = await evaluate(`(() => { const r = document.querySelector('.usage-year .usage-heat-scroll')?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
          if (strip) {
            await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: strip[0], y: strip[1] });
            await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: strip[0], y: strip[1], deltaX: 80, deltaY: 0 });
            await sleep(200);
          }
        }
        const probe = await evaluate(`(() => {
          const svg = document.querySelector('.usage-year svg.usage-heat')?.getBoundingClientRect();
          const ring = document.querySelector('.usage-heat-today')?.getBoundingClientRect();
          if (!svg || !ring) return null;
          return {
            before: document.querySelector('.usage-heat-line .usage-heat-day')?.textContent ?? "",
            x: ring.left + ring.width / 2 - ${HEAT_PITCH},
            yCentre: svg.top + ${HEAT_TOP} + 6 * ${HEAT_PITCH} + ${HEAT_CELL} / 2,
            yEdge: svg.top + ${HEAT_TOP} + 6 * ${HEAT_PITCH} + ${HEAT_CELL} - 1,
            sunday: new Intl.DateTimeFormat(document.documentElement.lang === "ru" ? "ru-RU" : undefined, { weekday: "short", timeZone: "UTC" }).format(Date.UTC(2024, 0, 7)),
          };
        })()`);
        if (!probe) {
          failed(`the year draws no map to probe a Sunday square at ${width} px`);
          continue;
        }
        if (!pass.phone) {
          await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: probe.x, y: probe.yEdge });
          await sleep(200);
        }
        const hitAt = (y) =>
          evaluate(`(() => {
            const hit = document.elementFromPoint(${probe.x}, ${y});
            const svg = document.querySelector('.usage-year svg.usage-heat');
            if (hit === svg || (!!hit && !!svg && svg.contains(hit))) return null;
            return hit ? hit.tagName.toLowerCase() + "." + [...hit.classList].join(".") : "nothing";
          })()`);
        for (const [point, y] of [["lower edge", probe.yEdge], ["centre", probe.yCentre]]) {
          const taken = await hitAt(y);
          if (taken) failed(`the year's Sunday square at ${width} px is under the scrollbar: elementFromPoint at its ${point} names ${taken}`);
        }
        await press([probe.x, probe.yCentre]);
        const line = () => evaluate(`document.querySelector(".usage-heat-line .usage-heat-day")?.textContent ?? ""`);
        const named = await until(async () => {
          const now = await line();
          return now && now !== probe.before && now.startsWith(probe.sunday) ? now : null;
        }, 4);
        if (!named) {
          const now = await line();
          failed(`a press on a Sunday square at ${width} px names no Sunday${now ? ` (the line says ${JSON.stringify(now)})` : " (it names no day)"}`);
        }
      }
    },
    expect: [".usage-year .usage-heat-today", ".usage-year-figures"],
    settle: 500,
    close: async () => {
      if (!pass.phone) {
        await send("Emulation.setDeviceMetricsOverride", { width: pass.width, height: pass.height, deviceScaleFactor: 1, mobile: false, scrollbarType: "default" });
        await sleep(350);
      }
      await closeAll();
    },
  });
  // a new agent schedule: Claude Code, its switch on, the words under it
  await screen("schedule-agent", {
    open: async () => {
      await palette("schedules");
      await tap(".settings-dialog .schedules-settings .settings-controls .btn");
      if (!(await until(() => present(".schedule-editor .schedule-kind button"), 4))) throw new Error("the schedule editor did not open");
      await evaluate(`[...document.querySelectorAll('.schedule-editor .schedule-kind button')][1]?.click()`); // a prompt, an agent, a scene
      await sleep(200);
      await evaluate(`document.querySelector('.schedule-editor .deny-switch')?.scrollIntoView({ block: "center" })`);
    },
    expect: [".schedule-editor .deny-switch input[type=checkbox]:checked", ".schedule-editor .deny-switch .schedule-note"],
    settle: 500,
  });
  await alertScreens();
  await screen("server-place", {
    open: async () => {
      await palette("server");
      if (!(await until(() => evaluate(`!!document.querySelector(".settings-dialog .server-settings .health-rows") && document.querySelector(".settings-dialog .server-settings").textContent.includes("77.4 °C")`), 4))) failed("the Server place does not show the host's temperature");
      check((await count(".settings-dialog .server-settings .spark")) >= 4, `the Server place draws ${await count(".settings-dialog .server-settings .spark")} sparklines, not the load, disk, memory and temperature`);
      check((await count(".server-concerns li.is-warn")) === 1, "a warm host is not said to want a look");
    },
    expect: [".settings-dialog .server-settings"],
  });
  await screen("update-everywhere", { open: async () => palette("update-everywhere"), expect: [".modal.everywhere, .everywhere"], settle: 800 });
  await screen("fleet", {
    open: async () => {
      dressFleet = true;
      await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
      if (!(await until(() => present(".topbar"), 15))) throw new Error("the Agents page did not come up");
      if (pass.phone) await palette("mode:fleet");
      else await tap('.rail-btn[aria-label="Fleet"]');
      if (!(await until(async () => (await count(".fleet-card")) >= 3, 8))) return failed(`the Fleet place draws ${await count(".fleet-card")} cards, not this machine, Pi box and Away box`);
      check((await count(".fleet-card.is-away")) === 1, "the machine that does not answer is not the one grey card");
      check(await evaluate(`document.querySelector(".fleet-card.is-away .fleet-card-away")?.textContent.includes(${JSON.stringify(pass.lang === "ru" ? "её агенты продолжают работать" : "its agents keep running")}) ?? false`), "the away card does not say its agents keep running");
      check(await evaluate(`[...document.querySelectorAll(".fleet-card")].every((card) => card.querySelector(".fleet-card-head [aria-label], .fleet-card-head button"))`), "a card offers no ⋯ menu");
      check(await evaluate(`document.querySelector(".fleet-setup-host") !== null`), "Fleet setup is not the page's second section");
      const reachable = await evaluate(`document.documentElement.scrollWidth <= window.innerWidth`);
      check(reachable, "the Fleet place scrolls sideways");
    },
    expect: [".fleet-cards .fleet-card", ".fleet-card .fleet-card-head", ".fleet-setup"],
    close: async () => {
      dressFleet = false;
      await closeAll();
    },
  });
  await screen("fleet-setup", {
    open: async () => {
      await palette("fleet-setup");
      if (!(await until(() => present(".fleet-setup .fleet-table"), 6))) return failed("Fleet setup draws no table");
      check(await evaluate(`document.querySelector(".fleet .fleet-cards") !== null && document.querySelector(".modal.fleet-setup") === null`), "Fleet setup is not a section of the Fleet place");
      check((await count(".fleet-setup thead th")) === 5, "Fleet setup does not lay the four machines out as columns");
      check((await count(".fleet-cell.is-odd")) === 6, `Fleet setup marks ${await count(".fleet-cell.is-odd")} cells off the norm, not the six that differ`);
      check((await count(".fleet-cell.is-split")) === 2, "a file two machines hold in two copies is not marked as having no norm");
      check((await count(".fleet-setup .fleet-fix")) === 2, "Fleet setup does not offer the two updates that bring a machine in line");
      check((await count(".fleet-setup .fleet-hand li")) === 5, `Fleet setup leaves ${await count(".fleet-setup .fleet-hand li")} things to do by hand, not five`);
      check(await evaluate(`[...document.querySelectorAll(".fleet-setup tbody tr:not(.fleet-section)")].every((tr) => tr.querySelector(".is-odd, .is-split"))`), "a row in line shows before Show every fact");
    },
    expect: [".fleet-setup .fleet-table"],
    settle: 500,
  });
  await screen("fleet-setup-every-fact", {
    open: async () => {
      await palette("fleet-setup");
      if (!(await until(() => present(".fleet-setup .fleet-table"), 6))) return failed("Fleet setup draws no table");
      const shown = await count(".fleet-setup tbody tr:not(.fleet-section)");
      await tap(".fleet-setup .fleet-setup-actions .btn[aria-pressed]");
      if (!(await until(async () => (await count(".fleet-setup tbody tr:not(.fleet-section)")) === shown + 2, 4))) failed("Show every fact does not add the rows in line");
    },
    expect: [".fleet-setup .fleet-table"],
  });
  await screen("fleet-setup-bring-in-line", {
    open: async () => {
      await palette("fleet-setup");
      if (!(await until(() => present(".fleet-setup .fleet-fix .btn:not(:disabled)"), 6))) return failed("Fleet setup offers no update to run here");
      check((await count(".fleet-setup .fleet-fix .btn:disabled")) === 1, "an update on a machine the roster does not list can be run");
      await tap(".fleet-setup .fleet-fix .btn:not(:disabled)");
      if (!(await until(() => evaluate(`!!document.querySelector(".modal.updates")`), 6))) failed("Run… does not open the machine's Updates on it");
    },
    expect: [".modal.updates"],
  });
  await screen("settings", {
    open: async () => {
      await palette("settings");
      if (!(await until(() => present(".settings-pane .settings-section"), 6))) return failed("Settings shows no section");
      check((await count(".settings-nav [role=tab]")) === 12, "Settings does not list its twelve sections");
      check((await count('.settings-nav [role=tab][aria-selected="true"]')) === 1 && (await count(".settings-dialog .settings-section")) === 1, "Settings does not show one section, the one picked in its list");
      check((await count(".settings-nav-group")) === 5, "Settings does not group its sections in five groups");
      check(await evaluate(`[...document.querySelectorAll(".settings-nav-scope")].length === 5 && [...document.querySelectorAll(".settings-nav-scope")].every((el) => el.textContent.trim().length > 0)`), "Settings does not say each group's scope");
      check(await evaluate(`document.querySelector(".settings-pane .settings-scope")?.textContent.trim().length > 0`), "Settings does not say the section's scope in its pane");
      if (pass.phone) {
        check(await evaluate(`(() => { const d = document.querySelector(".settings-dialog").getBoundingClientRect(); return d.width >= innerWidth - 1 && d.height >= innerHeight - 1; })()`), "Settings does not fill a phone's screen");
        check(await present('.settings-body[data-view="section"]'), "a phone does not open Settings on a section");
        check((await evaluate("document.activeElement?.id")) === "settings-pane", "a phone does not put the focus in the section it opened");
      } else {
        check(await evaluate(`document.activeElement?.getAttribute("role") === "tab" && document.activeElement?.getAttribute("aria-selected") === "true"`), "a desk does not put the focus on the section on screen");
      }
    },
    expect: pass.phone ? [".settings-pane .settings-section"] : [".settings-dialog .settings-nav", ".settings-pane .settings-section"],
    close: async () => {},
  });
  await screen("settings-preview", {
    open: async () => {
      await settingsSection("look");
      if (!(await until(() => present(".theme-preview"), 3))) return failed("Settings › Look draws no sample of the theme");
      const same = await evaluate(`(() => {
        const el = document.querySelector(".theme-preview");
        const want = getComputedStyle(document.documentElement).getPropertyValue("--ctp-mantle").trim();
        const probe = document.createElement("span");
        probe.style.background = want;
        document.body.append(probe);
        const wantRgb = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return getComputedStyle(el).backgroundColor === wantRgb;
      })()`);
      check(same, "the sample chat's ground is not the theme's mantle");
    },
    expect: [".theme-preview"],
    close: async () => {},
  });
  await screen("settings-themes", {
    open: async () => {
      await settingsSection("look");
      check((await count(".settings-dialog .theme-card")) === 0, "Settings › Look draws a theme gallery before its row is pressed");
      check((await evaluate(`document.querySelector(".look-mode-switch [aria-checked='true']")?.dataset.mode`)) === pass.look.theme, `the look's mode switch does not show ${pass.look.theme}`);
      const fit = () =>
        evaluate(`(() => { const box = document.querySelector(".settings-dialog").getBoundingClientRect(); return [...document.querySelectorAll(".theme-card")].filter((card) => { const r = card.getBoundingClientRect(); return r.width < 60 || r.left < box.left - 1 || r.right > box.right + 1; }).map((card) => card.dataset.flavor); })()`);
      await tap('.look-pick[aria-controls="look-dark"]');
      if (!(await until(async () => (await count(".settings-dialog #look-dark .theme-card")) === 11, 3))) return failed("the dark theme row does not open its eleven cards");
      check(await evaluate(`document.querySelector('.look-pick[aria-controls="look-dark"]')?.getAttribute("aria-expanded") === "true"`), "the dark theme row does not say it is open");
      const darkOutside = await fit();
      check(darkOutside.length === 0, `dark theme cards that do not fit the dialog: ${darkOutside.join(", ")}`);
      await tap('.look-pick[aria-controls="look-light"]');
      if (!(await until(async () => (await count(".settings-dialog #look-light .theme-card")) === 11, 3))) return failed("the light theme row does not open its eleven cards");
      check((await count(".settings-dialog #look-dark .theme-card")) === 0, "opening the light theme's gallery leaves the dark one open");
      check(await evaluate(`document.querySelector('.look-pick[aria-controls="look-dark"]')?.getAttribute("aria-expanded") === "false"`), "the dark theme row still says it is open");
      const lightOutside = await fit();
      check(lightOutside.length === 0, `light theme cards that do not fit the dialog: ${lightOutside.join(", ")}`);
      if (pass.look.theme === "dark") await tap('.look-pick[aria-controls="look-dark"]');
      const picked = pass.look["theme.dark"] ?? pass.look["theme.light"];
      check(await present(`.theme-card.on[data-flavor="${picked}"][aria-checked="true"]`), `the ${picked} card is not the one picked`);
      const other = pass.look.theme === "dark" ? "dracula" : "github-light";
      const before = await evaluate(`getComputedStyle(document.querySelector(".theme-preview")).backgroundColor`);
      await evaluate(`document.querySelector('.theme-card[data-flavor="${other}"]')?.scrollIntoView({ block: "center" })`);
      await tap(`.theme-card[data-flavor="${other}"]`);
      if (!(await until(async () => (await evaluate("document.documentElement.dataset.flavor")) === other, 3))) failed(`a tap on the ${other} card did not dress the page in it`);
      const after = await evaluate(`getComputedStyle(document.querySelector(".theme-preview")).backgroundColor`);
      check(after !== before, "the sample chat does not change with the theme");
      await evaluate(`document.querySelector('.theme-card[data-flavor="${picked}"]')?.scrollIntoView({ block: "center" })`);
      await tap(`.theme-card[data-flavor="${picked}"]`);
      if (!(await until(async () => (await evaluate("document.documentElement.dataset.flavor")) === picked, 3))) failed(`a tap on the ${picked} card did not dress the page back`);
    },
    expect: [".settings-dialog .theme-card.on"],
    close: async () => {},
  });
  await screen("settings-search", {
    open: async () => {
      if (pass.phone) {
        check(await present('.settings-body[data-view="section"]'), "a phone does not open Settings on a section before the search");
        await tap(".settings-find-btn");
        if (!(await until(() => present('.settings-body[data-view="index"]'), 3))) return failed("Find does not show the settings index");
        check(await evaluate(`document.activeElement?.classList.contains("settings-find")`), "Find does not put the focus in the search field");
      } else {
        await tap(".settings-find");
        if (!(await until(() => evaluate(`document.activeElement?.classList.contains("settings-find")`), 2))) return failed("the search field does not take the focus");
      }
      const word = pass.lang === "ru" ? "размер текста" : "text size";
      const want = pass.lang === "ru" ? "Размер текста" : "Text size";
      await send("Input.insertText", { text: word });
      if (!(await until(async () => (await count('.settings-hit[data-section="look"]')) >= 1, 3))) return failed(`searching "${word}" finds no look setting`);
      check(await evaluate(`document.querySelector(".settings-hit")?.dataset.section === "look" && document.querySelector(".settings-hit-name")?.textContent === ${JSON.stringify(want)}`), `the first result is not the ${want} setting`);
      if (pass.phone) await tap(".settings-hit");
      else await key("Enter", "Enter");
      if (!(await until(() => evaluate(`!!document.querySelector(".settings-pane .is-found")`), 4))) return failed(`choosing the ${want} result does not mark its row`);
      if (pass.phone && !(await until(() => present('.settings-body[data-view="section"]'), 3))) failed("choosing a result on a phone does not open its section");
      check(await evaluate(`document.querySelector(".settings-pane .look-settings") !== null`), "choosing the text size result does not show the Look section");
      const found = await evaluate(`(() => {
        const el = document.querySelector(".settings-pane .is-found");
        if (!el) return null;
        const r = el.getBoundingClientRect(), p = document.querySelector(".settings-pane").getBoundingClientRect();
        return { text: el.textContent ?? "", inside: r.top >= p.top - 1 && r.bottom <= p.bottom + 1, focused: document.activeElement === el || el.contains(document.activeElement) };
      })()`);
      check(!!found && found.text.includes(want), `the row the search marks does not read ${want}`);
      check(!!found && found.inside, "the row the search marks is not inside the pane's visible part");
      check(!!found && found.focused, "the row the search marks does not take the focus");
      if (pass.lang === "ru") {
        if (pass.phone) await tap(".settings-find-btn");
        else await tap(".settings-find");
        if (!(await until(() => evaluate(`document.activeElement?.classList.contains("settings-find")`), 3))) return failed("the search field does not take the focus again");
        await send("Input.insertText", { text: "density" });
        if (!(await until(async () => (await count('.settings-hit[data-section="look"]')) >= 1, 3))) failed('searching "density" in a Russian page finds no look setting');
      }
    },
    expect: [".settings-dialog"],
    close: async () => {},
  });
  await screen("settings-search-empty", {
    open: async () => {
      if (pass.phone && (await present('.settings-body[data-view="section"]'))) await tap(".settings-find-btn");
      if (!(await until(() => present(".settings-find"), 3))) return failed("Settings shows no search field");
      const value = () => evaluate(`document.querySelector(".settings-find")?.value ?? ""`);
      if ((await value()) !== "") {
        await evaluate(`document.querySelector(".settings-find").focus()`);
        await key("Escape", "Escape");
        if (!(await until(async () => (await value()) === "", 2))) failed("Escape does not clear the search field");
      }
      check(await present(".settings-dialog"), "Escape on a search with words closed Settings");
      await tap(".settings-find");
      await send("Input.insertText", { text: "zzzzq" });
      if (!(await until(() => present(".settings-results-empty"), 3))) return failed("a query nothing matches shows no word of it");
      check((await count('.settings-results [role="option"], .settings-hit')) === 0, "a query nothing matches still lists results");
      check(await evaluate(`document.querySelector(".settings-nav")?.hidden === true && !document.querySelector(".settings-nav")?.getBoundingClientRect().width`), "the groups stay drawn under a query nothing matches");
      await key("Escape", "Escape");
      if (!(await until(async () => (await value()) === "", 3))) failed("Escape does not clear a query that matches nothing");
      check(await present(".settings-dialog"), "Escape on the empty result closed Settings");
      check(await present(".settings-nav .settings-nav-group"), "clearing the query brings the groups back");
    },
    expect: [".settings-dialog"],
    close: async () => {},
  });
  if (pass.phone)
    await screen("settings-index", {
      open: async () => {
        await settingsSection("look");
        await tap(".settings-back");
        if (!(await until(() => present('.settings-body[data-view="index"]'), 3))) return failed("Back does not show the settings index");
        const shown = await evaluate(`document.querySelector(".settings-nav [role=tab][aria-selected='true']")?.id`);
        check(!!shown && (await evaluate("document.activeElement?.id")) === shown, "Back does not put the focus on the current section's row");
        check(await evaluate(`(() => { const side = document.querySelector(".settings-side"); return side.scrollWidth <= side.clientWidth + 1; })()`), "the settings index scrolls sideways");
        const cut = await evaluate(`[...document.querySelectorAll(".settings-nav-label")].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)`);
        check(Array.isArray(cut) && cut.length === 0, `the settings index cuts the labels: ${(cut ?? []).join(", ")}`);
      },
      expect: [".settings-find", ".settings-nav-group", ".settings-nav-go"],
      close: async () => {},
    });
  const sections = (await evaluate(`[...document.querySelectorAll('.settings-nav [role=tab]')].map((tab) => tab.dataset.section)`)) ?? [];
  for (const id of sections)
    await screen(`settings-section-${id}`, {
      open: async () => {
        await settingsSection(id);
        check(await evaluate(`(() => { const pane = document.querySelector(".settings-pane"); return !!pane && pane.scrollWidth <= pane.clientWidth + 1; })()`), `the ${id} section scrolls sideways in its pane`);
      },
      expect: [".settings-pane .settings-section"],
      close: async () => {},
    });
  await screen("settings-backups", {
    open: async () => {
      await settingsSection("backups");
      if (!(await until(async () => (await count(".backup-settings .backup-files li")) >= 1, 8))) failed("the Backups section lists no copy on the machine");
      check(await present(".backup-settings .notice"), "the Backups section does not say how the last run went");
    },
    expect: [".backup-settings"],
    close: async () => {},
  });
  await closeAll();
  await screen("palette", {
    open: async () => {
      await key("k", "KeyK", CMD);
      await until(() => present(".palette .palette-row"), 4);
    },
    expect: [".palette .palette-row"],
  });
  await screen("keys-sheet", { open: async () => palette("keys"), expect: [".modal"] });

  await onAgents();
  let paletteSaved = null;
  await screen("palette-sections", {
    open: async () => {
      paletteSaved = await evaluate(`JSON.stringify({ pins: localStorage.getItem("remuda.sidebar.pins"), recent: localStorage.getItem("remuda.palette.recent") })`);
      await setPref("sidebar.pins", [`local|${paneA1}`]);
      await setPref("palette.recent", ["keys", "close-workspace", "search"]);
      await evaluate(`(() => { const el = document.activeElement; if (el instanceof HTMLIFrameElement || el?.closest?.(".xterm")) el.blur(); })()`);
      await key("k", "KeyK", CMD);
      if (!(await until(() => present(".palette-row"), 4))) throw new Error("the palette did not open");
      const order = await evaluate(`[...document.querySelectorAll(".palette-list > [data-section]")].map((e) => e.dataset.section)`);
      check(JSON.stringify(order) === JSON.stringify(["pinned", "recent", "agents", "here", "commands", "always"]), `the palette's empty-query sections are ${JSON.stringify(order)}`);
      check(await evaluate(`!!document.querySelector('[data-section="pinned"] [data-entry=${JSON.stringify(`pane:local|${paneA1}`)}]')`), "the pinned agent is not in the palette's Pinned section");
      check(await evaluate(`!!document.querySelector('[data-section="recent"] [data-entry="keys"]')`), "Keyboard shortcuts is not in the palette's Recent section");
      check(await evaluate(`[...document.querySelectorAll('[data-section="recent"] [data-entry]')].every((e) => e.dataset.entry !== "close-workspace" && e.dataset.entry !== "search")`), "the palette's Recent section lists a danger command or the search row");
      check(await evaluate(`!!document.querySelector('[data-section="here"] [data-entry="rename-workspace"]')`), "Rename workspace is not in the palette's This workspace section");
      const dupes = await evaluate(`(() => { const ids = [...document.querySelectorAll(".palette-list [data-entry]")].map((e) => e.dataset.entry); return ids.filter((id, i) => ids.indexOf(id) !== i); })()`);
      check(dupes.length === 0, `the palette lists ${JSON.stringify(dupes)} more than once`);
      const groups = await evaluate(`[...document.querySelectorAll(".palette-list > [data-section]")].map((section) => { const head = section.querySelector(".palette-group"); const label = section.getAttribute("aria-labelledby"); return { role: section.getAttribute("role"), headed: !!head, label, text: label ? (document.getElementById(label)?.textContent?.trim() ?? "") : "" }; })`);
      for (const group of groups) {
        check(group.role === "group", "a palette section is not a role=group");
        if (group.headed) check(!!group.label && group.text.length > 0, "a palette section heading is not a heading its group is labelled by");
        else check(!group.label, "an unheaded palette section names a heading");
      }
      const cap = await evaluate(`(() => { const kbd = document.querySelector('[data-entry="keys"] .palette-kbd'); return kbd ? { text: kbd.textContent, width: kbd.getBoundingClientRect().width } : null; })()`);
      check(!!cap && cap.text === "?", "the palette's Keyboard shortcuts row has no ? key cap");
      if (cap) check(pass.phone ? cap.width === 0 : cap.width > 0, `the key cap is ${pass.phone ? "shown on a phone" : "hidden at a desk"}`);
      await key("ArrowDown", "ArrowDown");
      await sleep(120);
      const moved = await evaluate(`(() => { const rows = [...document.querySelectorAll(".palette-list [data-entry]")]; return { picked: document.querySelector('.palette-list [aria-selected="true"]')?.dataset.entry, first: rows[0]?.dataset.entry, second: rows[1]?.dataset.entry }; })()`);
      check(moved.picked === moved.second && moved.picked !== moved.first, `ArrowDown highlighted ${JSON.stringify(moved.picked)} instead of the second row ${JSON.stringify(moved.second)}`);
      await send("Input.insertText", { text: "keyboard" });
      if (!(await until(() => evaluate(`!!document.querySelector('[data-entry="keys"]')`), 3))) throw new Error("typing keyboard found no Keyboard shortcuts row");
      await sleep(150);
      const typed = await evaluate(`({ sections: [...document.querySelectorAll(".palette-list > [data-section]")].map((e) => e.dataset.section), pinned: !!document.querySelector('[data-section="pinned"]'), recent: !!document.querySelector('[data-section="recent"]'), here: !!document.querySelector('[data-section="here"]') })`);
      check(!typed.pinned && !typed.recent && !typed.here, `a typed query kept the empty-query sections ${JSON.stringify(typed.sections)}`);
      check(JSON.stringify(typed.sections) === JSON.stringify(["commands", "always"]), `typing keyboard laid the palette out as ${JSON.stringify(typed.sections)}`);
      const rows = await evaluate(`document.querySelectorAll(".palette-list [data-entry]").length`);
      for (let i = 0; i < rows + 1; i++) {
        if (await evaluate(`document.querySelector('.palette-list [aria-selected="true"]')?.dataset.entry === "keys"`)) break;
        await key("ArrowDown", "ArrowDown");
        await sleep(80);
      }
      check(await evaluate(`document.querySelector('.palette-list [aria-selected="true"]')?.dataset.entry === "keys"`), "the Keyboard shortcuts row never took the highlight");
      await key("Enter", "Enter");
      if (!(await until(() => present(".keys-dialog"), 4))) throw new Error("Enter on the Keyboard shortcuts row opened no dialog");
      const kept = await evaluate(`(() => { try { return JSON.parse(localStorage.getItem("remuda.palette.recent") ?? "[]")[0]; } catch { return null; } })()`);
      check(kept === "keys", `the recent list did not put keys first: ${JSON.stringify(kept)}`);
    },
    expect: [".keys-dialog"],
    close: async () => {
      await closeAll();
      if (paletteSaved) {
        const saved = JSON.parse(paletteSaved);
        await evaluate(`(() => { const put = (key, value) => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); dispatchEvent(new StorageEvent("storage", { key })); }; put("remuda.sidebar.pins", ${JSON.stringify(saved.pins)}); put("remuda.palette.recent", ${JSON.stringify(saved.recent)}); })()`);
      }
    },
  });
  for (const [name, id, notice] of [
    ["new-workspace", "workspace:local", ".modal .retired-notice"],
    ["arena", "arena-new", ".arena-new .retired-notice"],
    ["teleport", "teleport"],
    ["reopen", "reopen"],
    ["recipes", "recipes"],
    ["budget", "budgets"],
    ["broadcast", "broadcast"],
  ])
    await screen(`dialog-${name}`, { open: async () => palette(id), expect: [".modal", ...(notice ? [notice] : [])], settle: 700 });
  // the dressed agent's conversation recapped: its lines and the files it edited
  await screen("recap", { open: async () => palette("recap"), expect: [".modal .recap-line", ".modal .recap-files"], settle: 500 });
  await screen("timelapse", {
    open: async () => {
      await palette("timelapse");
      if (!(await until(async () => (await count(".timelapse-screen .screen-line")) >= 6, 6))) failed("the timelapse player draws no frame");
      const clock = () => evaluate(`document.querySelector('.timelapse-clock')?.textContent ?? ""`);
      const before = await clock();
      await sleep(900);
      check((await clock()) !== before, `the timelapse does not play: its clock stays at ${before}`);
      check((await count(".timelapse-pick .sel")) === 1 && (await count(".timelapse-speeds .btn")) === 4, "the player has no recording picker or not its four speeds");
      await tap(".timelapse-bar .icon-btn");
      await tap(".timelapse-speeds .btn:last-child");
      check(await present(".timelapse-speeds .btn.on:last-child"), "By frame is not picked");
    },
    expect: [".modal .timelapse-screen", ".timelapse-scrub", ".timelapse-export"],
    settle: 500,
  });
  // the find over the recorded screens: the text marked where it first stood, then a step to the earlier recording
  await screen("timelapse-find", {
    open: async () => {
      await palette("timelapse");
      if (!(await until(async () => (await count(".timelapse-screen .screen-line")) >= 6, 6))) failed("the timelapse player draws no frame");
      await tap(".timelapse-find input");
      await send("Input.insertText", { text: "screen3" });
      if (!(await until(() => present(".timelapse-screen .screen-line.is-current .m"), 6))) failed("the player does not mark the row the text first stood in");
      const at = await evaluate(`document.querySelector('.timelapse-clock')?.textContent ?? ""`);
      check(at.startsWith("16:00"), `the player is not at the frame the text appeared in: ${at}`);
      await key("Enter", "Enter");
      if (!(await until(async () => (await evaluate(`document.querySelector('.timelapse-find .find-count')?.textContent ?? ""`)).startsWith("2"), 6))) failed("Enter in the find does not step to the next place");
    },
    expect: [".timelapse-find input", ".timelapse-screen .screen-line.is-current"],
    settle: 500,
  });
  // the search panel's Screens part, and a hit of it opening the player at its frame
  await screen("search-screens", {
    open: async () => {
      await palette("search");
      if (!(await until(() => present(".search-head input"), 4))) throw new Error("the search did not open");
      await send("Input.insertText", { text: "screen3" });
    },
    expect: [".search-screens .search-screen-hit .search-screen-row.is-match mark", ".search-screens .search-part-head", ".search-screens .notice"],
    settle: 600,
  });
  await screen("search-screen-open", {
    open: async () => {
      await palette("search");
      if (!(await until(() => present(".search-head input"), 4))) throw new Error("the search did not open");
      await send("Input.insertText", { text: "screen3" });
      if (!(await until(() => present(".search-screen-hit"), 6))) throw new Error("no screen hit to open");
      await tap(".search-screen-hit");
    },
    expect: [".modal .timelapse-screen .screen-line.is-current .m", ".timelapse-find input"],
    settle: 500,
  });
  await terminalWrapFind();
}

// terminalWrapFind is the find over the terminal across a word a long line split at the edge: on the screen, then in
// the rows above it once they are pushed off, and both after a reattach paints the screen again. The core's paint keeps
// the wrap a program's long line made, so the search crosses it; a core that breaks the row into two finds nothing.
async function terminalWrapFind() {
  const word = "SPLITWORD";
  const pane = paneA1;
  const attach = async () => {
    await send("Page.navigate", { url: `${base}/?machine=local&pane=${encodeURIComponent(pane)}&lens=terminal` });
    if (!(await until(() => present(".lens-pane:not([hidden]) .xterm-screen"), 15))) throw new Error("the terminal did not come up for its find");
    await sleep(500);
    await tap(".lens-pane:not([hidden]) .xterm .xterm-screen");
    await evaluate(`document.querySelector('.lens-pane:not([hidden]) .xterm-helper-textarea')?.focus()`);
    await key("u", "KeyU", 2); // Ctrl-U: the line cleared of what the terminal answered to the page's queries while attaching
  };
  // the find's field took the focus and its close leaves none: put it back on the terminal before every line, the
  // line cleared of what it answered to the page's queries meanwhile
  const focused = () => evaluate(`document.activeElement?.classList?.contains("xterm-helper-textarea") === true`);
  const focus = async () => {
    await evaluate(`document.querySelector('.lens-pane:not([hidden]) .xterm-helper-textarea')?.focus()`);
    if (!(await focused())) await tap(".lens-pane:not([hidden]) .xterm .xterm-screen");
    await evaluate(`document.querySelector('.lens-pane:not([hidden]) .xterm-helper-textarea')?.focus()`);
    await key("u", "KeyU", 2);
  };
  const submit = async (text) => {
    await focus();
    await send("Input.insertText", { text });
    await key("Enter", "Enter", 0, "\r");
  };
  const find = async () => {
    // the terminal's find is ⌘F on a Mac, Ctrl+Shift+F elsewhere: Ctrl+F over a shell is the shell's
    await key("f", "KeyF", mac ? 4 : 2 | 8);
    if (!(await until(() => evaluate(`document.activeElement?.matches?.(".find-bar input") === true`), 4))) throw new Error("the shortcut did not put the focus in the find bar");
    await send("Input.insertText", { text: word });
  };
  const counted = () => evaluate(`document.querySelector(".find-count")?.textContent ?? ""`);
  const screenOf = async (which) => (await api("GET", `/api/screen?machine=local&pane=${encodeURIComponent(which)}`).catch(() => ({ text: "" }))).text ?? "";

  await attach();
  // the word starts four columns before the terminal's edge, so a line as wide as the terminal splits it; the pieces
  // are written apart, so the command's own echo holds no whole word for the find to take instead
  await submit(`cols=$(tput cols 2>/dev/null || echo 80); w="SPLIT""WORD"; printf '%*s%s\\n' "$((cols-4))" '' "$w"`);
  if (!(await until(async () => /SPLI/.test(await screenOf(pane)), 10))) failed("the wrapped word never reached the terminal's screen");

  await attach(); // the reattach paints the rows again
  await find();
  if (!(await until(async () => /(^|\D)1(\D|$)/.test(await counted()), 8))) failed(`the find does not cross the wrap on the screen: ${JSON.stringify(await counted())}`);
  await key("Escape", "Escape");

  // past the 2000 rows xterm keeps, so the word is only in the core's own history and the find must read it there;
  // the marker is computed, so the command's own echo does not stand for its output. Typed once: a second run would
  // push the word past the read's 5000 rows as well.
  await submit("seq 1 2600; echo $((1234+1))");
  if (!(await until(async () => /(?<!\d)1235(?!\d)/.test(await screenOf(pane)), 60))) {
    const tail = (await screenOf(pane)).slice(-200);
    failed(`the rows that push the word out of the page's scrollback never came: focus ${await evaluate("document.activeElement?.className")} screen ${JSON.stringify(tail)}`);
  }
  await find();
  const older = await until(() => evaluate(`[...document.querySelectorAll(".toast")].some((toast) => /older rows|старых строках/.test(toast.textContent || ""))`), 10);
  if (!older) {
    const toasts = await evaluate(`[...document.querySelectorAll(".toast")].map((toast) => toast.textContent || "")`);
    // what the core's rows hold: the marker far above the screen, and each half of the word, say whether the rows are
    // missing from the read or the wrap between them was lost
    const found = {};
    for (const q of ["1235", "SPLI", "TWORD", word]) {
      const answer = await api("GET", `/api/scrollback?pane=${encodeURIComponent(pane)}&lines=5000&q=${encodeURIComponent(q)}`).catch(() => null);
      found[q] = answer ? { matches: answer.matches?.length ?? 0, rows: answer.rows, truncated: answer.truncated } : null;
    }
    failed(`the find does not say the wrapped word is in the rows above the screen: ${JSON.stringify(await counted())} toasts ${JSON.stringify(toasts)} read ${JSON.stringify(found)}`);
  }
  await key("Escape", "Escape");
}

let code = 0;
try {
  await seed();
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.bringToFront");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }); // the page is the window in front, as at a desk
  await send("Fetch.enable", {
    patterns: [
      { urlPattern: "*/api/roster*", requestStage: "Response" },
      { urlPattern: "*/api/feed*", requestStage: "Response" },
      { urlPattern: "*/api/chat?*", requestStage: "Response" },
      { urlPattern: "*/api/opinion*", requestStage: "Request" },
      { urlPattern: "*/api/scenes/*", requestStage: "Request" },
      { urlPattern: "*/api/scene-runs/*", requestStage: "Request" },
      { urlPattern: "*/api/review/secrets*", requestStage: "Request" },
      { urlPattern: "*/api/review?dir=*", requestStage: "Response" },
      { urlPattern: "*/api/review/conflict*", requestStage: "Request" },
      { urlPattern: "*/api/timelapse/recordings*", requestStage: "Request" },
      { urlPattern: "*/api/pr/*", requestStage: "Request" },
      { urlPattern: "*/api/recap*", requestStage: "Request" },
      { urlPattern: "*/api/timelapse/search*", requestStage: "Request" },
      { urlPattern: "*/api/fleet-setup*", requestStage: "Request" },
      { urlPattern: "*/api/undo*", requestStage: "Request" },
      { urlPattern: "*/api/limits/offers*", requestStage: "Request" },
      { urlPattern: "*/api/question*", requestStage: "Request" },
      { urlPattern: "*/api/worktrees/github*", requestStage: "Request" },
      { urlPattern: "*/api/worktrees/source*", requestStage: "Response" },
      { urlPattern: "*/api/worktrees", requestStage: "Request" },
      { urlPattern: "*/api/resources*", requestStage: "Request" },
      { urlPattern: "*/api/ports*", requestStage: "Request" },
      { urlPattern: "*/api/issues*", requestStage: "Request" },
      { urlPattern: "*/api/repos", requestStage: "Response" },
      { urlPattern: "*/api/repos?*", requestStage: "Response" },
      { urlPattern: "*/api/repos/*", requestStage: "Request" },
      { urlPattern: "*/api/usage/days*", requestStage: "Request" },
      { urlPattern: "*/api/panes/wake*", requestStage: "Request" },
      { urlPattern: "*/api/jobs/e2e-wake-1*", requestStage: "Request" },
      { urlPattern: "*/api/schedules", requestStage: "Request" },
    ],
  });
  await send("Page.navigate", { url: `${base}/?token=${encodeURIComponent(token)}&machine=local&pane=${encodeURIComponent(paneA1)}&lens=terminal` });
  if (!(await until(async () => !(await evaluate("location.search")).includes("token=") && (await present(".topbar")), 15))) throw new Error("the page did not sign in");
  const started = Date.now();
  for (pass of PASSES) await runPass();
  await changesFlow().catch((error) => failed(`stopped: ${error.message}`));
  await newWorktreeFlow().catch((error) => failed(`stopped: ${error.message}`));
  await worktreeFlow().catch((error) => failed(`stopped: ${error.message}`));
  await previewFlow().catch((error) => failed(`stopped: ${error.message}`));
  await portsFlow().catch((error) => failed(`stopped: ${error.message}`));
  say(`${shots} screens in ${Math.round((Date.now() - started) / 1000)} s, screenshots in ${out}/display`);
} catch (error) {
  failed(`stopped: ${error.message}`);
} finally {
  await send("Page.navigate", { url: "about:blank" }).catch(() => {});
  await api("DELETE", "/api/scratch", { machine: "local" }).catch(() => {});
  for (const id of made.reverse()) await api("DELETE", `/api/sessions/${encodeURIComponent(id)}?machine=local`).catch(() => {});
  devServer.kill();
  socket.close();
}
if (failures.length) {
  console.error(`e2e display: ${failures.length} failure(s):`);
  for (const failure of failures) console.error(`e2e display: FAIL ${failure}`);
  code = 1;
} else say("every screen drawn and in its place");
// the summary of a failing run is queued asynchronously: exit only once both streams have taken their last line,
// or the tail of a long list is lost (REM-76)
await new Promise((resolve) => process.stdout.write("", resolve));
await new Promise((resolve) => process.stderr.write("", resolve));
process.exit(code);
