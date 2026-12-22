// The app's own state: what is selected, which lens and mode are on, which overlays are open. Anything
// the server knows is not here (that is the roster); anything per device that should outlive a reload is
// a pref. Components read a field with app.use and change it through the actions beside it.

import { createStore } from "@/lib/store";
import { isTouch, readPref, writePref } from "@/lib/prefs";
import { clamp, step } from "@/features/chat/find";
import type { FolderIconRef, Machine, Session } from "@/features/roster/api";
import type { FileTarget } from "@/features/files/target";
import type { SearchHit } from "@/features/search/api";
import type { SectionId } from "@/features/settings/sections";
import type { TimelapseFound } from "@/features/terminal/timelapse/found";
import type { BudgetStatus } from "@/features/usage/api";
import type { JiraScope } from "@/features/jira/filter";
import { keepNewest, type OnPageAlert } from "@/features/alerts/onpage";
import { modeOf, readURL } from "./url";
import { DEFAULT_OPEN_LENS, OPEN_LENS_KEY, lensToOpen, openLensOf } from "./openLens";
import { heldSelection, type Located } from "./shownPane";
import { TAB_PREF, filesTab, tabOf, type InspectorTab } from "./inspector";

export type Lens = "chat" | "terminal" | "changes" | "git";
export type Mode = "herdr" | "jira" | "code" | "review" | "fleet";
export type Selection = { machineId: string; paneId: string };

// Every "make something" dialog, keyed so only one is open at a time.
export type AppDialog =
  | { kind: "rename"; machineId: string; what: "tab" | "workspace"; id: string; label: string }
  | { kind: "workspace"; machineId: string; dir?: string } // dir: the folder it opens on, from a folder's own menu
  | { kind: "tab"; machineId: string; session: Session }
  | { kind: "worktree"; machineId: string; session: Session; issue?: number; repo?: string; title?: string; prompt?: string; branch?: string } // a new worktree of the session's repository, from a branch, an issue, a pull request or a new branch; issue: a GitHub issue of repo it is for (the issues panel's Start)
  | { kind: "project-settings"; machineId: string; root: string } // a repository's worktree defaults, setup script and run actions
  | { kind: "remove-worktree"; machineId: string; session: Session } // the workspace's linked worktree removed, with what goes and what would be lost
  | { kind: "pipeline"; machineId: string; paneId: string; label: string } // a GitLab merge request's failed jobs, its child pipelines' too, each job's log on demand
  | { kind: "machine" }
  | { kind: "broadcast" } // one message to several agents
  | { kind: "keys" } // the keyboard sheet
  | { kind: "settings"; section?: SectionId } // Settings, on the section asked for or the one this device showed last
  | { kind: "renameMachine"; machine: Machine }
  | { kind: "recap"; machineId: string; paneId: string; session: string | null; dir: string; title: string } // one conversation's recap; paneId "" = a transcript on its own
  | { kind: "budget"; budget: BudgetStatus | null } // a spending limit, new or the one given
  | { kind: "handover"; machineId: string; paneId: string; session: string | null; agent: string; workspace: string } // this conversation continued by another agent in a new tab
  | { kind: "recipes" } // the saved ways to start an agent, edited as a list
  | { kind: "start-recipe"; machineId?: string; dir?: string } // an agent started from a recipe, in the folder at hand unless the recipe has its own
  | { kind: "scenes" } // the morning set-ups and evening tidies, edited as a list
  | { kind: "scene-run"; id: string } // one scene: what it will do, then how each step or action went
  | { kind: "pins"; machineId: string; paneId: string; dir: string; shown: string | null; title: string } // the turns pinned in a folder's conversations; shown = the session on screen, whose pins name no session
  | { kind: "model"; machineId: string; paneId: string; current?: string } // a Claude Code pane's model switched through its own /model; current = what the meter last saw it answer with
  | { kind: "timelapse"; machineId: string; paneId: string; dir: string; title: string; found?: TimelapseFound } // the pane's recorded turns, and its folder's earlier panes', played back fast; found: a search's hit to open at
  | { kind: "undo-turn"; machineId: string; dir: string; turn?: string } // an agent's turn taken back in its folder: the newest one, or the one named
  | { kind: "teleport"; machineId: string; paneId: string; tabId: string; workspace: string; agent: string } // the pane's work moved to another machine, an agent carrying on there
  | { kind: "folder-icon"; machineId: string; folder: string; name: string; icon?: FolderIconRef } // a folder's icon: an emoji, a site's favicon or a picture
  | { kind: "note"; machineId: string; dir: string; name: string; text: string } // a checkout's note, written or edited; saved empty, removed
  | { kind: "leftovers"; machineId: string } // the machine's worktrees no workspace has open, the clean ones to remove
  | { kind: "previews"; machineId: string; workspace?: string; name?: string } // what the machine's processes serve, the workspace's first, each opened on the cockpit
  | { kind: "triggers"; machineId?: string; dir?: string; workspace?: string; name?: string } // what a pane prints and what it sets off: the rules a folder sees, or every rule
  | { kind: "update-everywhere"; machineId?: string } // the updates picked by tick, every connected machine's or one machine's alone
  | { kind: "reopen" } // the agents whose panes went away, each to be started again on its session
  | { kind: "resume-after-restart"; machineId: string } // the chats a reboot stopped on a machine, each with a tick and the command that brings it back
  | { kind: "arena"; taskId?: number; title?: string; prompt?: string; at?: { machineId: string; workspaceId: string }} // one prompt to several agents, each in a worktree of its own
  | null;

