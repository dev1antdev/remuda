// What an agent starting on an issue is first told, and the branch it works on: the issue's key and summary, its
// description as Markdown, its address, and the guard sentence that says whose words these are. Pure.

import { JIRA_GUARD } from "@/lib/guard";
import type { JiraFull } from "./api";

// jiraPrompt is the first prompt of an agent on an issue, with /grill-me in front for a grooming pass
export function jiraPrompt(issue: JiraFull, groom: boolean): string {
  const parts = [`${issue.key}: ${issue.summary}`, issue.description.trim(), `Jira issue ${issue.key}: ${issue.url}`, JIRA_GUARD];
  return (groom ? "/grill-me " : "") + parts.filter(Boolean).join("\n\n");
}

// jiraBranch is a branch named after the issue: "crmops-6279-conflicts-with-the-base-branch"
export function jiraBranch(key: string, summary: string): string {
  const slug = summary
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return [key.toLowerCase(), slug].filter(Boolean).join("-");
}

// projectOf is the issue's project: CRMOPS for CRMOPS-6279
export function projectOf(key: string): string {
  const at = key.lastIndexOf("-");
  return at > 0 ? key.slice(0, at) : key;
}
