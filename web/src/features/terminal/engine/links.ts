// File paths and URLs on the screen become links: a click opens the file where it lives, at the :line if
// given, or the URL in a new tab. File links only in an agent's pane; in a shell's pane only a Cmd/Ctrl-click opens
// a URL. A row the terminal soft-wrapped is read with its continuation rows, so a link broken at the wrap is one
// link; a link an app draws itself (OSC 8) is opened by remuda's handler, without xterm's confirm prompt.

import type { IBufferLine, IBufferRange, IDisposable, ILink, ILinkHandler, Terminal } from "@xterm/xterm";
import type { OpenFile } from "@/features/files/target";
import { openUrl } from "@/lib/host";
import { findPaths, findUrls } from "@/lib/paths";
import type { Cell } from "./mouse";
import type { Flags } from "./pointer";

// MAX_LINK_ROWS is how many rows one wrapped line may join: a screen's worth is past any real wrap, and a bound keeps
// a provider call linear in the terminal's width.
const MAX_LINK_ROWS = 64;

// RowCells is a row's text as the matchers read it, with the cell and screen row each UTF-16 unit of it sits on, and
// that cell's width
type RowCells = { text: string; cell: number[]; width: number[]; row: number[] };

// Found is a link the screen holds: a URL, or a path in an agent's pane, on the cells its range names
type Found = { range: IBufferRange; text: string } & ({ url: string } | { path: string; line?: number });

// groupOf is the wrapped group of rows holding row y: the rows above it that it continues, and the rows below that
// continue it, at most MAX_LINK_ROWS in all. A row isWrapped when it continues the row above it.
function groupOf(term: Terminal, y: number): { top: number; bottom: number } {
  const buf = term.buffer.active;
  let top = y;
  while (top > 1 && y - top < MAX_LINK_ROWS - 1 && buf.getLine(top - 1)?.isWrapped) top--;
  let bottom = y;
  while (bottom - top < MAX_LINK_ROWS - 1 && buf.getLine(bottom)?.isWrapped) bottom++;
  return { top, bottom };
}

// readRow reads one row cell by cell as xterm's translateToString does — a wide character's spacer skipped, an empty
// cell a space — so a match's offsets in the text become cells. A row followed by its continuation drops the empty
// cells at its end: they are where a wide character did not fit, not text.
function readRow(line: IBufferLine, row: number, continuation: boolean): RowCells {
  let end = line.length;
  if (continuation) {
    while (end > 0) {
      const at = line.getCell(end - 1);
      if (!at || at.getChars() !== "" || at.getWidth() !== 1) break;
      end--;
    }
  }
  const out: RowCells = { text: "", cell: [], width: [], row: [] };
  for (let x = 0; x < end; x++) {
    const at = line.getCell(x);
    const width = at?.getWidth() ?? 1;
    if (width === 0) continue;
    const chars = at?.getChars() || " ";
    for (let unit = 0; unit < chars.length; unit++) {
      out.cell.push(x);
      out.width.push(width);
      out.row.push(row);
    }
    out.text += chars;
  }
  return out;
}

// readGroup is the wrapped group around row y as one text, its cells and rows joined
function readGroup(term: Terminal, y: number): RowCells {
  const buf = term.buffer.active;
  const { top, bottom } = groupOf(term, y);
  const joined: RowCells = { text: "", cell: [], width: [], row: [] };
  for (let row = top; row <= bottom; row++) {
    const line = buf.getLine(row - 1);
    if (!line) break;
    const part = readRow(line, row, row < bottom);
    joined.text += part.text;
    for (const v of part.cell) joined.cell.push(v);
    for (const v of part.width) joined.width.push(v);
    for (const v of part.row) joined.row.push(v);
  }
  return joined;
}

// cellRange is a match's place on the screen: 1-based cells, the end the last cell of its last character, and either
// end on its own row of the wrapped group
function cellRange(row: RowCells, start: number, end: number): IBufferRange {
  return { start: { x: row.cell[start]! + 1, y: row.row[start]! }, end: { x: row.cell[end - 1]! + row.width[end - 1]!, y: row.row[end - 1]! } };
}

