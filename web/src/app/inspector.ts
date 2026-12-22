// The inspector beside a pane's lenses: which tabs a place has, which one shows, and whether an open sheet may
// stay. Pure: the store actions and the inspector read the same rules, tested in node.

export type InspectorTab = "overview" | "agent" | "project" | "prompts";
export type InspectorPlace = "pane" | "transcript";

// TAB_PREF is where the tab asked for is kept, per device
export const TAB_PREF = "footprint.tab";

// tabOf is the tab asked for as stored: agent, project or prompts as given, anything else the usual Overview
export function tabOf(value: unknown): InspectorTab {
  return value === "agent" || value === "project" || value === "prompts" ? value : "overview";
}

// filesTab is the tab the files open on: Project, whatever tab was asked for last
export const filesTab = (): "project" => "project";

// railOpen says whether the desk's inspector is open: what the person saved when they chose, else open at a wide
// desk on an agent pane (WIDE_DESK_QUERY) and closed anywhere else
export const railOpen = (saved: boolean | null, wideAgentPane: boolean): boolean => saved ?? wideAgentPane;

// inspectorTabs is the tabs a place has: an agent pane has Overview, Agent, Project and — while the chat is shown —
// Prompts; a transcript on its own has Prompts alone
export function inspectorTabs(place: InspectorPlace, chatShown: boolean): { tab: InspectorTab; enabled: boolean }[] {
  if (place === "transcript") return [{ tab: "prompts", enabled: true }];
  return [
    { tab: "overview", enabled: true },
    { tab: "agent", enabled: true },
    { tab: "project", enabled: true },
    { tab: "prompts", enabled: chatShown },
  ];
}

// shownTab is the tab on screen: the one asked for while it is enabled, else Overview when the place has it, else none
export function shownTab(asked: InspectorTab, tabs: { tab: InspectorTab; enabled: boolean }[]): InspectorTab | null {
  if (tabs.some((entry) => entry.tab === asked && entry.enabled)) return asked;
  return tabs.some((entry) => entry.tab === "overview" && entry.enabled) ? "overview" : null;
}

// stepTab is where ← → Home and End take the focus over the enabled tabs: the arrows round and round, Home and End to the
// ends — null for any other key or a place with no enabled tab
export function stepTab(tabs: { tab: InspectorTab; enabled: boolean }[], from: InspectorTab, key: string): InspectorTab | null {
  const enabled = tabs.filter((entry) => entry.enabled).map((entry) => entry.tab);
  if (enabled.length === 0 || (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End")) return null;
  if (key === "Home") return enabled[0]!;
  if (key === "End") return enabled[enabled.length - 1]!;
  const at = enabled.indexOf(from);
  if (at < 0) return key === "ArrowRight" ? enabled[0]! : enabled[enabled.length - 1]!;
  return enabled[(at + (key === "ArrowRight" ? 1 : enabled.length - 1)) % enabled.length]!;
}

// sheetHolds says whether an open sheet may stay: only on a narrow screen, for a place with an inspector, with the
// pane uncovered and something to show; whatever fails it closes the sheet rather than leaving it to come back
export function sheetHolds(narrow: boolean, place: InspectorPlace | null, covered: boolean, shown: InspectorTab | null): boolean {
  return narrow && place !== null && !covered && shown !== null;
}
