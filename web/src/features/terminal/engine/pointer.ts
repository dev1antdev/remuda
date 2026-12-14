// The pointer on the grid: the wheel and a finger become the app's scroll reports, a press and release
// within 4px its click (after xterm's own mouseup, so a click that opened a link is not also the app's),
// and a drag is the app's own selection when it tracks the mouse with motion (1002/1003, SGR) — Shift+drag
// selects in remuda there — else remuda's own selection.

import type { Terminal } from "@xterm/xterm";
import { cellSize } from "./geometry";
import type { Modes } from "./modes";
import { modifierBits, type Cell, type Point, type Reporter } from "./mouse";
import type { Selection } from "./selection";

export type Flags = { linkUsed: boolean; dragged: boolean }; // a link took this click; the gesture was a drag or held Shift

export type GridBox = { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; keep: boolean };

// CLICK_SLOP is how far a pointer may travel between press and release and still be a click.
export const CLICK_SLOP = 4;

// gridScrolls says whether a gesture in that direction moves the grid itself: one wider than the screen scrolls sideways,
// a keep-mode one taller than the screen scrolls up and down; otherwise the gesture is the app's
export function gridScrolls(sideways: boolean, box: GridBox): boolean {
  return sideways ? box.scrollWidth > box.clientWidth : box.keep && box.scrollHeight > box.clientHeight;
}

export type Pan = "x" | "y" | "app";

// panOf is what a finger's first move decides for the whole gesture: the grid pans across or down, or the app scrolls
export function panOf(dx: number, dy: number, box: GridBox): Pan {
  const sideways = Math.abs(dx) > Math.abs(dy);
  if (!gridScrolls(sideways, box)) return "app";
  return sideways ? "x" : "y";
}

// DragStep is what a pointer move during an app's drag sends: the press once, then a motion for a new cell.
export type DragStep = { press: boolean; motion: Cell | null };

// dragStep decides one move of a drag: nothing until the pointer leaves the 4 px of a click, then the press report
// once, and a motion report for a cell other than the last one reported.
export function dragStep(press: Point, pressCell: Cell, moved: boolean, last: Cell, at: Point, cell: Cell): DragStep {
  if (!moved) {
    if (Math.hypot(at.clientX - press.clientX, at.clientY - press.clientY) <= CLICK_SLOP) return { press: false, motion: null };
    return { press: true, motion: cell.col === pressCell.col && cell.row === pressCell.row ? null : cell };
  }
  return { press: false, motion: cell.col === last.col && cell.row === last.row ? null : cell };
}

export type Clipboard = { prepare: () => void; authorize: () => void; cancel: () => void };

// Gesture is a left-button drag the app owns: where it pressed, what it has reported so far.
type Gesture = { press: Point; pressCell: Cell; mods: number; moved: boolean; last: Cell };

