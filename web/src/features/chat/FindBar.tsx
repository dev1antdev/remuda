// FindTool is the find bar of the chat lens and of the terminal lens, in the tab strip's tools slot: its toggle
// keeps its place and the bar — a field, "3 of 12", the two steps and a close — opens to the toggle's left, so
// nothing else in the strip moves. The lens does the matching (useFind in the chat, useTerminalFind over the
// terminal); the store carries the query and the count between the bar and the lens.

import { useEffect, useRef, type KeyboardEvent } from "react";
import { actions, app } from "@/app/store";
import { isMac } from "@/lib/prefs";
import { Icon, Tip, tipLines } from "@/ui";
import { countWords, scopeWords } from "./find";
import { t } from "@/lib/i18n";

const SHORTCUT = isMac ? "⌘F" : "Ctrl+F";

// note: a line the toggle's tooltip adds under its name, what the find cannot reach; toggle: false leaves the
// button out (the compact header's find row has its own open and close in the tools menu)
export function FindTool({ what = t("in this conversation"), shortcut = SHORTCUT, note = "", toggle = true }: { what?: string; shortcut?: string; note?: string; toggle?: boolean }) {
  const find = app.use((s) => s.find);
  const field = useRef<HTMLInputElement>(null);
  // every ⌘F puts the focus back in the field, with the query selected for a new one
  useEffect(() => {
    if (!find) return;
    field.current?.focus();
    field.current?.select();
  }, [find?.opened]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      actions.stepFind(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      actions.closeFind();
    } else if (e.code === "KeyF" && (isMac ? e.metaKey : e.ctrlKey)) {
      e.preventDefault();
      e.currentTarget.select();
    }
  };
  return (
    <>
      {find && (
        <span className="find-bar" role="search">
          <input
            ref={field}
            className="sm"
            type="text"
            value={find.query}
            placeholder={t("Find")}
            aria-label={t("Find {what}", { what })}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => actions.setFindQuery(e.target.value)}
            onKeyDown={onKey}
          />
          <span className="find-count" aria-live="polite">
            {find.query ? countWords(find.at, find.total) : ""}
            {find.query && find.truncated ? ` · ${scopeWords(find.rows, find.truncated)}` : ""}
          </span>
          <Tip text={t("Previous match (Shift+Enter)")}>
            <button type="button" className="icon-btn sm" aria-label={t("Previous match")} disabled={find.total === 0} onClick={() => actions.stepFind(-1)}>
              <Icon name="chevron-up" size={14} />
            </button>
          </Tip>
          <Tip text={t("Next match (Enter)")}>
            <button type="button" className="icon-btn sm" aria-label={t("Next match")} disabled={find.total === 0} onClick={() => actions.stepFind(1)}>
              <Icon name="chevron-down" size={14} />
            </button>
          </Tip>
          <Tip text={t("Close (Esc)")}>
            <button type="button" className="icon-btn sm" aria-label={t("Close the find bar")} onClick={actions.closeFind}>
              <Icon name="x" size={14} />
            </button>
          </Tip>
        </span>
      )}
      {toggle && (
        <Tip text={tipLines(t("Find {what} ({shortcut})", { what, shortcut }) + (note ? `\n${note}` : ""))}>
          <button type="button" className={`icon-btn sm find-toggle${find ? " on" : ""}`} aria-label={t("Find {what}", { what })} aria-pressed={!!find} onClick={() => (find ? actions.closeFind() : actions.openFind())}>
            <Icon name="search" size={14} />
          </button>
        </Tip>
      )}
    </>
  );
}
