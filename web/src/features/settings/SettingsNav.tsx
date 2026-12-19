// The list of Settings' sections: the five groups with their scope, the section on screen worn in the accent. It is
// one Tab stop; the arrows, Home and End walk the list and the selection follows them, while a press or Enter opens
// the section (on a phone leaving the index for it). At a desk it takes the focus as the dialog opens.

import { useEffect, useRef, type KeyboardEvent } from "react";
import { t } from "@/lib/i18n";
import { Icon } from "@/ui";
import { listedIds, scopeLabel, stepSection, type SectionGroup, type SectionId } from "./sections";

// tabId names a section's tab, for the pane it labels
export const tabId = (id: SectionId) => `settings-tab-${id}`;

export default function SettingsNav({ groups, shown, onSelect, onOpen, hidden = false, focusOnOpen = false }: {
  groups: SectionGroup[];
  shown: SectionId;
  onSelect: (id: SectionId) => void;
  onOpen: (id: SectionId) => void;
  hidden?: boolean;
  focusOnOpen?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const tabOf = (id: SectionId) => list.current?.querySelector<HTMLElement>(`#${tabId(id)}`);
  const focusTab = (id: SectionId) => tabOf(id)?.focus();
  useEffect(() => {
    if (focusOnOpen) focusTab(shown);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a chip half off the row comes whole into view once it is the one on screen
  useEffect(() => {
    tabOf(shown)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: KeyboardEvent) => {
    const next = stepSection(listedIds(groups), shown, e.key);
    if (!next) return;
    e.preventDefault();
    onSelect(next);
    focusTab(next);
  };
  return (
    <div ref={list} className="settings-nav" role="tablist" aria-label={t("Settings")} aria-orientation="vertical" hidden={hidden} onKeyDown={onKey}>
      {groups.map((group) => (
        <div key={group.id} className="settings-nav-group" role="presentation">
          <span className="settings-nav-head" aria-hidden="true">
            <span>{group.label}</span>
            <span className="settings-nav-scope">{scopeLabel(group.scope)}</span>
          </span>
          {group.sections.map((section) => (
            <button
              key={section.id}
              id={tabId(section.id)}
              type="button"
              role="tab"
              aria-selected={section.id === shown}
              aria-controls="settings-pane"
              tabIndex={section.id === shown ? 0 : -1}
              data-section={section.id}
              className={`btn ghost settings-nav-item${section.id === shown ? " on" : ""}`}
              onClick={() => onOpen(section.id)}
            >
              <Icon name={section.icon} size={16} />
              <span className="settings-nav-label">{section.label}</span>
              <Icon name="chevron-right" size={14} className="settings-nav-go" />
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
