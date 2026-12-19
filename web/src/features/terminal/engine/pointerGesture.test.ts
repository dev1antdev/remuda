import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { installPointer } from "./pointer";
import type { Cell } from "./mouse";
import type { Modes } from "./modes";
import type { Selection } from "./selection";

// listeners is one fake EventTarget: the handlers a piece installs, fired by hand in the order the browser would
function listeners() {
  const handlers = new Map<string, Set<(e: unknown) => void>>();
  return {
    target: {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!handlers.has(type)) handlers.set(type, new Set());
        handlers.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => handlers.get(type)?.delete(fn),
    } as unknown as EventTarget,
    fire: (type: string, e: Record<string, unknown> = {}) => {
      for (const fn of [...(handlers.get(type) ?? [])]) fn({ preventDefault: () => {}, stopPropagation: () => {}, ...e });
    },
  };
}

let doc: ReturnType<typeof listeners>;
let win: ReturnType<typeof listeners>;

// harness wires installPointer to fakes: a terminal with a screen, the document and the window of the test, and
// records what it sends and asks of the selection and the clipboard
function harness({ appMouse = 1002, sgr = true, readOnly = false } = {}) {
  const calls: string[] = [];
  const mount = listeners();
  const mountEl = Object.assign(mount.target as unknown as HTMLElement, {
    classList: { contains: () => false },
    scrollWidth: 0,
    clientWidth: 0,
    scrollHeight: 0,
    clientHeight: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });
  const term = {
    cols: 80,
    rows: 24,
    options: { fontSize: 13 },
    element: { querySelector: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }) },
    clearSelection: () => calls.push("clear"),
  } as unknown as Terminal;
  const modes = { appMouse: () => appMouse, sgrMouse: () => sgr } as unknown as Modes;
  const cellAt = (p: { clientX: number; clientY: number }): Cell | null => ({ col: Math.floor(p.clientX / 10) + 1, row: Math.floor(p.clientY / 10) + 1 });
  const reporter = {
    cellAt,
    wheel: () => 0,
    scroll: () => {},
    click: (code: number) => calls.push(`click ${code}`),
    button: (code: number, cell: Cell, release: boolean) => calls.push(`${release ? "release" : code >= 32 ? "motion" : "press"} ${code} ${cell.col},${cell.row}`),
  };
  const selection = {
    forget: () => calls.push("forget"),
    dragStart: () => calls.push("dragStart"),
    dragEnd: () => calls.push("dragEnd"),
  } as unknown as Selection;
  const clipboard = { prepare: () => calls.push("prepare"), authorize: () => calls.push("authorize"), cancel: () => calls.push("cancel") };
  const flags = { linkUsed: false, dragged: false };
  const uninstall = installPointer(term, mountEl, { modes, reporter, selection, layer: { contains: () => false } as unknown as HTMLElement, flags, readOnly, clipboard });
  return { calls, mount, flags, uninstall, cellAt };
}

const press = (x = 10, y = 10, button = 0) => ({ clientX: x, clientY: y, button, shiftKey: false, metaKey: false, ctrlKey: false, buttons: 1, detail: 1, target: null });
const move = (x: number, y: number, buttons = 1) => ({ clientX: x, clientY: y, buttons, shiftKey: false, metaKey: false, ctrlKey: false, detail: 0, target: null });
const up = (x = 10, y = 10, button = 0) => ({ clientX: x, clientY: y, button, shiftKey: false, metaKey: false, ctrlKey: false, buttons: 0, detail: 1, target: null });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("installPointer", () => {
  beforeEach(() => {
    doc = listeners();
    win = listeners();
    vi.stubGlobal("document", doc.target);
    vi.stubGlobal("window", win.target);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the app a press, one motion per new cell and a release, and authorizes the clipboard once", () => {
    const h = harness();
    h.mount.fire("mousedown", press());
    doc.fire("mousemove", move(10, 10)); // still the click's own pixels
    doc.fire("mousemove", move(12, 11)); // 2 px: still a click
    doc.fire("mousemove", move(25, 10)); // past 4 px: the press, and the new cell
    doc.fire("mousemove", move(26, 10)); // the same cell as the last: nothing
    win.fire("mouseup", up(27, 10));
    expect(h.calls).toEqual(["forget", "prepare", "clear", "forget", "press 0 2,2", "motion 32 3,2", "release 0 3,2", "authorize", "dragEnd"]);
    expect(h.flags.dragged).toBe(true);
  });

  it("leaves the drag running when another button is released, authorizing nothing for it", async () => {
    const h = harness();
    h.mount.fire("mousedown", press());
    doc.fire("mousemove", move(25, 10));
    h.calls.length = 0;
    h.mount.fire("mousedown", press(25, 10, 2));
    win.fire("mouseup", up(25, 10, 2));
    await settled();
    expect(h.calls).toEqual(["dragEnd", "click 2"]); // the right click, and the drag still held
    win.fire("mouseup", up(25, 10, 0));
    expect(h.calls.slice(2)).toEqual(["release 0 3,2", "authorize", "dragEnd"]);
  });

  it("ends xterm's own drag and drops the press when the gesture is cancelled before it moves", () => {
    const h = harness();
    h.mount.fire("mousedown", press());
    doc.fire("mousemove", move(11, 10)); // 1 px: no report yet
    win.fire("blur");
    expect(h.calls).toEqual(["forget", "prepare", "cancel", "clear", "forget"]);
    h.calls.length = 0;
    win.fire("mouseup", up(11, 10)); // the press is gone: no click, no release
    expect(h.calls).toEqual(["dragEnd"]);
  });

  it("cancels when the button is found let go on a move, sending the release it owes", () => {
    const h = harness();
    h.mount.fire("mousedown", press());
    doc.fire("mousemove", move(25, 10));
    h.calls.length = 0;
    doc.fire("mousemove", move(25, 10, 0)); // the button was let go where the page did not hear it
    expect(h.calls).toEqual(["release 0 3,2", "cancel", "clear", "forget"]);
  });

  it("selects in remuda when the app asked for no motion, or no SGR reports", () => {
    for (const options of [{ appMouse: 0 }, { appMouse: 1000 }, { sgr: false }, { readOnly: true }]) {
      const h = harness(options);
      h.mount.fire("mousedown", press());
      doc.fire("mousemove", move(25, 10));
      win.fire("mouseup", up(25, 10));
      expect(h.calls).toEqual(["dragStart", "dragEnd"]);
    }
  });

  it("counts a Shift+drag as a drag that opens no link, and selects in remuda", () => {
    const h = harness();
    h.mount.fire("mousedown", { ...press(), shiftKey: true });
    win.fire("mouseup", up());
    expect(h.calls).toEqual(["dragStart", "dragEnd"]);
    expect(h.flags.dragged).toBe(true);
  });
});
