// The creation dialogs' summary before Create: a row each and the effects that change what it does. Every value and
// effect goes through the screen-sharing mode's redact before it is drawn or put in a title.

import type { Summary } from "./summary";
import { t } from "@/lib/i18n";

export function StartSummary({ summary, redact }: { summary: Summary; redact: (text: string) => string }) {
  return (
    <div className="start-summary" role="group" aria-label={t("What Create will do")}>
      <dl>
        {summary.rows.map((row) => {
          const value = redact(row.value);
          const className = [row.mono ? "mono" : "", row.vacant ? "is-vacant" : ""].filter(Boolean).join(" ") || undefined;
          return (
            <div key={row.key} className="start-summary-row" data-key={row.key}>
              <dt>{row.label}</dt>
              <dd className={className} title={value}>
                {value}
              </dd>
            </div>
          );
        })}
      </dl>
      {summary.effects.length > 0 && (
        <ul className="start-summary-effects">
          {summary.effects.map((effect, i) => {
            const words = redact(effect);
            return (
              <li key={i} title={words}>
                {words}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
