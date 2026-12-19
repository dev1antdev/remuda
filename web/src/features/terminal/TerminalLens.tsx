// The terminal lens: the live terminal with its key bar under it, and the tools that sit in the tab
// strip's right slot — the size mode, the minimum width, the whole-lines fit, the text size, the selection mode, the key bar.

import { useFlavor, useMono } from "@/app/theme";
import { useCallback } from "react";
import { actions } from "@/app/store";
import { monoStack } from "@/lib/look";
import { isTouch, usePref } from "@/lib/prefs";
import type { Pane } from "@/features/roster/api";
import { Icon, type MenuItem, Tip } from "@/ui";
import KeyBar from "./KeyBar";
import TerminalView from "./Terminal";
import { MAX_FONT, MIN_FONT, stepFont } from "./engine/geometry";
import type { SizeMode } from "./engine/types";
import { terminal } from "./state";
import { useTerminalFind } from "./useTerminalFind";
import { t, tn } from "@/lib/i18n";

// minimum terminal widths on offer, in columns (0 = fit the screen)
const MIN_WIDTHS = [0, 120, 160, 200, 240, 320];

// focused: in the split view, whether this side has the find bar; the chat beside it has it otherwise. readOnly: a
// viewer link, which only watches, at the pane's own grid.
export function TerminalLens({ machineId, paneId, cols, rows, agent, active, focused = true, readOnly = false }: { machineId: string; paneId: string; cols: number; rows: number; agent: boolean; active: boolean; focused?: boolean; readOnly?: boolean }) {
  const [keybar] = usePref("keybar", isTouch);
  // a phone keeps the pane's own grid: resizing the shared pane to it would squeeze the desktop's view too
  const [sizeMode] = usePref<SizeMode>("sizeMode", isTouch ? "keep" : "fit");
  const [fontSize] = usePref("termFont", isTouch ? 12 : 13);
  const [minCols] = usePref("minCols", 0);
  const [fitLines] = usePref("fitLines", !isTouch);
  const modifier = terminal.use((s) => s.modifier);
  const selectMode = terminal.use((s) => s.selectMode);
  const api = terminal.use((s) => s.api);
  useTerminalFind(api, active && focused, machineId, paneId);
  const flavor = useFlavor();
  const mono = useMono();
  const onOpenFile = useCallback((target: { path: string; line?: number; prefer?: "file" | "changes" }) => actions.openFile(machineId, paneId, target), [machineId, paneId]);
  const onCopied = useCallback((n: number) => actions.notify(tn(n, "Copied {n} character", "Copied {n} characters"), { brief: true }), []);
  return (
    <>
      <TerminalView
        machineId={machineId}
        paneId={paneId}
        cols={cols}
        rows={rows}
        agent={agent}
        mode={readOnly ? "keep" : sizeMode}
        minCols={minCols}
        fitLines={fitLines}
        readOnly={readOnly}
        flavor={flavor}
        fontFamily={monoStack(mono)}
        fontSize={fontSize}
        modifier={modifier}
        selectMode={selectMode}
        onModifierUsed={() => terminal.set({ modifier: null })}
        onReady={(api) => terminal.set(api ? { api } : { api: null, font: 0 })}
        onOpenFile={onOpenFile}
        onCopied={onCopied}
        onFont={(font) => terminal.set({ font })}
        active={active}
      />
      {keybar && !readOnly && <KeyBar term={api} modifier={modifier} setModifier={(modifier) => terminal.set({ modifier })} />}
    </>
  );
}

export function TerminalTools() {
  const [keybar, setKeybar] = usePref("keybar", isTouch);
  return (
    <Tip text={keybar ? t("Hide the key bar") : t("Key bar: Esc, Tab, Ctrl, the arrows and more, for a screen without them")}>
      <button type="button" className={`icon-btn kb-toggle${keybar ? " on" : ""}`} aria-label={t("Key bar")} aria-pressed={keybar} onClick={() => setKeybar(!keybar)}>
        <Icon name="keyboard" />
      </button>
    </Tip>
  );
}

// useTerminalViewItems is the terminal's part of the View menu: for everyone watching (the size mode, the minimum
// width), then this view only (fit whole lines, text size, selection, the key bar)
export function useTerminalViewItems(pane: Pane): MenuItem[] {
  const [keybar, setKeybar] = usePref("keybar", isTouch);
  const [sizeMode, setSizeMode] = usePref<SizeMode>("sizeMode", isTouch ? "keep" : "fit");
  const [fontSize, setFontSize] = usePref("termFont", isTouch ? 12 : 13);
  const [minCols, setMinCols] = usePref("minCols", 0);
  const [fitLines, setFitLines] = usePref("fitLines", !isTouch);
  const selectMode = terminal.use((s) => s.selectMode);
  const drawn = terminal.use((s) => s.font) || fontSize;
  const keep = sizeMode === "keep";
  const base = keep ? drawn : fontSize;
  const step = (by: 1 | -1) => {
    setFontSize(stepFont(base, by));
    if (keep && fitLines) setFitLines(false);
  };
  const sizeHint = keep ? t("{n} px", { n: base }) : t("{n} px; the pane's columns follow it for everyone", { n: base });
  const linesHint = !keep ? t("with Keep: smaller text so whole lines show") : fitLines ? t("smaller text, down to {n} px, so whole lines show", { n: MIN_FONT }) : t("your text size; a wider terminal scrolls sideways");
  const textSize: MenuItem[] = [
    { id: "term-smaller", label: t("Smaller text"), icon: "text-smaller", hint: sizeHint, keepOpen: true, disabled: base <= MIN_FONT, onSelect: () => step(-1) },
    { id: "term-larger", label: t("Larger text"), icon: "text-larger", hint: sizeHint, keepOpen: true, disabled: base >= MAX_FONT, onSelect: () => step(1) },
  ];
  const keys: MenuItem = { label: t("Key bar"), icon: "keyboard", hint: t("Esc, Tab, Ctrl, the arrows and more"), checked: keybar, onSelect: () => setKeybar(!keybar) };
  return [
    { heading: t("For everyone watching") },
    { id: "term-size-fit", label: t("Resize the pane to this screen"), hint: t("everyone watching gets this screen's size, a desk's view too"), checked: !keep, onSelect: () => setSizeMode("fit") },
    { id: "term-size-keep", label: t("Keep the pane's own size ({cols}×{rows})", { cols: pane.cols, rows: pane.rows }), hint: t("only this view changes; the others keep their size"), checked: keep, onSelect: () => setSizeMode("keep") },
    { heading: t("Minimum width") },
    ...MIN_WIDTHS.map((n) => ({ label: n ? t("At least {n} columns", { n }) : t("Fit the screen"), hint: n ? (n === minCols ? t("a narrower screen scrolls sideways") : undefined) : undefined, checked: n === minCols, disabled: sizeMode !== "fit", onSelect: () => setMinCols(n) })),
    { sep: true },
    { heading: t("This view only") },
    { id: "term-fit-lines", label: t("Fit whole lines"), hint: linesHint, checked: keep && fitLines, disabled: !keep, onSelect: () => setFitLines(!fitLines) },
    ...textSize,
    { sep: true },
    { label: t("Selection mode"), icon: "text-select", hint: selectMode ? t("drag selects and copies; off gives the mouse back to the agent")  : t("drag selects and copies text (or hold Shift while dragging)"), checked: selectMode, onSelect: () => terminal.set({ selectMode: !selectMode }) },
    { sep: true },
    keys,
  ];
}
