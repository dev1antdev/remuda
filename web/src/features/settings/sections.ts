// The sections of Settings: which ones the dialog lists, in five groups — Interface is this device's, the rest the
// cockpit's — which one is on screen, where an arrow key takes the list, and the settings search over their names.

import { english, t } from "@/lib/i18n";
import { rank } from "@/features/palette/rank";
import type { IconName } from "@/ui/icons";

export const SECTION_IDS = ["look", "sidebar", "general", "usage", "automations", "repos", "sleep", "jira", "backups", "timelapse", "devices", "server"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

// Scope says whose a section's setting is: this device's alone, or every device's through the cockpit
export type Scope = "device" | "cockpit";
export type GroupId = "interface" | "work" | "integrations" | "monitoring" | "system";
export type Section = { id: SectionId; label: string; icon: IconName };
export type SectionGroup = { id: GroupId; label: string; scope: Scope; sections: Section[] };

// SettingHit is one row of the search's results: a section itself (label null) or one of its settings
export type SettingHit = { section: SectionId; label: string | null; title: string; where: string; icon: IconName };

// SECTION_PREF keeps the section last shown, per device
export const SECTION_PREF = "settings.section";
export const FIRST_SECTION: SectionId = "look";

export const scopeLabel = (scope: Scope): string => (scope === "device" ? t("This device") : t("All devices"));

// sectionGroups is the list as the dialog draws it; a viewer keeps this device's sections alone
export function sectionGroups(viewOnly: boolean, hasServer = false): SectionGroup[] {
  const iface: SectionGroup = {
    id: "interface",
    label: t("Interface"),
    scope: "device",
    sections: [
      { id: "look", label: t("Look"), icon: "palette" },
      { id: "sidebar", label: t("Sidebar"), icon: "columns" },
      { id: "general", label: t("General"), icon: "sliders" },
    ],
  };
  if (viewOnly) return [iface];
  const cockpit = (id: GroupId, label: string, sections: Section[]): SectionGroup => ({ id, label: t(label), scope: "cockpit", sections });
  return [
    iface,
    cockpit("work", "Work", [
      { id: "automations", label: t("Automations"), icon: "calendar" },
      { id: "repos", label: t("Repositories"), icon: "folder-git" },
      { id: "sleep", label: t("Sleep and resume"), icon: "moon" },
    ]),
    cockpit("integrations", "Integrations", [{ id: "jira", label: t("Jira"), icon: "tag" }]),
    cockpit("monitoring", "Monitoring", [
      { id: "usage", label: t("Usage"), icon: "chart" },
      { id: "timelapse", label: t("Timelapse"), icon: "film" },
      ...(hasServer ? [{ id: "server" as const, label: t("Server"), icon: "server" as const }] : []),
    ]),
    cockpit("system", "System", [
      { id: "backups", label: t("Backups"), icon: "archive" },
      { id: "devices", label: t("Devices"), icon: "monitor" },
    ]),
  ];
}

// SETTING_NAMES is each section's settings by the English words its component passes to t(), so the search can find
// them in either language; sections.ts.test.ts holds every key to a Russian translation and a t("<key>") in a source
export const SETTING_NAMES: Record<SectionId, readonly string[]> = {
  look: ["Theme", "Dark theme", "Light theme", "Accent", "Text size", "Code & terminal font", "Density", "Panels", "Status bar", "Plan limits: what remains", "Sync these settings between devices"],
  sidebar: ["Order", "Row label", "Fresh for", "Stale after", "List shell panes too", "Show the prompt cache countdown"],
  general: ["Language", "Alerts on this device", "Keyboard shortcuts"],
  usage: ["Budgets"],
  automations: [],
  repos: [],
  sleep: ["Wake a sleeping workspace when I open it", "Resume automatically next time", "Put an idle agent to sleep after"],
  jira: ["Site", "API token"],
  backups: ["Machine", "Every night at", "Copies kept"],
  timelapse: ["Record the agents' turns"],
  devices: ["Pair a new device", "Viewer links", "Agent keys"],
  server: [],
};

// findSettings ranks the sections and settings of these groups that the typed words hit, the best first; only the
// groups given are searched, so a viewer finds none of the cockpit's
export function findSettings(groups: SectionGroup[], query: string): SettingHit[] {
  if (!query.trim()) return [];
  const entries: { hit: SettingHit; title: string; keywords: string[] }[] = [];
  for (const group of groups) {
    for (const section of group.sections) {
      const prefix = `${section.label} · ${scopeLabel(group.scope)}`;
      const original = english(section.label);
      entries.push({
        hit: { section: section.id, label: null, title: section.label, where: `${group.label} · ${scopeLabel(group.scope)}`, icon: section.icon },
        title: section.label,
        keywords: original !== section.label ? [original] : [],
      });
      for (const name of SETTING_NAMES[section.id]) {
        const label = t(name);
        entries.push({
          hit: { section: section.id, label, title: label, where: prefix, icon: section.icon },
          title: label,
          keywords: label !== name ? [name] : [],
        });
      }
    }
  }
  return rank(entries, query).map((entry) => entry.hit);
}

// listedIds is every section listed, in the list's order
export function listedIds(groups: SectionGroup[]): SectionId[] {
  return groups.flatMap((group) => group.sections.map((section) => section.id));
}

// shownSection is the section to draw for what was asked or kept: that one while the list has it, else the first
export function shownSection(groups: SectionGroup[], asked: unknown): SectionId {
  const ids = listedIds(groups);
  return ids.find((id) => id === asked) ?? ids[0] ?? FIRST_SECTION;
}

// groupOf is the group that holds a section, for its scope
export function groupOf(groups: SectionGroup[], id: SectionId): SectionGroup | undefined {
  return groups.find((group) => group.sections.some((section) => section.id === id));
}

// stepSection is where a key takes the list from the section in the focus: the arrows a step either way, round and
// round, Home and End to its ends; null for any other key
export function stepSection(ids: SectionId[], from: SectionId, key: string): SectionId | null {
  const at = ids.indexOf(from);
  if (at < 0) return null;
  const to = key === "ArrowDown" || key === "ArrowRight" ? at + 1 : key === "ArrowUp" || key === "ArrowLeft" ? at - 1 : key === "Home" ? 0 : key === "End" ? ids.length - 1 : null;
  return to === null ? null : (ids[(to + ids.length) % ids.length] ?? null);
}
