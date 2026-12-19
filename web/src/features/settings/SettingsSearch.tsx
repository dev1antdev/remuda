// Settings' search: a field over a list of the settings it finds, in either language. The list is a combobox's
// listbox — the arrows move the active result, Enter opens it — and a query nothing matches says so in words.

import { useMemo, useState, type KeyboardEvent } from "react";
import { t } from "@/lib/i18n";
import { Empty, Icon } from "@/ui";
import { findSettings, type SectionGroup, type SettingHit } from "./sections";

export default function SettingsSearch({ groups, query, onQuery, onOpen }: { groups: SectionGroup[]; query: string; onQuery: (q: string) => void; onOpen: (hit: SettingHit) => void }) {
  const hits = useMemo(() => findSettings(groups, query), [groups, query]);
  const [picked, setPicked] = useState({ query, at: 0 });
  const active = picked.query === query ? Math.min(picked.at, Math.max(hits.length - 1, 0)) : 0;
  const setActive = (at: number) => setPicked({ query, at });
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (hits.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((active + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Enter" && hits[active]) {
      e.preventDefault();
      onOpen(hits[active]!);
    } else if (e.key === "Escape" && query) {
      e.preventDefault();
      onQuery("");
    }
  };
  const typed = query.trim();
  return (
    <>
      <input
        type="search"
        className="settings-find"
        value={query}
        placeholder={t("Find a setting")}
        aria-label={t("Find a setting")}
        role="combobox"
        aria-autocomplete="list"
        aria-controls="settings-results"
        aria-expanded={hits.length > 0}
        aria-activedescendant={hits.length ? `settings-hit-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onKey}
      />
      {typed &&
        (hits.length ? (
          <div id="settings-results" role="listbox" aria-label={t("Found settings")} className="settings-results">
            {hits.map((hit, i) => (
              <div
                key={`${hit.section}:${hit.label ?? ""}`}
                id={`settings-hit-${i}`}
                role="option"
                aria-selected={i === active}
                data-section={hit.section}
                className={`settings-hit${i === active ? " on" : ""}`}
                onMouseMove={() => setActive(i)}
                onClick={() => onOpen(hit)}
              >
                <Icon name={hit.icon} size={14} />
                <span className="settings-hit-text">
                  <span className="settings-hit-name">{hit.title}</span>
                  <span className="settings-hit-where">{hit.where}</span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div id="settings-results" role="status" className="settings-results-empty">
            <Empty small icon="search" title={t("No setting matches “{query}”", { query: typed })} />
          </div>
        ))}
    </>
  );
}
