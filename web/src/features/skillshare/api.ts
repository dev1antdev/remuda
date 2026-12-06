// The skillshare section's server calls: how skillshare stands on a machine, its dashboard started at the person's
// press, and the cockpit listener it is opened on.

import { getJSON, sendJSON } from "@/lib/http";

// SkillshareStatus is a machine's skillshare: its version, an old Windows config folder still to move, whether it is set
// up, and whether its dashboard answers.
export type SkillshareStatus = { version?: string; migrate?: boolean; initialized: boolean; running: boolean };

// SkillshareDashboard is where the dashboard is open: url, and the remuda page at the same address, since a browser
// keeps its sign-in per address.
export type SkillshareDashboard = { url: string; cockpit: string };

const path = (machine: string) => `/api/skillshare/${encodeURIComponent(machine)}`;

export const skillshareStatus = (machine: string): Promise<SkillshareStatus> => getJSON(path(machine));

export const startSkillshare = (machine: string): Promise<SkillshareStatus> => sendJSON("POST", `${path(machine)}/start`);

export const openSkillshare = (machine: string): Promise<SkillshareDashboard> => sendJSON("POST", `${path(machine)}/open`);
