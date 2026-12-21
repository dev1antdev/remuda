// The Jira mode's filter and list state: what the list shows, what says so, and the words of its empty and error
// states. Pure.

import { t, tn } from "@/lib/i18n";
import { keyOf } from "./jira";

// DEFAULT_JQL is the list shown until the person writes their own, as internal/jira's Compose has it
export const DEFAULT_JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

// JQL_PREF is the per-device pref the Jira mode's filter is kept under
export const JQL_PREF = "jira.jql";

const PROJECT = /^[A-Z][A-Z0-9_]+$/;
const ONE_PROJECT_JQL = /^project = "([A-Z][A-Z0-9_]+)" AND statusCategory != Done ORDER BY updated DESC$/;
const SEVERAL_PROJECTS_JQL = /^project in \(("[A-Z][A-Z0-9_]+"(?:, "[A-Z][A-Z0-9_]+")+)\) AND statusCategory != Done ORDER BY updated DESC$/;

// projectJql is the list of a folder's projects: their open issues, the latest first; "" (the default list) for none
export function projectJql(projects: string[]): string {
  const names = projects.filter((name) => PROJECT.test(name));
  if (names.length === 0) return "";
  const where = names.length === 1 ? `project = "${names[0]}"` : `project in (${names.map((name) => `"${name}"`).join(", ")})`;
  return `${where} AND statusCategory != Done ORDER BY updated DESC`;
}

// JiraScope is a folder's projects the Jira mode lists for now: the page's own, never the pref
export type JiraScope = { projects: string[] };

// listedJql is the JQL the list is read with: the scope's projects while one is set, else the person's own
export function listedJql(stored: string, scope: JiraScope | null): string {
  const scoped = scope ? projectJql(scope.projects) : "";
  return scoped || stored;
}

// projectsOfJql is the projects of a JQL exactly as projectJql writes it, [] for any other JQL
export function projectsOfJql(jql: string): string[] {
  const text = jql.trim();
  const one = ONE_PROJECT_JQL.exec(text);
  if (one) return [one[1]!];
  const several = SEVERAL_PROJECTS_JQL.exec(text);
  if (several) return [...several[1]!.matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map((match) => match[1]!);
  return [];
}

// isCustom says whether the person wrote the JQL in use, rather than the default one
export const isCustom = (jql: string): boolean => {
  const trimmed = jql.trim();
  return trimmed !== "" && trimmed !== DEFAULT_JQL;
};

// scopeName is what the list is read with, in words: the filter button and the empty state say it
export function scopeName(jql: string): string {
  const projects = projectsOfJql(jql);
  if (projects.length > 0) return tn(projects.length, "Project {projects}", "Projects {projects}", { projects: projects.join(", ") });
  return isCustom(jql) ? t("Custom JQL") : t("My open issues");
}

// emptyWords are the title, hint and whether to offer Reset when the list came back empty
export function emptyWords(jql: string, q: string, scoped = false): { title: string; hint: string; reset: boolean } {
  const text = q.trim();
  const custom = isCustom(jql) || scoped;
  const scope = scopeName(jql);
  if (text === "") {
    return { title: t("No issues in {scope}.", { scope }), hint: scoped ? t("Reset to go back to your own filter.") : custom ? t("Reset the filter to go back to your open issues.") : t("Your open issues show here. Write your own JQL under Filter."), reset: custom };
  }
  const key = keyOf(text);
  if (key) return { title: t("No issue {key} on this site, or the account cannot see it.", { key }), hint: "", reset: false };
  return { title: t("Nothing matches “{q}” in {scope}.", { q: text, scope }), hint: t("A key or an issue's link finds it whatever the filter."), reset: custom };
}

// startReason is why Start agent cannot run yet: no repository on a connected machine, or none picked; "" when it can
export function startReason(places: number, chosen: boolean): string {
  if (places === 0) return t("Open a workspace of a git repository on a connected machine first.");
  return chosen ? "" : t("Pick where the agent starts.");
}

export type ListState = "error" | "skeleton" | "empty" | "rows" | "settling";

// listState is what the list area shows: a failed read first, then the first read's skeleton, the rows, the empty state
// once a read has settled, or nothing new while an empty list is read again
export function listState(error: string, loaded: boolean, fetching: boolean, count: number): ListState {
  if (error) return "error";
  if (!loaded) return "skeleton";
  if (count > 0) return "rows";
  return fetching ? "settling" : "empty";
}
