// The palette's list: every pane as a row to jump to, every command the page offers, and their order by
// what was typed. Pure: the rows are built from the roster, the ranking from words.

import type { FolderIconRef, Machine, Pane, Session, Tab } from "@/features/roster/api";
import { machineHue } from "@/features/roster/hue";
import { displayOf, markOf, recentRows, rowLabel, stateWords, type Display, type RadarPrefs } from "@/features/roster/radar";
import { basename } from "@/lib/text";
import { folderOf } from "@/features/roster/workspaces";
import type { IconName } from "@/ui/icons";
import { VENDOR_NAME } from "@/ui/brand";
import { t } from "@/lib/i18n";

export type Selection = { machineId: string; paneId: string };

export type PaneRow = { machineId: string; paneId: string; agent: string; display: Display; alert?: string; mark: string; current: boolean; folder: { name: string; icon?: FolderIconRef } };

export type Entry = {
  id: string;
  kind: "pane" | "command";
  title: string;
  hint?: string; // in grey after the title: the workspace and machine, or what the command does
  detail?: string; // at the right edge: the agent's state
  keywords: string[]; // what else the typed words may hit
  pane?: PaneRow;
  hue?: number; // the pane's machine, as a dot before the hint; none for the local one
  icon?: IconName;
  danger?: boolean;
  always?: boolean; // listed whatever was typed, after the rest
  here?: boolean; // a command about the pane or workspace on screen: "This workspace" when nothing is typed
  shortcut?: string; // the page-wide key that does the same, drawn as a key cap
  run: () => void;
};

export const RECENT_KEY = "palette.recent";
export const MAX_RECENT = 8;
export const SHOWN_RECENT = 5;

export type SectionKind = "pinned" | "recent" | "agents" | "here" | "commands" | "always";
export type Section = { kind: SectionKind; entries: Entry[] };

// recordable says whether running the entry is kept in the recent list: danger and the search row never are
export const recordable = (entry: Entry): boolean => !entry.danger && !entry.always;

// remember puts an id first among the recent ones, once, keeping at most MAX_RECENT
export function remember(recent: string[], id: string): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, MAX_RECENT);
}

// selectedAt is the index of the entry with this id, else 0: the highlight follows its entry when the list reorders
export function selectedAt(list: Entry[], id: string | null): number {
  const at = id === null ? -1 : list.findIndex((entry) => entry.id === id);
  return at < 0 ? 0 : at;
}

// Masked is what a pane of a folder hidden while the screen is shared reads as: its folder's and machine's neutral names
export type Masked = { folder: string; machine: string };

// paneTitle is what a pane is called in the palette: its row label, or for a folder hidden while the screen is shared its
// agent's name alone, never its own title or a tab name of the person's
export function paneTitle(pane: Pane, tab: Tab, workspace: string, prefs: RadarPrefs, masked: boolean): string {
  if (masked) return pane.agent ? (VENDOR_NAME[pane.agent] ?? pane.agent) : t("shell");
  return rowLabel(pane, tab, workspace, prefs);
}

// tabName is a tab in a command's words: the name the person gave it, quoted, else its number; the number alone while
// its folder is hidden for a shared screen
export function tabName(tab: Tab, masked: boolean): string {
  return tab.named && !masked ? `“${tab.label}”` : String(tab.number);
}

// paneEntries is every pane on every machine, each machine's liveliest first, shells at its end; the floating terminal's
// own shell is the drawer's, not a row; a pane masked by the screen-sharing mode goes by its agent and the neutral
// names, its own title, folder and tab name left out.
export function paneEntries(
  machines: Machine[],
  prefs: RadarPrefs,
  now: number,
  step: number,
  current: Selection | null,
  open: (machineId: string, paneId: string) => void,
  masked: (machine: Machine, session: Session) => Masked | null = () => null,
): Entry[] {
  const out: Entry[] = [];
  for (const machine of machines) {
    for (const { pane, tab, session } of recentRows(machine, { ...prefs, shells: true })) {
      if (session.scratch) continue;
      const display: Display = pane.agent ? displayOf(pane, prefs, now) : "idle";
      const alert = pane.radar?.alert;
      const mask = masked(machine, session);
      out.push({
        id: `pane:${machine.id}|${pane.id}`,
        kind: "pane",
        title: paneTitle(pane, tab, session.name, prefs, !!mask),
        hint: mask ? `${mask.folder}${machine.id !== "local" ? ` · ${mask.machine}` : ""}` : `${session.name}${machine.id !== "local" ? ` · ${machine.label}` : ""}`,
        hue: machineHue(machine.id) ?? undefined,
        detail: pane.agent ? (alert ?? stateWords(display, pane.radar?.last_active, now, pane.radar?.since)) : t("shell"),
        keywords: mask ? [mask.folder, mask.machine, pane.agent || "shell"] : [session.name, machine.label, pane.agent || "shell", basename(pane.cwd), tab.named ? tab.label : ""].filter(Boolean),
        pane: {
          machineId: machine.id,
          paneId: pane.id,
          agent: pane.agent,
          display,
          alert,
          mark: alert ? "!" : pane.agent ? markOf(display, step) : "$",
          current: current?.machineId === machine.id && current.paneId === pane.id,
          folder: mask ? { name: mask.folder } : { name: basename(folderOf(session)) || session.name, icon: session.icon },
        },
        run: () => open(machine.id, pane.id),
      });
    }
  }
  return out;
}

