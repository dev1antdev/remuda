// The places an agent can start on an issue: the repositories the New worktree dialog accepts, on the machines
// connected now, and the one this device last used for the issue's site and project. Pure.

import type { Machine } from "@/features/roster/api";
import { repositoriesOf } from "@/features/roster/worktree/sources";
import { projectOf } from "./prompt";

// Place is one repository an agent may start in: its machine, its main folder, the workspace it branches off, a name
export type Place = { machine: string; root: string; workspace: string; label: string };

// startPlaces is every repository of every connected machine, in the machines' and the repositories' own order; a
// scratch workspace, a workspace without git and a linked worktree are none, as in the worktree dialog
export function startPlaces(machines: Machine[]): Place[] {
  const out: Place[] = [];
  for (const machine of machines) {
    if (machine.state !== "connected") continue;
    for (const repo of repositoriesOf(machine, "")) {
      out.push({ machine: machine.id, root: repo.root, workspace: repo.workspace, label: `${machine.label} · ${repo.repoName}` });
    }
  }
  return out;
}

// placeKey is where a start place is remembered: per Jira site and project, since two sites may name one project
export const placeKey = (site: string, key: string): string => `${site}|${projectOf(key)}`;

// rememberedPlace is the place saved under placeKey, or null when it is no longer one of them: nothing is guessed
export function rememberedPlace(places: Place[], saved?: { machine: string; root: string }): Place | null {
  if (!saved) return null;
  return places.find((place) => place.machine === saved.machine && place.root === saved.root) ?? null;
}

// chosenPlace is where Start agent would go: the person's pick while it is still one of the places; nothing when it
// stopped being one (no fallback to another repository), else the place remembered for the issue's site and project.
export function chosenPlace(places: Place[], picked: Place | null, saved?: { machine: string; root: string }): Place | null {
  if (picked) return places.find((place) => place.machine === picked.machine && place.root === picked.root) ?? null;
  return rememberedPlace(places, saved);
}
