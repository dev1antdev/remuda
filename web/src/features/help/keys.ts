import { t } from "@/lib/i18n";
// Every key the page answers, in groups, for the sheet behind ?. The one list to read; each binding lives where it is
// handled (the Shell, the composer, the review's keys.ts, the palette).

// a chord per key cap, "⌘ K"; `viewer: false` marks a key a viewer link's page does not answer
export type KeyRow = { keys: string[]; what: string; viewer?: false };
export type KeyGroup = { title: string; rows: KeyRow[]; viewer?: false };

// keyGroups is the sheet's list; for a viewer it leaves out the keys of what a viewer has not got — the composer, the
// Changes lens, Tasks, the live terminal, the floating one, reopening a closed agent
export function keyGroups(mac: boolean, viewOnly = false): KeyGroup[] {
  const groups = allGroups(mac);
  if (!viewOnly) return groups;
  return groups.filter((g) => g.viewer !== false).map((g) => ({ ...g, rows: g.rows.filter((r) => r.viewer !== false) }));
}

function allGroups(mac: boolean): KeyGroup[] {
  const mod = mac ? "⌘" : "Ctrl";
  return [
    {
      title: t("Everywhere"),
      rows: [
        { keys: [`${mod} K`], what: t("the command palette: any agent, any command") },
        { keys: ["?"], what: t("this sheet") },
        { keys: ["Alt N"], what: t("the next agent that needs you") },
        { keys: ["Alt A"], what: t("the state band: then 1–9 press that choice, Esc sends the dialog's Esc"), viewer: false },
        { keys: ["Alt ]", "Alt ["], what: t("the next or previous agent in the herd's order") },
        { keys: ["Alt Z"], what: t("reopen an agent whose tab or workspace closed"), viewer: false },
        { keys: [mac ? "⌃ `" : "Ctrl `"], what: t("the floating terminal: a shell of its own over any screen, shown or hidden; from a terminal too"), viewer: false },
        { keys: ["Alt H"], what: t("screen-sharing mode: the folders and machines you marked read as neutral names") },
        { keys: [mac ? "⌘ ⇧ ↵" : "Ctrl ⇧ ↵"], what: t("full screen: the lens alone, on or off; from a terminal or the composer too") },
        { keys: ["Esc"], what: t("close a dialog, a menu, the file viewer; leave full screen") },
        { keys: ["←", "→"], what: t("a panel's edge once Tab lands on it; ⇧ by more, ↵ its usual width") },
        { keys: ["←", "→", "Home", "End"], what: t("the lenses once Tab lands on one; ↵ or Space opens it") },
      ],
    },
    {
      title: t("Chat"),
      rows: [
        { keys: ["↵"], what: t("send"), viewer: false },
        { keys: ["⇧ ↵"], what: t("a new line"), viewer: false },
        { keys: ["↑", "↓"], what: t("what you sent before, on an empty line"), viewer: false },
        { keys: ["Alt ↵"], what: t("keep the text as a note in the agent's queue, sent only when you press Send on it"), viewer: false },
        { keys: ["Q"], what: t("quote the text selected in an answer into your reply"), viewer: false },
        { keys: [`${mod} F`], what: t("find in this conversation") },
        { keys: ["↵", "⇧ ↵", "Esc"], what: t("the next or previous match in the find bar, close it") },
        { keys: ["↑", "↓", "↵", "Tab", "Esc"], what: t("walk the / commands or @ files offered at the caret, pick one, close the list"), viewer: false },
        { keys: ["↑", "↓", "↵", "Esc"], what: t("answer the agent's question with the buttons under it"), viewer: false },
      ],
    },
    {
      title: t("Changes"),
      viewer: false,
      rows: [
        { keys: ["j", "k"], what: t("the next or previous file") },
        { keys: ["↑", "↓"], what: t("the lines of the open file") },
        { keys: ["n", "p"], what: t("the next or previous hunk") },
        { keys: ["c"], what: t("comment on the line") },
        { keys: [`${mod} ↵`], what: t("add the comment to the review") },
        { keys: ["o"], what: t("open the file there") },
        { keys: ["s"], what: t("one column or two") },
        { keys: ["Esc"], what: t("leave the line") },
      ],
    },
    {
      title: t("Git"),
      rows: [
        { keys: ["↑", "↓"], what: t("the commit above or below; its details follow") },
        { keys: ["Home", "End"], what: t("the first or last commit read") },
        { keys: ["↵", t("Space")], what: t("open or close the commit's details") },
        { keys: ["Esc"], what: t("close the commit's details") },
      ],
    },
    {
      title: t("Palette"),
      rows: [
        { keys: ["↑", "↓"], what: t("move") },
        { keys: ["↵"], what: t("run") },
        { keys: ["Esc"], what: t("close") },
      ],
    },
    {
      title: t("Timelapse"),
      rows: [
        { keys: [t("Space")], what: t("play or pause the turn") },
        { keys: ["←", "→"], what: t("the frame before or after") },
        { keys: ["↵", "⇧ ↵"], what: t("in the find: the next or previous place the text stood on screen") },
      ],
    },
    {
      title: t("Tasks"),
      viewer: false,
      rows: [
        { keys: [`${mod} ↵`], what: t("post a comment") },
        { keys: ["↵"], what: t("open the card under the focus") },
        { keys: [`${mod} ${t("click")}`, `⇧ ${t("click")}`], what: t("select a task, or the range up to it; a long press on a phone — the bar under the list moves, labels, finishes or deletes them") },
        { keys: ["Esc"], what: t("clear the selection") },
      ],
    },
    {
      title: t("Terminal"),
      viewer: false,
      rows: [
        { keys: [mac ? "⌘ F" : "Ctrl ⇧ F"], what: t("find in the scrollback") },
        { keys: [t("any key")], what: t("goes to the app in the pane; the tab strip's key bar types ⏎, Esc, Tab, the arrows, and holds Ctrl or Alt for the next key") },
      ],
    },
  ];
}
