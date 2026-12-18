// What the compact header's tools menu offers, by what is on screen: the whole list is one table, so a viewer's
// restrictions and a shell's empty pane are decided in one place.
import type { Lens } from "./store";

export type ToolKey = "search" | "find" | "run" | "lens" | "page" | "sharing";

export function toolKeys(shown: { pane: boolean; viewOnly: boolean; lens: Lens; run: boolean }): ToolKey[] {
  const keys: ToolKey[] = [];
  if (!shown.pane) {
    if (!shown.viewOnly) keys.push("search");
    keys.push("sharing");
    return keys;
  }
  if (!shown.viewOnly) keys.push("search");
  if (shown.lens === "chat" || (shown.lens === "terminal" && !shown.viewOnly)) keys.push("find");
  if (!shown.viewOnly && shown.run) keys.push("run");
  if (shown.lens === "chat" || (shown.lens === "terminal" && !shown.viewOnly)) keys.push("lens");
  keys.push("page");
  return keys;
}
