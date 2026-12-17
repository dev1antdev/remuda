// The New worktree dialog's and the remove dialog's calls.

import { getJSON, sendJSON, withMachine } from "@/lib/http";
import type { Settings } from "../project/project";
import type { Outcome } from "../tidy";
import type { StartExtras } from "../api";
import type { Pick } from "./plan";
import type { Lists, Source } from "./sources";

const q = encodeURIComponent;

// SourceAnswer is a repository as the dialog reads it: the source, its project settings, the machine's home and herdr's root
export type SourceAnswer = { source: Source; settings: Settings; home: string; root: string; setup: boolean };

export const fetchSource = (machine: string, dir: string): Promise<SourceAnswer> => getJSON(`/api/worktrees/source?machine=${q(machine)}&dir=${q(dir)}`);

export const fetchLists = (machine: string, repo: string): Promise<Lists> => getJSON(`/api/worktrees/github?machine=${q(machine)}&repo=${q(repo)}`);

export type Found = { kind: "issue" | "pr"; number: number; title: string; state: string; head?: string; cross_repo?: boolean };

export const lookUp = (machine: string, repo: string, number: number): Promise<Found> => getJSON(`/api/worktrees/lookup?machine=${q(machine)}&repo=${q(repo)}&number=${number}`);

export const fetchOrigin = (machine: string, root: string): Promise<void> => sendJSON("POST", "/api/worktrees/fetch", { machine, root });

export type NewWorktree = { machine: string; workspace: string; root: string; branch: string; base: string; name: string; agent: string; pick: Pick; setup: "" | "run" | "skip" } & StartExtras;

// Made is what a create answers: a workspace standing open already (its pane to show), or a background creation the
// sidebar shows the progress of, named by its id
export type Made = { opened: true; pane: string } | { opened: false; creation: string };

export async function createFrom(req: NewWorktree): Promise<Made> {
  const body = await sendJSON<{ pane?: string; opened?: boolean; creation?: string }>("POST", "/api/worktrees", req);
  if (body.creation) return { opened: false, creation: body.creation };
  return { opened: true, pane: body.pane ?? "" };
}

// Retry repeats a failed background create as Create would be made again; Dismiss forgets it, touching nothing else
export const retryCreation = (machine: string, id: string): Promise<unknown> => sendJSON("POST", `/api/worktrees/creations/${q(id)}/retry`, { machine });

export const dismissCreation = (machine: string, id: string): Promise<unknown> => sendJSON("DELETE", withMachine(`/api/worktrees/creations/${q(id)}`, machine));

// Removal is the remove dialog's table, read on the worktree's machine
export type Removal = {
  workspace: string;
  name: string;
  repo_name: string;
  path: string;
  branch?: string;
  repo: string;
  dirty: number;
  first?: string;
  unpushed: number;
  unmerged: number;
  merged: boolean;
  has_submodules?: boolean;
  submodules?: string[];
  ignored?: string[]; // ignored files and folders that go with it, build and dependency folders left out
  ignored_more?: number; // further ignored entries beyond the ones named
  made: boolean;
  shared?: string[];
  working?: string;
  merged_pr?: boolean;
  stamp: string;
  home?: string; // the machine's, for the paths said with ~
};

export const fetchRemoval = (machine: string, workspace: string): Promise<Removal> => getJSON(withMachine(`/api/worktrees/${q(workspace)}/removal`, machine));

export const removeAsShown = (machine: string, workspace: string, body: { delete_branch: boolean; stamp: string; keep_folder: boolean }): Promise<{ closed: boolean; kept?: boolean; worktree?: Outcome }> =>
  sendJSON("POST", `/api/worktrees/${q(workspace)}/remove`, { machine, ...body });