export function installPointer(
  term: Terminal,
  mount: HTMLElement,
  { modes, reporter, selection, layer, flags, readOnly, clipboard }: { modes: Modes; reporter: Reporter; selection: Selection; layer: HTMLElement; flags: Flags; readOnly: boolean; clipboard: Clipboard },
): () => void {
  let pressed: { x: number; y: number; button: number; shift: boolean } | null = null;
  let gesture: Gesture | null = null;
  let touchedAt = 0; // when a finger last started on the mount: its mousedown is the browser's synthesis, not a gesture
  const box = (): GridBox => ({ scrollWidth: mount.scrollWidth, clientWidth: mount.clientWidth, scrollHeight: mount.scrollHeight, clientHeight: mount.clientHeight, keep: mount.classList.contains("keep") });
  // appDrags says the app wants the mouse's movement, so a drag is its selection: without SGR a report would be a
  // string of wide coordinates that reach the pane as two bytes each (mouse.ts, report)
  const appDrags = () => !readOnly && (modes.appMouse() === 1002 || modes.appMouse() === 1003) && modes.sgrMouse();
  const synthesized = () => Date.now() - touchedAt < 1000;

  const onWheel = (e: WheelEvent) => {
    const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    // a grid larger than the screen scrolls here in that direction; otherwise the gesture is the app's (wheel left/right = buttons 6/7)
    if (gridScrolls(sideways, box())) {
      e.stopPropagation();
      return;
    }
    if (!modes.appMouse()) return;
    const cell = reporter.cellAt(e);
    if (!cell) return;
    e.preventDefault();
    e.stopPropagation();
    if (pressed) selection.pointerAt(e); // a wheel under a held button
    reporter.scroll(reporter.wheel(e, sideways), sideways, cell, modifierBits(e));
  };

  // A finger drag is the app's scroll too, one tick per row moved: otherwise xterm would scroll its
  // own (empty) buffer and the app would never know. A grid larger than the screen in the drag's direction pans
  // instead, by hand, as the wheel's does: the grid's touch-action is none while the app tracks the mouse, so the
  // browser pans nothing itself. A tap stays a tap, reported as a click below.
  let touch: { y: number; x: number; acc: number; pan: Pan | null } | null = null;
  const onTouchStart = (e: TouchEvent) => {
    touch = null;
    touchedAt = Date.now();
    if (!modes.appMouse() || !layer.hidden || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    touch = { x: t.clientX, y: t.clientY, acc: 0, pan: null };
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!touch || e.touches.length !== 1) return;
    const t = e.touches[0]!;
    const dx = touch.x - t.clientX;
    const dy = touch.y - t.clientY; // the finger goes up: the text follows it, the view scrolls down
    touch.x = t.clientX;
    touch.y = t.clientY;
    e.preventDefault();
    e.stopPropagation();
    touch.pan ??= panOf(dx, dy, box());
    if (touch.pan === "x") {
      mount.scrollLeft += dx;
      return;
    }
    if (touch.pan === "y") {
      mount.scrollTop += dy;
      return;
    }
    touch.acc += dy;
    const h = cellSize(term).h;
    const ticks = Math.trunc(touch.acc / h);
    touch.acc -= ticks * h;
    const cell = reporter.cellAt(t);
    if (cell) reporter.scroll(ticks, false, cell);
  };
  const onTouchEnd = () => {
    touch = null;
  };

  // endGesture ends a drag the app owns: a cancelled one (the button let go where the page did not hear it, the
  // window lost focus, the engine goes) still gets its release at the last cell reported, so the app is not left
  // with a held button, and its clipboard preparation is dropped. xterm's own drag from that press is ended too:
  // its document listener would run first on the next drag and swallow it.
  const endGesture = () => {
    const g = gesture;
    if (!g) return;
    gesture = null;
    pressed = null;
    document.removeEventListener("mousemove", onDragMove);
    window.removeEventListener("blur", onCancel);
    flags.dragged = true;
    if (g.moved) reporter.button(g.mods, g.last, true);
    clipboard.cancel();
    term.clearSelection();
    selection.forget();
  };
  const onCancel = () => endGesture();

  const onDragMove = (e: MouseEvent) => {
    if (!gesture) return;
    if ((e.buttons & 1) === 0) {
      endGesture();
      return;
    }
    const cell = reporter.cellAt(e) ?? gesture.last;
    const step = dragStep(gesture.press, gesture.pressCell, gesture.moved, gesture.last, { clientX: e.clientX, clientY: e.clientY }, cell);
    if (step.press) {
      term.clearSelection(); // xterm's own drag started at this press; ours ends it
      selection.forget();
      reporter.button(gesture.mods, gesture.pressCell, false);
      gesture.moved = true;
      gesture.last = gesture.pressCell;
    }
    if (step.motion) {
      reporter.button(32 + modifierBits(e), step.motion, false);
      gesture.last = step.motion;
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    pressed = { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey };
    flags.linkUsed = false;
    flags.dragged = false;
    if (e.button !== 0 || layer.contains(e.target as Node)) return;
    if (appDrags()) {
      // the app owns a plain drag; Shift is the override that selects in remuda, as xterm's own drag would
      if (e.shiftKey) {
        selection.dragStart(e);
        return;
      }
      const pressCell = reporter.cellAt(e);
      if (!pressCell) return;
      gesture = { press: { clientX: e.clientX, clientY: e.clientY }, pressCell, mods: modifierBits(e), moved: false, last: pressCell };
      selection.forget();
      document.addEventListener("mousemove", onDragMove);
      window.addEventListener("blur", onCancel);
      if (!synthesized()) clipboard.prepare(); // the press is where the browser grants the clipboard
      if (e.detail >= 2) setTimeout(() => (term.clearSelection(), selection.forget()), 0); // xterm's word/line, made after us
      return;
    }
    if (!e.shiftKey) selection.dragStart(e);
  };
  const onMouseUp = (e: MouseEvent) => {
    const p = pressed;
    pressed = null;
    // only the left button's release ends an app drag; another button's is a click of its own, the drag still held
    const g = e.button === 0 ? gesture : null;
    if (e.button === 0) gesture = null;
    if (p) flags.dragged = p.shift || !!g?.moved || Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_SLOP;
    if (g) {
      document.removeEventListener("mousemove", onDragMove);
      window.removeEventListener("blur", onCancel);
      if (g.moved) {
        flags.dragged = true;
        reporter.button(g.mods, reporter.cellAt(e) ?? g.last, true);
        clipboard.authorize();
      } else {
        clipboard.cancel();
      }
    }
    selection.dragEnd();
    if (g?.moved) return; // the drag was the app's: no click
    if (!p || !modes.appMouse() || layer.contains(e.target as Node)) return;
    if (p.button !== e.button || Math.hypot(e.clientX - p.x, e.clientY - p.y) > CLICK_SLOP) return;
    const cell = reporter.cellAt(e);
    if (!cell) return;
    const code = e.button + modifierBits(e);
    setTimeout(() => {
      if (!flags.linkUsed) reporter.click(code, cell);
    }, 0);
  };

  mount.addEventListener("wheel", onWheel, { capture: true, passive: false });
  mount.addEventListener("touchstart", onTouchStart, { capture: true, passive: true });
  mount.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
  mount.addEventListener("touchend", onTouchEnd, { capture: true, passive: true });
  mount.addEventListener("touchcancel", onTouchEnd, { capture: true, passive: true });
  mount.addEventListener("mousedown", onMouseDown, true);
  mount.addEventListener("mouseup", onMouseUp, true);
  // a button let go outside the terminal is still let go: the drag ends, and the press is not held for the next move
  const onWindowUp = (e: MouseEvent) => onMouseUp(e);
  window.addEventListener("mouseup", onWindowUp, true);
  return () => {
    endGesture();
    mount.removeEventListener("wheel", onWheel, { capture: true });
    mount.removeEventListener("touchstart", onTouchStart, { capture: true });
    mount.removeEventListener("touchmove", onTouchMove, { capture: true });
    mount.removeEventListener("touchend", onTouchEnd, { capture: true });
    mount.removeEventListener("touchcancel", onTouchEnd, { capture: true });
    mount.removeEventListener("mousedown", onMouseDown, true);
    mount.removeEventListener("mouseup", onMouseUp, true);
    window.removeEventListener("mouseup", onWindowUp, true);
  };
}
