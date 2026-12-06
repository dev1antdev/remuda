// The skillshare section's pure parts: which view a machine's answer means, and how its dashboard can be shown from
// the page that asked.

import type { SkillshareStatus } from "./api";

export type View = "loading" | "unreachable" | "absent" | "migrate" | "init" | "stopped" | "running";

// viewOf is the view the section draws: a failed read first, then the status's own state.
export function viewOf(status: SkillshareStatus | undefined, error: string): View {
  if (error) return "unreachable";
  if (!status) return "loading";
  if (status.running) return "running";
  if (status.migrate) return "migrate";
  if (!status.version) return "absent";
  if (!status.initialized) return "init";
  return "stopped";
}

export type Shown = "frame" | "tab" | "elsewhere" | "unsupported";

// showAs is how the dashboard at url can be shown from a page at pageHostname on pageProtocol: framed for the page's own
// host; a tab when the browser cannot frame it (an IPv6 literal); elsewhere when the dashboard answers on another name,
// which keeps its own sign-in; and unsupported behind a tunnel that carries the page but not the cockpit's ports.
export function showAs(url: string, pageHostname: string, pageProtocol: string): Shown {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "tab";
  }
  if (pageProtocol === "https:" && parsed.protocol === "http:") return "unsupported";
  if (parsed.hostname !== pageHostname) return "elsewhere";
  if (parsed.hostname.startsWith("[") || parsed.hostname.includes(":")) return "tab";
  return "frame";
}
