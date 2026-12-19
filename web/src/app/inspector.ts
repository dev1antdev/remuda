// The inspector beside a pane's lenses: which tabs a place has, which one shows, and whether an open sheet may
// stay. Pure: the store actions and the inspector read the same rules, tested in node.

export type InspectorTab = "agent" | "project" | "prompts";
export type InspectorPlace = "pane" | "transcript";

// TAB_PREF is where the tab asked for is kept, per device
export const TAB_PREF = "footprint.tab";

// tabOf is the tab asked for as stored: project or prompts as given, anything else the usual Agent
export function tabOf(value: unknown): InspectorTab {
  return value === "project" || value === "prompts" ? value : "agent";
}

// filesTab is the files tab to open: Project stays when it was asked for, anything else (Prompts too) goes to Agent
export function filesTab(asked: InspectorTab): "agent" | "project" {
  return asked === "project" ? "project" : "agent";
}

// inspectorTabs is the tabs a place has: an agent pane has Agent, Project and — while the chat is shown — Prompts; a
// transcript on its own has Prompts alone
export function inspectorTabs(place: InspectorPlace, chatShown: boolean): { tab: InspectorTab; enabled: boolean }[] {
  if (place === "transcript") return [{ tab: "prompts", enabled: true }];
  return [
    { tab: "agent", enabled: true },
    { tab: "project", enabled: true },
    { tab: "prompts", enabled: chatShown },
  ];
}

// shownTab is the tab on screen: the one asked for while it is enabled, else Agent when the place has it, else none
export function shownTab(asked: InspectorTab, tabs: { tab: InspectorTab; enabled: boolean }[]): InspectorTab | null {
  if (tabs.some((entry) => entry.tab === asked && entry.enabled)) return asked;
  return tabs.some((entry) => entry.tab === "agent" && entry.enabled) ? "agent" : null;
}

// sheetHolds says whether an open sheet may stay: only on a narrow screen, for a place with an inspector, with the
// pane uncovered and something to show; whatever fails it closes the sheet rather than leaving it to come back
export function sheetHolds(narrow: boolean, place: InspectorPlace | null, covered: boolean, shown: InspectorTab | null): boolean {
  return narrow && place !== null && !covered && shown !== null;
}
