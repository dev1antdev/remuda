// The lens's own rows of the View menu, gathered once for the tab strip's View menu and the compact header's tools
// menu: the chat's rows, and the terminal's rows followed by the timelapse of an agent's pane.
import { useChatViewItems } from "@/features/chat/ChatTools";
import { useTerminalViewItems } from "@/features/terminal/TerminalLens";
import { timelapseRows } from "@/features/terminal/timelapse/row";
import type { MenuItem } from "@/ui";
import { folderOf, type Located } from "./current";
import { app } from "./store";
import { basename } from "@/lib/text";

export function useLensMenuItems(current: Located | null): { chat: MenuItem[]; terminal: MenuItem[] } {
  const viewer = app.use((s) => s.viewer);
  const chatSession = app.use((s) => s.chatSession);
  const place = viewer
    ? { machineId: viewer.machine, paneId: "", session: viewer.session, dir: viewer.dir, agent: viewer.subagent ? "" : "claude", workspace: basename(viewer.dir), machine: "" }
    : current
      ? { machineId: current.machine.id, paneId: current.pane.id, session: chatSession, dir: folderOf(current), agent: current.pane.agent, workspace: current.session.name, machine: current.machine.label, model: current.pane.usage?.name }
      : { machineId: "", paneId: "", session: null, dir: "", agent: "", workspace: "", machine: "" };
  const chat = useChatViewItems(place);
  const terminal = [...useTerminalViewItems(current?.pane ?? ({ cols: 0, rows: 0 } as Located["pane"])), ...timelapseRows(place)];
  return { chat, terminal };
}