// rank keys on a title, its keywords and, for a shell, the lack of an agent in its pane
type Ranked = Pick<Entry, "title" | "keywords" | "pane">;

// rank keeps the entries every typed word hits, the best hits first, an agent before a shell at the same
// score, ties in the given order; nothing typed keeps them all.
export function rank<T extends Ranked>(entries: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  const hits: { entry: T; score: number; index: number }[] = [];
  entries.forEach((entry, index) => {
    const score = scoreOf(entry, words);
    if (score > 0) hits.push({ entry, score, index });
  });
  hits.sort((a, b) => b.score - a.score || shell(a.entry) - shell(b.entry) || a.index - b.index);
  return hits.map((h) => h.entry);
}

// arrange lays the entries out in sections: nothing typed puts pinned agents, the recent ones, then every agent,
// the commands about the pane on screen and the rest, each entry once; a typed query ranks agents then commands as before.
export function arrange(all: Entry[], query: string, pins: string[], recent: string[]): Section[] {
  const always = all.filter((e) => e.always);
  const typed = query.trim();
  if (typed) {
    const rest = all.filter((e) => !e.always);
    const of = (kind: Entry["kind"]) => rank(rest.filter((e) => e.kind === kind), typed);
    return sections(["agents", of("pane")], ["commands", of("command")], ["always", always]);
  }
  const byId = new Map<string, Entry>();
  for (const entry of all) if (!entry.always && !byId.has(entry.id)) byId.set(entry.id, entry);
  const taken = new Set<string>();
  const take = (entry: Entry) => {
    taken.add(entry.id);
    return entry;
  };
  const pinned = pins.flatMap((pin) => {
    const entry = byId.get(`pane:${pin}`);
    return entry && !taken.has(entry.id) ? [take(entry)] : [];
  });
  const recentRows: Entry[] = [];
  for (const id of recent) {
    if (recentRows.length >= SHOWN_RECENT) break;
    const entry = byId.get(id);
    if (entry && !taken.has(entry.id) && recordable(entry) && !entry.pane?.current) recentRows.push(take(entry));
  }
  const rest = all.filter((e) => !e.always && !taken.has(e.id));
  return sections(
    ["pinned", pinned],
    ["recent", recentRows],
    ["agents", rest.filter((e) => e.kind === "pane")],
    ["here", rest.filter((e) => e.kind === "command" && e.here)],
    ["commands", rest.filter((e) => e.kind === "command" && !e.here)],
    ["always", always],
  );
}

const sections = (...pairs: [SectionKind, Entry[]][]): Section[] =>
  pairs.filter(([, entries]) => entries.length > 0).map(([kind, entries]) => ({ kind, entries }));

const shell = (entry: Ranked) => (entry.pane && !entry.pane.agent ? 1 : 0);

// scoreOf adds up each word's best hit, a hit in the title counting double; a word that hits nothing drops the entry.
// A shell counts half: its title is only its folder's name, which the agent beside it carries as a keyword.
function scoreOf(entry: Ranked, words: string[]): number {
  const title = entry.title.toLowerCase();
  const keywords = entry.keywords.map((k) => k.toLowerCase());
  const weight = shell(entry) ? 0.5 : 1;
  let total = 0;
  for (const word of words) {
    let best = 2 * hit(title, word, true);
    for (const keyword of keywords) best = Math.max(best, hit(keyword, word, false));
    if (best === 0) return 0;
    total += weight * best;
  }
  return total;
}

// hit grades where a word sits in a text: the whole of it, its start, the start of a word in it, anywhere, or — in a title only — as initials.
function hit(text: string, word: string, loose: boolean): number {
  if (text === word) return 6;
  if (text.startsWith(word)) return 5;
  if (new RegExp(`[^\\p{L}\\p{N}]${escape(word)}`, "u").test(text)) return 4;
  if (text.includes(word)) return 3;
  return loose && initials(text, word) ? 1 : 0;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// initials: each letter of the word starts a later word of the text ("gw" for "Go to the Wall").
function initials(text: string, word: string): boolean {
  const starts = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w[0]!);
  let at = 0;
  for (const ch of word) {
    at = starts.indexOf(ch, at);
    if (at < 0) return false;
    at++;
  }
  return true;
}