export type NoticeMsg = { text: string; error?: boolean; brief?: boolean };
export type Confirm = { text: string; label: string; run: () => void };
// a jump names its pane ("" = the transcript viewer): a Chat gets it only when it is that pane's
export type Jump = { machineId: string; paneId: string; session: string; turn: string; n: number };
export type Panel = "palette" | "search" | "alerts" | "activity" | "release" | "arena" | "pr" | "issues" | null; // server: the host's vitals, in server mode; pr: the pull request panel
// where the pull request panel looks: a checkout on a machine, the pane it was opened from, and the pull request asked
// for (a chip's, a link's); null opens it on the pane on screen
export type PRAt = { machineId: string; dir: string; paneId?: string; url?: string; n: number };
// what the transcript viewer shows, read-only: a session by folder and id, or one of its subagents
export type Viewer = Pick<SearchHit, "machine" | "dir" | "session"> & { subagent?: { id: string; description: string } };
// the find bar over the conversation shown: the bar writes the query and the step, the chat writes the count;
// opened counts the ⌘F presses, so each one puts the focus back in the field; steps counts the bar's steps and by
// says which way the last one went, for a lens whose matches are walked outside the page (the terminal's)
export type Find = { query: string; at: number; total: number; rows: number; truncated: boolean; opened: number; steps: number; by: 1 | -1 };

export type AppState = {
  requested: Selection | null; // the selection is a request; the pane shown is derived from it, never fixed up in an effect
  lens: Lens;
  mode: Mode;
  drawer: boolean;
  dialog: AppDialog;
  panel: Panel; // the one overlay panel open, if any
  search: string; // what the search panel opens with: the palette hands over what was typed in it
  notice: NoticeMsg | null;
  confirm: Confirm | null; // a dialog of our own: window.confirm() is unreliable inside embedded browsers
  file: { machineId: string; paneId: string; dir: string; target: FileTarget } | null; // dir stands in for the pane's folder when there is no pane
  viewer: Viewer | null; // a transcript on its own: a search hit's session, or one subagent of a conversation
  jump: Jump | null;
  codeOpened: boolean; // the Code mode stays mounted once opened, so the editor never reloads
  footprint: boolean | null; // the inspector beside the lenses at a desk, a per-device pref: null until the person chooses (then the desk's rule in app/inspector.ts: open on an agent pane at a wide desk); the header's toggle, the palette and the View menu set it
  inspectorTab: InspectorTab; // the tab the inspector was last asked for, a per-device pref (footprint.tab)
  sheet: boolean; // the inspector as a bottom sheet under 920 px: never saved, closed when it can no longer show (PaneArea)
  codeFile: { machineId: string; folder: string; path: string; line?: number; n: number } | null; // a file the Code mode is asked to open, once; folder "" keeps the one picked
  chatSession: string | null; // an older session of its folder the chat lens shows instead of the pane's live one; the export follows it
  chatLive: string | null; // the pane's own session id while its chat lens is mounted, so the pins list can tell its pins from an older session's
  fleetAt: "setup" | null; // the part of the Fleet place asked for from elsewhere, scrolled to once
  reviewAsked: { machineId: string; dir: string } | null; // a folder the Review mode is asked to pick, once (a task's run)
  lastFile: { machineId: string; path: string } | null; // the file last opened in the viewer: what {file} means in a quick prompt
  undone: number; // the undos made from this page: a lens showing the folder reads it again
  full: boolean; // the lens takes the whole screen: no header, no sidebar, no rail (app/full.tsx)
  find: Find | null; // the find bar over the chat lens or the transcript viewer, null while closed
  alerts: OnPageAlert[]; // the alerts shown on the page while it is in front (features/alerts/onpage.ts), newest last
  closedOffer: { machineId: string; ids: string[]; text: string } | null; // a close just made through the page: a toast offers its agents back
  split: boolean; // the chat beside the terminal, asked for by a per-device pref; shown only on a wide screen with a mouse (app/split.ts)
  float: { machineId: string } | null; // the floating terminal's drawer, open on that machine's scratch shell; null while hidden
  prAt: PRAt | null; // where the pull request panel looks, null for the pane on screen
  jiraScope: JiraScope | null; // a folder's projects the Jira mode lists until Reset, an applied filter or a reload (a folder's ⋯ Issues…); never saved
  issueClosed: { machineId: string; repo: string; number: number; id: string; reason: "completed" | "not_planned" } | null; // an issue just closed from the page: a toast offers Reopen
};

