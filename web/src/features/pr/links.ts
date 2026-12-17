// A GitHub pull request's or a GitLab merge request's address read into what the panel opens on — from a chip's menu, a
// hover card or a link in an agent's answer — and the panel's way out to the request's own page.

const PULL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)(?:[/?#].*)?$/;
const MERGE = /^https?:\/\/([^/\s]+)\/(.+?)(?:\/-)?\/merge_requests\/([1-9][0-9]*)(?:[/?#].*)?$/;

// prFromURL is the pull request an address names, null for any other
export function prFromURL(url: string): { repo: string; number: number } | null {
  const m = PULL.exec(url.trim());
  if (!m || [m[1], m[2]].some((s) => s === "." || s === "..")) return null;
  return { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) };
}

// mergeFromURL is the GitLab merge request an address names, null for any other; it mirrors prstatus.MergeParts
export function mergeFromURL(url: string): { host: string; project: string; number: number } | null {
  const m = MERGE.exec(url.trim());
  if (!m) return null;
  const project = m[2]!;
  if (project.split("/").some((s) => s === "" || s === "." || s === "..")) return null;
  return { host: m[1]!, project, number: Number(m[3]) };
}

// opensPanel says whether a link opens the panel rather than the browser
export const opensPanel = (url: string): boolean => prFromURL(url) !== null || mergeFromURL(url) !== null;

// isMergeURL says whether a link is a GitLab merge request (the Go mergeURL): gitlab.com's or a company's own,
// subgroups too, with or without the "/-/" before merge_requests
export const isMergeURL = (url: string): boolean => mergeFromURL(url) !== null;

// filesURL is the request's Files page on its site: GitHub's /files, GitLab's /diffs
export const filesURL = (url: string) => {
  const base = url.replace(/\/+$/, "");
  return mergeFromURL(url) ? `${base}/diffs` : `${base}/files`;
};
