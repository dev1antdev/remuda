// The sidebar's settings: what a row is labelled with, the idle tiers, the prompt cache countdown — the fields the Settings
// dialog shows.

import { useEffect, useState } from "react";
import { Select } from "@/ui";
import type { RadarPrefs } from "./radar";
import { t } from "@/lib/i18n";

export function RadarFields({ prefs, onPrefs }: { prefs: RadarPrefs; onPrefs: (p: RadarPrefs) => void }) {
  return (
    <>
      <label className="settings-row">
        <span>{t("Row label")}</span>
        <Select
          value={prefs.rowLabel}
          onChange={(rowLabel) => onPrefs({ ...prefs, rowLabel })}
          options={[
            { value: "title", label: t("the session's title") },
            { value: "tab", label: t("the tab's name") },
            { value: "both", label: t("tab · title") },
          ]}
        />
      </label>
      <label className="settings-row">
        <span>
          {t("Fresh for")}
          <small>{t("minutes an idle agent still counts as fresh")}</small>
        </span>
        <MinutesInput value={prefs.freshMinutes} onChange={(freshMinutes) => onPrefs({ ...prefs, freshMinutes })} />
      </label>
      <label className="settings-row">
        <span>
          {t("Stale after")}
          <small>{t("minutes idle before a row dims")}</small>
        </span>
        <MinutesInput value={prefs.staleMinutes} onChange={(staleMinutes) => onPrefs({ ...prefs, staleMinutes })} />
      </label>
      <label className="settings-row">
        <span>
          {t("Show the prompt cache countdown")}
          <small>{t("An estimate of when an idle Claude agent's prompt cache runs out: a prompt after that costs more")}</small>
        </span>
        <input type="checkbox" checked={prefs.cacheCountdown} onChange={(e) => onPrefs({ ...prefs, cacheCountdown: e.target.checked })} />
      </label>
    </>
  );
}

// MinutesInput keeps its text local so the field can be cleared and retyped; a whole positive number saves as typed
function MinutesInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <input
      type="number"
      className="sm settings-minutes"
      min={1}
      inputMode="numeric"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isInteger(n) && n > 0) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}