const fromURL = readURL();
const mode = fromURL.mode ?? (fromURL.requested ? "herdr" : modeOf(readPref<string>("mode", "herdr")));
// a link to a turn is a jump waiting for that pane's chat, which opens on it
const linked = fromURL.turn ? { machineId: fromURL.turn.machineId, paneId: fromURL.turn.paneId, session: fromURL.turn.session, turn: fromURL.turn.turn, n: 1 } : null;

// savedFootprint is the inspector's saved open state, null while the person never chose: readPref keeps a stored value
// only in its fallback's shape, so a boolean read both ways agrees only when one is stored
function savedFootprint(): boolean | null {
  const asTrue = readPref<boolean>("footprint", true);
  return asTrue === readPref("footprint", false) ? asTrue : null;
}

export const app = createStore<AppState>({
  requested: fromURL.requested,
  lens: linked ? "chat" : (fromURL.lens ?? (fromURL.requested ? lensToOpen(openLensOf(readPref(OPEN_LENS_KEY, DEFAULT_OPEN_LENS)), isTouch ? "chat" : "terminal") : isTouch ? "chat" : "terminal")),
  mode,
  drawer: false,
  dialog: null,
  panel: fromURL.panel,
  search: "",
  notice: null,
  confirm: null,
  file: null,
  viewer: null,
  jump: linked,
  codeOpened: mode === "code",
  footprint: savedFootprint(),
  inspectorTab: tabOf(readPref(TAB_PREF, "overview")),
  sheet: false,
  codeFile: null,
  chatSession: null,
  chatLive: null,
  fleetAt: null,
  reviewAsked: null,
  lastFile: null,
  undone: 0,
  full: false,
  find: null,
  alerts: [],
  closedOffer: null,
  split: readPref("split", false),
  float: null,
  prAt: null,
  jiraScope: null,
  issueClosed: null,
});

let jumps = linked ? 1 : 0;
let codeOpens = 0;
let taskOpens = 0;

