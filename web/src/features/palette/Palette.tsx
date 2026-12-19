// The command palette on ⌘K: a line to type in, then pinned agents, recent entries, every agent, the commands for
// the pane on screen and every command the page offers, ranked as you type; ↑ ↓ move, ↵ runs, Esc closes. What it lists
// comes from app/commands.

import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { hueColor } from "@/features/roster/hue";
import { PINS_KEY } from "@/features/roster/sidebarAgents";
import { usePref } from "@/lib/prefs";
import { Dialog, FolderIcon, Icon, Logo } from "@/ui";
import { brandColor } from "@/ui/brand";
import { arrange, RECENT_KEY, recordable, remember, selectedAt, type Entry, type SectionKind } from "./rank";
import { t, tc } from "@/lib/i18n";

const HEADINGS: Partial<Record<SectionKind, string>> = { recent: "Recent", agents: "Agents", here: "This workspace", commands: "Commands" };

// headingOf is the words over a section: the sidebar's own word for pinned agents, the rest from the dictionary
function headingOf(kind: SectionKind): string | null {
  if (kind === "pinned") return tc("sidebar", "Pinned");
  const text = HEADINGS[kind];
  return text ? t(text) : null;
}

export default function Palette({ entries, onClose }: { entries: (query: string) => Entry[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [pins] = usePref<string[]>(PINS_KEY, []);
  const [recent, setRecent] = usePref<string[]>(RECENT_KEY, []);
  const sections = useMemo(() => arrange(entries(query), query, pins, recent), [entries, query, pins, recent]);
  const { list, blocks } = useMemo(() => {
    const list: Entry[] = [];
    const blocks = sections.map((section) => {
      const start = list.length;
      list.push(...section.entries);
      return { section, start };
    });
    return { list, blocks };
  }, [sections]);
  const at = selectedAt(list, selected);
  useEffect(() => {
    document.getElementById(`palette-${at}`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const pick = (entry: Entry) => {
    if (recordable(entry)) setRecent((prev) => remember(prev, entry.id));
    onClose();
    entry.run();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return; // an IME commit is not a pick
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.length) setSelected(list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length]!.id);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = list[at];
      if (entry) pick(entry);
    }
  };

  return (
    <Dialog onClose={onClose} className="palette" labelledBy="palette-label">
      <div className="palette-head">
        <Icon name="search" size={16} className="palette-head-icon" />
        <input
          id="palette-label"
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={list.length ? `palette-${at}` : undefined}
          aria-label={t("Jump to an agent or run a command")}
          placeholder={t("Jump to an agent or run a command…")}
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(null);
          }}
          onKeyDown={onKey}
        />
      </div>
      <div className="palette-list" id="palette-list" role="listbox" aria-label={t("Jump to an agent or run a command")}>
        {blocks.map(({ section, start }) => {
          const heading = headingOf(section.kind);
          return (
            <div
              key={section.kind}
              role="group"
              className="palette-section"
              data-section={section.kind}
              aria-labelledby={heading ? `palette-group-${section.kind}` : undefined}
            >
              {heading && (
                <div className="palette-group" id={`palette-group-${section.kind}`} role="presentation">
                  {heading}
                </div>
              )}
              {section.entries.map((entry, j) => (
                <Row
                  key={entry.id}
                  entry={entry}
                  id={`palette-${start + j}`}
                  selected={start + j === at}
                  onHover={() => setSelected(entry.id)}
                  onPick={() => pick(entry)}
                />
              ))}
            </div>
          );
        })}
      </div>
      <div className="palette-foot">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> {t("move")}
        </span>
        <span>
          <kbd>↵</kbd> {t("run")}
        </span>
        <span>
          <kbd>esc</kbd> {t("close")}
        </span>
      </div>
    </Dialog>
  );
}

function Row({ entry, id, selected, onHover, onPick }: { entry: Entry; id: string; selected: boolean; onHover: () => void; onPick: () => void }) {
  const pane = entry.pane;
  const markStyle = pane && pane.display === "working" && !pane.alert && pane.agent ? { color: brandColor(pane.agent) } : undefined;
  return (
    <div id={id} role="option" aria-selected={selected} data-entry={entry.id} className={`palette-row${entry.danger ? " danger" : ""}`} onMouseMove={onHover} onClick={onPick}>
      {pane ? (
        <>
          <span className={`radar-mark ${pane.alert ? "alert" : pane.display}`} style={markStyle}>
            {pane.mark}
          </span>
          {pane.agent ? (
            <Logo agent={pane.agent} />
          ) : (
            <span className="palette-icon">
              <Icon name="terminal" size={14} />
            </span>
          )}
        </>
      ) : (
        <span className="palette-icon">
          <Icon name={entry.icon ?? "zap"} size={14} />
        </span>
      )}
      <span className="palette-title">{entry.title}</span>
      {entry.hint && (
        <span className="palette-hint">
          {entry.hue !== undefined && <i className="hue-dot" style={{ background: hueColor(entry.hue) }} />}
          {pane && <FolderIcon icon={pane.folder.icon} name={pane.folder.name} size={12} />}
          {entry.hint}
        </span>
      )}
      {pane?.current ? <span className="palette-detail">{t("here now")}</span> : entry.detail ? <span className="palette-detail">{entry.detail}</span> : null}
      {entry.shortcut && <kbd className="palette-kbd">{entry.shortcut}</kbd>}
    </div>
  );
}