// holds says a cell is inside a range
function holds(range: IBufferRange, cell: Cell): boolean {
  const afterStart = cell.row > range.start.y || (cell.row === range.start.y && cell.col >= range.start.x);
  const beforeEnd = cell.row < range.end.y || (cell.row === range.end.y && cell.col <= range.end.x);
  return afterStart && beforeEnd;
}

// foundOn is every link the screen holds on row y: URLs anywhere, paths in an agent's pane, a match that crosses the
// row from a row above or below included.
function foundOn(term: Terminal, y: number, agent: boolean): Found[] {
  const rows = readGroup(term, y);
  const touches = (start: number, end: number) => rows.row[start]! <= y && rows.row[end - 1]! >= y;
  const found: Found[] = [];
  for (const m of findUrls(rows.text)) {
    if (touches(m.start, m.end)) found.push({ range: cellRange(rows, m.start, m.end), text: m.text, url: m.url });
  }
  if (agent) {
    for (const m of findPaths(rows.text)) {
      if (touches(m.start, m.end)) found.push({ range: cellRange(rows, m.start, m.end), text: m.text, path: m.path, line: m.line });
    }
  }
  return found;
}

// oscTarget is where an OSC 8 link goes: http(s) to a tab, file to remuda's viewer, anything else nowhere. A Windows
// drive path arrives as /C:/… and loses that slash.
export function oscTarget(uri: string): { url: string } | { path: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") return { url: uri };
  if (parsed.protocol !== "file:") return null;
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  path = path.replace(/^\/(?=[A-Za-z]:[\\/])/, "");
  return path ? { path } : null;
}

// oscLinkHandler opens the links an app draws itself (OSC 8) with remuda's own rules and no confirm prompt. A gesture
// that dragged never opens one; a scheme remuda does not open is left to the app.
export function oscLinkHandler(props: () => { agent: boolean; onOpenFile: OpenFile }, flags: Flags): ILinkHandler {
  return {
    allowNonHttpProtocols: true,
    activate(e: MouseEvent, uri: string) {
      if (flags.dragged) return;
      const target = oscTarget(uri);
      if (!target) return;
      if ("url" in target) {
        if (!props().agent && !e.metaKey && !e.ctrlKey) return;
        flags.linkUsed = true;
        openUrl(target.url);
        return;
      }
      if (!props().agent) return;
      flags.linkUsed = true;
      props().onOpenFile({ path: target.path });
    },
  };
}

// provideLinks offers the links found on a row. An activation reads the screen again at the cell under the pointer:
// an app still printing can grow a wrapped link after it was hovered, and the click opens what is there now — or
// nothing, when the text under the pointer is no longer a link.
export function provideLinks(term: Terminal, props: () => { agent: boolean; onOpenFile: OpenFile }, flags: Flags, cellAt: (p: { clientX: number; clientY: number }) => Cell | null): IDisposable {
  const open = (found: Found) => {
    flags.linkUsed = true;
    if ("url" in found) openUrl(found.url);
    else props().onOpenFile({ path: found.path, line: found.line });
  };
  return term.registerLinkProvider({
    provideLinks(y, callback) {
      const decorations = { pointerCursor: true, underline: true };
      const links: ILink[] = foundOn(term, y, props().agent).map((found) => ({
        range: found.range,
        text: found.text,
        decorations,
        activate: (e: MouseEvent) => {
          if (flags.dragged) return;
          const cell = cellAt(e);
          if (!cell) return;
          // the pointer's cell is the screen's; the links live in the buffer's rows
          const row = cell.row + term.buffer.active.viewportY;
          const fresh = foundOn(term, row, props().agent).find((f) => holds(f.range, { col: cell.col, row }));
          if (!fresh) return;
          if ("url" in fresh && !props().agent && !e.metaKey && !e.ctrlKey) return;
          open(fresh);
        },
      }));
      callback(links.length ? links : undefined);
    },
  });
}