export const actions = {
  // a pane asked for by a click in the sidebar, a notification, a search hit, a task
  selectPane(machineId: string, paneId: string) {
    app.set({ requested: { machineId, paneId }, viewer: null, drawer: false, mode: "herdr" });
    writePref("mode", "herdr");
  },
  // the pane on screen kept as asked for when nothing was asked yet, so a background start never takes its place
  holdShown(shown: Located | null) {
    const held = heldSelection(app.get().requested, shown);
    if (held) app.set({ requested: held });
  },
  // a pane brought up by a notification, the Mac app's menu, an Activity row or Alt+N: the lens the person chose for that
  openPane(machineId: string, paneId: string) {
    actions.selectPane(machineId, paneId);
    const pref = openLensOf(readPref(OPEN_LENS_KEY, DEFAULT_OPEN_LENS));
    if (pref !== "keep") app.set({ lens: pref });
  },
  setLens(lens: Lens) {
    app.set({ lens });
  },
  setMode(mode: Mode) {
    app.set((s) => ({ mode, codeOpened: s.codeOpened || mode === "code", full: false, sheet: false }));
    writePref("mode", mode);
  },
  // openReview takes the person to the Review mode on a folder's changes: a task's worktree, from the task
  openReview(machineId: string, dir: string) {
    app.set({ mode: "review", reviewAsked: { machineId, dir } });
    writePref("mode", "review");
  },
  // openFleet takes the person to the Fleet place, to its setup table when asked
  openFleet(at: "setup" | null = null) {
    app.set({ mode: "fleet", fleetAt: at, full: false, sheet: false, dialog: null });
    writePref("mode", "fleet");
  },
  fleetShown() {
    app.set({ fleetAt: null });
  },
  reviewPicked() {
    app.set({ reviewAsked: null });
  },
  setFull(full: boolean) {
    app.set({ full });
  },
  toggleDrawer() {
    app.set((s) => ({ drawer: !s.drawer }));
  },
  closeDrawer() {
    app.set({ drawer: false });
  },
  // the floating terminal on a machine's scratch shell; hiding it leaves the shell running
  openFloat(machineId: string) {
    app.set({ float: { machineId }, drawer: false });
  },
  closeFloat() {
    app.set({ float: null });
  },
  openDialog(dialog: AppDialog) {
    app.set({ dialog });
  },
  closeDialog() {
    app.set({ dialog: null });
  },
  // an undo changed a folder: the Changes lens and the chat's undo buttons read it again
  noteUndone() {
    app.set({ undone: app.get().undone + 1 });
  },
  openPanel(panel: Panel) {
    app.set({ panel });
  },
  togglePanel(panel: Panel) {
    app.set((s) => ({ panel: s.panel === panel ? null : panel }));
  },
  closePanel() {
    app.set({ panel: null });
  },
  // the pull request panel on a checkout, a pull request asked for by its address
  openPRPanel(at: Omit<PRAt, "n">) {
    app.set((s) => ({ panel: "pr", prAt: { ...at, n: (s.prAt?.n ?? 0) + 1 } }));
  },
  // the search panel, with a query already typed
  openSearch(query = "") {
    app.set({ panel: "search", search: query });
  },
  notify(text: string, opts: { error?: boolean; brief?: boolean } = {}) {
    app.set({ notice: { text, ...opts } });
  },
  clearNotice() {
    app.set({ notice: null });
  },
  // ask shows a yes/no before something destructive; run goes on a yes
  ask(text: string, label: string, run: () => void) {
    app.set({ confirm: { text, label, run } });
  },
  closeConfirm() {
    app.set({ confirm: null });
  },
  openFile(machineId: string, paneId: string, target: FileTarget, dir = "") {
    app.set({ file: { machineId, paneId, dir, target }, lastFile: { machineId, path: target.path } });
  },
  retargetFile(target: FileTarget) {
    app.set((s) => ({ file: s.file ? { ...s.file, target } : s.file }));
  },
  closeFile() {
    app.set({ file: null });
  },
  // a transcript with no agent behind it, read only
  openViewer(hit: Viewer) {
    app.set({ viewer: hit, mode: "herdr", panel: null });
    writePref("mode", "herdr");
  },
  closeViewer() {
    app.set({ viewer: null });
  },
  jumpTo(machineId: string, paneId: string, session: string, turn: string) {
    app.set({ jump: { machineId, paneId, session, turn, n: ++jumps }, lens: "chat" });
  },
  // the chat took the jump: a later mount of the same pane starts at the bottom, in its live session
  clearJump() {
    app.set({ jump: null });
  },
  setInspectorTab(tab: InspectorTab) {
    app.set({ inspectorTab: tab });
    writePref(TAB_PREF, tab);
  },
  // openInspector opens the inspector on what was asked for — the files (Project stays when it was asked for, a saved
  // Prompts comes back as Agent) or the prompts; a narrow screen opens the sheet, a desk the rail (the footprint pref)
  openInspector(content: "files" | "prompts", narrow: boolean) {
    const tab = content === "prompts" ? "prompts" : filesTab();
    app.set(narrow ? { inspectorTab: tab, sheet: true } : { inspectorTab: tab, footprint: true });
    writePref(TAB_PREF, tab);
    if (!narrow) writePref("footprint", true);
  },
  closeInspector(narrow: boolean) {
    if (narrow) app.set({ sheet: false });
    else {
      app.set({ footprint: false });
      writePref("footprint", false);
    }
  },
  // toggleFootprint is the header's switch, which keeps the tab last shown: open is whether the inspector stands open now, by the person's choice or the desk's rule
  toggleFootprint(open: boolean) {
    if (open) actions.closeInspector(false);
    else {
      app.set({ footprint: true });
      writePref("footprint", true);
    }
  },
  // togglePrompts opens the inspector on the prompts, or closes it when the prompts are already what is shown; deskOpen is
  // whether the desk's inspector stands open now (the person's choice or the desk's rule)
  togglePrompts(narrow: boolean, deskOpen: boolean) {
    const s = app.get();
    if ((narrow ? s.sheet : deskOpen) && s.inspectorTab === "prompts") actions.closeInspector(narrow);
    else actions.openInspector("prompts", narrow);
  },
  // the Code mode on that machine and folder, with the file open
  showChatSession(chatSession: string | null) {
    app.set({ chatSession });
  },
  // the chat lens noted the pane's own session id (null once it is gone)
  setChatLive(chatLive: string | null) {
    app.set((s) => (s.chatLive === chatLive ? {} : { chatLive }));
  },
  // the find bar: opened again, it keeps its query and takes the focus back
  openFind() {
    app.set((s) => ({ find: { query: s.find?.query ?? "", at: s.find?.at ?? 0, total: s.find?.total ?? 0, rows: s.find?.rows ?? 0, truncated: s.find?.truncated ?? false, opened: (s.find?.opened ?? 0) + 1, steps: s.find?.steps ?? 0, by: s.find?.by ?? 1 } }));
  },
  closeFind() {
    app.set({ find: null });
  },
  setFindQuery(query: string) {
    app.set((s) => (s.find ? { find: { ...s.find, query, at: 0, rows: 0, truncated: false } } : {}));
  },
  stepFind(by: 1 | -1) {
    app.set((s) => (s.find ? { find: { ...s.find, at: step(s.find.at, s.find.total, by), steps: s.find.steps + 1, by } } : {}));
  },
  // the terminal's older rows were read for the query: how many, and whether rows before them were not
  foundRows(rows: number, truncated: boolean) {
    app.set((s) => (s.find && (s.find.rows !== rows || s.find.truncated !== truncated) ? { find: { ...s.find, rows, truncated } } : {}));
  },
  // the lens counted the matches of the query shown; the terminal says which one it stands on too
  foundMatches(total: number, at?: number) {
    app.set((s) => {
      if (!s.find) return {};
      const now = at ?? clamp(s.find.at, total);
      return s.find.total !== total || s.find.at !== now ? { find: { ...s.find, total, at: now } } : {};
    });
  },
  openInCode(machineId: string, folder: string, path: string, line?: number) {
    app.set({ mode: "code", codeOpened: true, codeFile: { machineId, folder, path, line, n: ++codeOpens } });
    writePref("mode", "code");
  },
  // an alert shown in the corner while the page is in front; the same one once, the newest few
  addAlert(alert: OnPageAlert) {
    app.set({ alerts: keepNewest(app.get().alerts, alert) });
  },
  dismissAlert(id: string) {
    app.set({ alerts: app.get().alerts.filter((alert) => alert.id !== id) });
  },
  // the alerts still standing, a question answered elsewhere taken down (features/alerts/onpage.ts stillStanding)
  setAlerts(alerts: OnPageAlert[]) {
    app.set({ alerts });
  },
  // the toast that offers back the agents a close just stopped; null takes it down
  setClosedOffer(closedOffer: AppState["closedOffer"]) {
    app.set({ closedOffer });
  },
  // openIssues opens the GitHub issues panel on the repository picked, else following the pane on screen
  openIssues() {
    app.set({ panel: "issues" });
  },
  // setJiraScope lists a folder's projects in the Jira mode instead of the person's own filter; null goes back to it
  setJiraScope(jiraScope: JiraScope | null) {
    app.set({ jiraScope });
  },
  setIssueClosed(issueClosed: AppState["issueClosed"]) {
    app.set({ issueClosed });
  },
  // the chat beside the terminal, on or off; a pref per device, since a width suits a screen
  toggleSplit() {
    const split = !app.get().split;
    app.set({ split });
    writePref("split", split);
  },
};
