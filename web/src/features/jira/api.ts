// The person's Jira site on the server: read with the token masked, set, removed, tested, and an issue made a task.

import { getJSON, sendJSON } from "@/lib/http";
import type { JiraIssue } from "@/features/roster/api";

export type JiraView = { site: string; account: string; has_token: boolean; cloud: boolean };

export const fetchJira = () => getJSON<JiraView>("/api/jira");

// saveJira sets the site; an empty token keeps the one the server holds
export const saveJira = (site: string, account: string, token: string) => sendJSON<JiraView>("PUT", "/api/jira", { site, account, token });

export const removeJira = () => sendJSON<JiraView>("DELETE", "/api/jira");

export const testJira = () => sendJSON<{ ok: boolean; who: string; projects: number }>("POST", "/api/jira/test");

// JiraItem is an issue as the Jira mode's list shows it: the chip's words and the issue's type
export type JiraItem = JiraIssue & { type: string };
// JiraFound is what one look at the list answers: the JQL sent, the issues it named, and whether the site has more
export type JiraFound = { jql: string; issues: JiraItem[]; more: boolean };
// JiraFull is an issue whole, its description as Markdown
export type JiraFull = JiraIssue & { type: string; reporter: string; labels: string[]; description: string };

export const searchJira = (jql: string, q: string) => getJSON<JiraFound>(`/api/jira/search?${new URLSearchParams({ jql, q })}`);

export const getJiraIssue = (key: string) => getJSON<JiraFull>(`/api/jira/issue?${new URLSearchParams({ key })}`);
