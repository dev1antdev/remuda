import { describe, expect, it, vi } from "vitest";
import type { IBufferCell, IBufferLine, ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { oscLinkHandler, oscTarget, provideLinks } from "./links";

vi.mock("@/lib/host", () => ({ openUrl: vi.fn() }));
import { openUrl } from "@/lib/host";

// WIDE are the characters the fake screen draws two cells wide, as xterm's Unicode table does
const WIDE = new Set(["日", "本", "🚀"]);

// cellsOf lays a text out in cells the way xterm's buffer does: a wide character, then a spacer cell of width 0
function cellsOf(text: string): { chars: string; width: number }[] {
  const cells: { chars: string; width: number }[] = [];
  for (const ch of text) {
    const width = WIDE.has(ch) ? 2 : 1;
    cells.push({ chars: ch, width });
    if (width === 2) cells.push({ chars: "", width: 0 });
  }
  return cells;
}

// lineOf is one buffer row; isWrapped says this row continues the one above it, as xterm marks a soft wrap
function lineOf(cells: { chars: string; width: number }[], isWrapped = false): IBufferLine {
  const cell = (x: number): IBufferCell | undefined => (cells[x] ? ({ getChars: () => cells[x]!.chars, getWidth: () => cells[x]!.width } as IBufferCell) : undefined);
  return {
    length: cells.length,
    isWrapped,
    getCell: cell,
    // xterm's own: each cell's characters, a spacer skipped, trailing blanks dropped on request
    translateToString: (trimRight?: boolean) => {
      const text = cells
        .filter((c) => c.width > 0)
        .map((c) => c.chars || " ")
        .join("");
      return trimRight ? text.trimEnd() : text;
    },
  } as IBufferLine;
}

const row = (text: string, isWrapped = false) => lineOf(cellsOf(text), isWrapped);

// linksOn is what the provider hands xterm for row y of a screen, as [start x, start y, end x, end y, text] (1-based
// cells, inclusive ends)
function linksOn(rows: IBufferLine[], y: number, agent = true): [number, number, number, number, string][] {
  let provider: ILinkProvider | null = null;
  const term = {
    buffer: { active: { viewportY: 0, getLine: (i: number) => rows[i] } },
    registerLinkProvider: (p: ILinkProvider) => {
      provider = p;
      return { dispose: () => {} };
    },
  } as unknown as Terminal;
  provideLinks(term, () => ({ agent, onOpenFile: () => {} }), { linkUsed: false, dragged: false }, () => null);
  let found: ILink[] = [];
  (provider as ILinkProvider | null)!.provideLinks(y, (links) => (found = links ?? []));
  return found.map((link) => [link.range.start.x, link.range.start.y, link.range.end.x, link.range.end.y, link.text]);
}

describe("provideLinks", () => {
  it("places a link on its cells as they are on a plain row", () => {
    expect(linksOn([row("see https://x.io/a")], 1)).toEqual([[5, 1, 18, 1, "https://x.io/a"]]);
  });

  it("counts a wide character before a link as the two cells it fills", () => {
    // 日 and 本 take cells 1–4, the space 5, the URL starts on cell 6
    expect(linksOn([row("日本 https://x.io/a")], 1)).toEqual([[6, 1, 19, 1, "https://x.io/a"]]);
  });

  it("counts a character of two UTF-16 units that fills one cell as one cell", () => {
    expect(linksOn([row("𝑥 https://x.io")], 1)).toEqual([[3, 1, 14, 1, "https://x.io"]]);
  });

  it("ends a link on the last cell of a wide character inside it", () => {
    // "see " cells 1–4, "docs/" 5–9, 日 10–11, 本 12–13, ".md" 14–16
    expect(linksOn([row("see docs/日本.md")], 1)).toEqual([[5, 1, 16, 1, "docs/日本.md"]]);
  });

  it("keeps an emoji, two units on two cells, where it was", () => {
    expect(linksOn([row("🚀 web/src/a.ts")], 1)).toEqual([[4, 1, 15, 1, "web/src/a.ts"]]);
  });

  it("joins a link the terminal soft-wrapped onto the next row, asked from either row", () => {
    const rows = [row("see https://x.io/ab"), row("c", true)];
    expect(linksOn(rows, 1)).toEqual([[5, 1, 1, 2, "https://x.io/abc"]]);
    expect(linksOn(rows, 2)).toEqual([[5, 1, 1, 2, "https://x.io/abc"]]);
  });

  it("does not join a row that is not marked wrapped", () => {
    const rows = [row("see https://x.io/ab"), row("c")];
    expect(linksOn(rows, 1)).toEqual([[5, 1, 19, 1, "https://x.io/ab"]]);
    expect(linksOn(rows, 2)).toEqual([]);
  });

  it("drops the empty cell a wide character leaves at the wrap, so the link stays whole", () => {
    const cells = [...cellsOf("see https://x.io/ab"), { chars: "", width: 1 }];
    const rows = [lineOf(cells), row("c", true)];
    expect(linksOn(rows, 1)).toEqual([[5, 1, 1, 2, "https://x.io/abc"]]);
  });

  it("opens what is under the pointer now, when an app grew a wrapped link after it was hovered", () => {
    vi.mocked(openUrl).mockClear();
    const rows: IBufferLine[] = [row("see https://x.io/ab"), row("", true)];
    let provider: ILinkProvider | null = null;
    const term = {
      buffer: { active: { viewportY: 0, getLine: (i: number) => rows[i] } },
      registerLinkProvider: (p: ILinkProvider) => {
        provider = p;
        return { dispose: () => {} };
      },
    } as unknown as Terminal;
    provideLinks(term, () => ({ agent: true, onOpenFile: () => {} }), { linkUsed: false, dragged: false }, () => ({ col: 5, row: 1 }));
    let hovered: ILink[] = [];
    (provider as ILinkProvider | null)!.provideLinks(1, (links) => (hovered = links ?? []));
    expect(hovered[0]!.text).toBe("https://x.io/ab");
    rows[1] = row("c", true); // the rest of the URL arrives on the continuation row
    hovered[0]!.activate({ metaKey: false, ctrlKey: false } as MouseEvent, hovered[0]!.text);
    expect(openUrl).toHaveBeenCalledWith("https://x.io/abc");
  });

  it("opens nothing when the text under the pointer is no longer a link", () => {
    vi.mocked(openUrl).mockClear();
    const rows: IBufferLine[] = [row("see https://x.io/a")];
    let provider: ILinkProvider | null = null;
    const term = {
      buffer: { active: { viewportY: 0, getLine: (i: number) => rows[i] } },
      registerLinkProvider: (p: ILinkProvider) => {
        provider = p;
        return { dispose: () => {} };
      },
    } as unknown as Terminal;
    provideLinks(term, () => ({ agent: true, onOpenFile: () => {} }), { linkUsed: false, dragged: false }, () => ({ col: 5, row: 1 }));
    let hovered: ILink[] = [];
    (provider as ILinkProvider | null)!.provideLinks(1, (links) => (hovered = links ?? []));
    hovered[0]!.activate({ metaKey: false, ctrlKey: false } as MouseEvent, hovered[0]!.text);
    expect(openUrl).toHaveBeenCalledTimes(1);
    rows[0] = row("nothing here now");
    hovered[0]!.activate({ metaKey: false, ctrlKey: false } as MouseEvent, hovered[0]!.text);
    expect(openUrl).toHaveBeenCalledTimes(1);
  });

  it("reads the clicked row of the buffer, not the screen, when the viewport is scrolled", () => {
    vi.mocked(openUrl).mockClear();
    // buffer rows 1-3; the viewport starts at row 3, so the screen's first row is the third
    const rows: IBufferLine[] = [row("see https://old.io/a"), row("plain"), row("see https://x.io/a")];
    let provider: ILinkProvider | null = null;
    const term = {
      buffer: { active: { viewportY: 2, getLine: (i: number) => rows[i] } },
      registerLinkProvider: (p: ILinkProvider) => {
        provider = p;
        return { dispose: () => {} };
      },
    } as unknown as Terminal;
    provideLinks(term, () => ({ agent: true, onOpenFile: () => {} }), { linkUsed: false, dragged: false }, () => ({ col: 5, row: 1 }));
    let hovered: ILink[] = [];
    (provider as ILinkProvider | null)!.provideLinks(3, (links) => (hovered = links ?? []));
    hovered[0]!.activate({ metaKey: false, ctrlKey: false } as MouseEvent, hovered[0]!.text);
    expect(openUrl).toHaveBeenCalledWith("https://x.io/a");
  });
});

describe("oscTarget", () => {
  it("sends http and https to a tab", () => {
    expect(oscTarget("https://x.io/a")).toEqual({ url: "https://x.io/a" });
    expect(oscTarget("http://x.io")).toEqual({ url: "http://x.io" });
  });
  it("sends file to the viewer, decoded, a Windows drive without its leading slash", () => {
    expect(oscTarget("file:///Users/me/a%20b.md")).toEqual({ path: "/Users/me/a b.md" });
    expect(oscTarget("file:///C:/work/x.cs")).toEqual({ path: "C:/work/x.cs" });
  });
  it("knows nowhere for another scheme, or a URI that is not one", () => {
    expect(oscTarget("javascript:alert(1)")).toBeNull();
    expect(oscTarget("ssh://host/x")).toBeNull();
    expect(oscTarget("not a uri")).toBeNull();
  });
});

// handler is an OSC 8 handler over a pane of the given kind, with the flags a press leaves
function handler(agent: boolean, flags = { linkUsed: false, dragged: false }) {
  const opened: { path: string; line?: number }[] = [];
  const h = oscLinkHandler(() => ({ agent, onOpenFile: (t) => opened.push(t) }), flags);
  return { uri: (uri: string, e?: Partial<MouseEvent>) => h.activate({ metaKey: false, ctrlKey: false, ...e } as MouseEvent, uri, undefined as never), flags, opened };
}

describe("oscLinkHandler", () => {
  it("opens an http link on a plain click in an agent's pane, and never after a drag", () => {
    vi.mocked(openUrl).mockClear();
    const pane = handler(true);
    pane.uri("https://x.io/a");
    expect(openUrl).toHaveBeenCalledWith("https://x.io/a");
    expect(pane.flags.linkUsed).toBe(true);
    const dragged = handler(true, { linkUsed: false, dragged: true });
    dragged.uri("https://x.io/a");
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(dragged.flags.linkUsed).toBe(false);
  });

  it("wants Cmd/Ctrl in a shell's pane, where a plain click is the app's", () => {
    vi.mocked(openUrl).mockClear();
    const shell = handler(false);
    shell.uri("https://x.io/a");
    expect(openUrl).not.toHaveBeenCalled();
    shell.uri("https://x.io/a", { metaKey: true });
    expect(openUrl).toHaveBeenCalledWith("https://x.io/a");
  });

  it("opens a file link in the viewer in an agent's pane only", () => {
    const agent = handler(true);
    agent.uri("file:///tmp/a.md");
    expect(agent.opened).toEqual([{ path: "/tmp/a.md" }]);
    const shell = handler(false);
    shell.uri("file:///tmp/a.md");
    expect(shell.opened).toEqual([]);
  });

  it("leaves an unknown scheme to the app", () => {
    const pane = handler(true);
    pane.uri("javascript:alert(1)");
    expect(pane.opened).toEqual([]);
    expect(pane.flags.linkUsed).toBe(false);
  });
});
