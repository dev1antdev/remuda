// What the lens has selected and what the detail beside the list shows for that key: a row of an uncommitted group, a
// file of the base scope, or a file of a commit not pushed yet — the first file stands when none is chosen or the
// chosen one is gone.

import type { BaseView, DiffFrom, Outgoing, ReviewFile } from "./api";
import type { ChangeRow, GroupId } from "./groups";
import type { Scope } from "./scope";

// commitKey is the key of a file in an outgoing commit: its sha, then its path
export const commitKey = (sha: string, path: string) => `commit-${sha}:${path}`;

export type Shown =
  | { kind: "work"; key: string; row: ChangeRow }
  | { kind: "base"; key: string; file: ReviewFile; from: DiffFrom }
  | { kind: "commit"; key: string; path: string; sha: string; from: DiffFrom };

// At is what a key is looked up in: the uncommitted groups, the base view and the commits not on the remote
export type At = { groups: Record<GroupId, ChangeRow[]>; base: BaseView | null | undefined; outgoing: Outgoing | undefined };

const BASE = "base:";
const COMMIT = "commit-";

// shownOf is the file a key names, null for one no longer listed (or a commit no longer outgoing)
export function shownOf(key: string | null, at: At): Shown | null {
  if (!key) return null;
  if (key.startsWith(BASE)) {
    const path = key.slice(BASE.length);
    const file = at.base?.files.find((candidate) => candidate.path === path);
    if (!file) return null;
    return { kind: "base", key, file: { ...file, fresh: false }, from: { base: at.base?.merge_base } };
  }
  if (key.startsWith(COMMIT)) {
    const rest = key.slice(COMMIT.length);
    const colon = rest.indexOf(":");
    if (colon < 0) return null;
    const sha = rest.slice(0, colon);
    const path = rest.slice(colon + 1);
    if (!at.outgoing?.commits.some((commit) => commit.sha === sha)) return null;
    return { kind: "commit", key, path, sha, from: { commit: sha } };
  }
  for (const group of Object.keys(at.groups) as GroupId[]) {
    const row = at.groups[group].find((candidate) => candidate.key === key);
    if (row) return { kind: "work", key, row };
  }
  return null;
}

// selectedKey is the key the detail shows: the chosen one when the list still has it in this scope, else the first
// of the scope's rows in order, else none
export function selectedKey(chosen: string | null, scope: Scope, at: At, candidates: readonly string[]): string | null {
  const shown = shownOf(chosen, at);
  if (shown && (scope === "base" ? shown.kind === "base" : shown.kind !== "base")) return chosen;
  return candidates[0] ?? null;
}
