// Which mode the page shows: the Jira mode needs a site, and without one there is nothing to read, so the page shows
// the agents. Pure.

import type { Mode } from "./store";

export const modeShown = (mode: Mode, jiraSite?: string): Mode => (mode === "jira" && !jiraSite ? "herdr" : mode);
