// UsageSummary is the panel behind the header's usage pill: the pane's context, the machine's plan limits, the
// budgets covering its folder and the API-equivalent estimate — each labelled in its own words, each with its own
// tone — and the way to the full report.

import { actions } from "@/app/store";
import type { Machine, PaneUsage } from "@/features/roster/api";
import { byAgent, stale } from "@/features/statusbar/pace";
import { useNow } from "@/lib/clock";
import { t } from "@/lib/i18n";
import { plural } from "@/lib/text";
import { ago } from "@/lib/time";
import type { BudgetStatus } from "./api";
import { budgetTone, budgetWords, missingWords, ratio, scopeWords, toneClass } from "./budgets";
import { tokFine } from "./format";
import { contextOf, estimateWords, type Names } from "./summary";
import { agentName, errorWords, forecastTone, forecastWords, limitTone, machineWindows, planWords, resetTime, spendWords, windowTitle } from "./limits";

export default function UsageSummary({ machine, usage, covering, viewOnly, names, onDone }: {
  machine: Machine;
  usage?: PaneUsage;
  covering: BudgetStatus[];
  viewOnly: boolean;
  names: Names;
  onDone: () => void;
}) {
  const now = useNow(30_000);
  const windows = machineWindows(machine, now);
  const accounts = machine.limits?.accounts ?? [];
  const groups = new Map(byAgent(windows, accounts).map((group) => [group.agent, group]));
  const nothing = windows.length === 0 && accounts.length === 0;
  return (
    <div className="usage-sum-card">
      <div className="usage-summary-title">
        {t("Usage")}
        {machine.id !== "local" && <span className="usage-summary-where"> · {names.machine(machine.id)}</span>}
      </div>
      <section className="usage-summary-section">
        <h4 className="usage-summary-head">{t("Context — this agent")}</h4>
        <Context usage={usage} />
      </section>
      <section className="usage-summary-section">
        <h4 className="usage-summary-head">{t("Plan limits — on {machine}", { machine: names.machine(machine.id) })}</h4>
        {nothing && <p className="usage-summary-note">{t("No plan limits read on this machine yet.")}</p>}
        {windows.map((w) => {
          const tone = limitTone(w.used);
          const group = groups.get(w.agent);
          const plan = planWords(accounts.find((a) => a.agent === w.agent)?.plan ?? "");
          const forecast = forecastWords(w, now);
          return (
            <div key={`${w.agent}|${w.name}|${w.scope ?? ""}`} className="usage-summary-row">
              <span className="usage-summary-name">
                {agentName(w.agent)}
                {plan ? ` (${plan})` : ""} · {windowTitle(w)}
              </span>
              <span className={`usage-summary-pct${toneClass(tone)}`}>{Math.floor(w.used)} %</span>
              <span className={`usage-summary-bar${toneClass(tone)}`} role="img" aria-label={`${Math.floor(w.used)} %`}>
                <span style={{ width: `${Math.min(100, Math.max(0, w.used))}%` }} />
              </span>
              <span className="usage-summary-sub">
                {t("resets {time}", { time: resetTime(w.resets_at, now) })}
                {forecast && <span className={`usage-summary-forecast${toneClass(forecastTone(w))}`}> · {forecast}</span>}
                {group && group.at && stale(group.at, now) && ` · ${t("last reading {ago}", { ago: ago(group.at, now) })}`}
              </span>
            </div>
          );
        })}
        {accounts.map((a) =>
          a.spend ? (
            <div key={`${a.agent}|spend`} className="usage-summary-row">
              <span className="usage-summary-name">
                {agentName(a.agent)} · {t("Extra usage this month")}
              </span>
              <span className={`usage-summary-pct${toneClass(limitTone(a.spend.percent))}`}>{Math.floor(a.spend.percent)} %</span>
              <span className={`usage-summary-bar${toneClass(limitTone(a.spend.percent))}`} role="img" aria-label={`${Math.floor(a.spend.percent)} %`}>
                <span style={{ width: `${Math.min(100, Math.max(0, a.spend.percent))}%` }} />
              </span>
              <span className="usage-summary-sub">{spendWords(a.spend)}</span>
            </div>
          ) : null,
        )}
        {accounts.map((a) =>
          a.error ? (
            <p key={`${a.agent}|error`} className="usage-summary-note is-amber">
              {agentName(a.agent)} · {errorWords(a)}
            </p>
          ) : null,
        )}
      </section>
      <section className="usage-summary-section">
        <h4 className="usage-summary-head">{t("Budgets — this folder")}</h4>
        {covering.length === 0 && <p className="usage-summary-note">{t("No budget covers this folder.")}</p>}
        {covering.map((b) => {
          const r = ratio(b);
          const tone = budgetTone(r);
          const missing = missingWords(b, names.machine);
          return (
            <div key={b.id} className="usage-summary-row">
              <span className="usage-summary-name">{names.redact(scopeWords(b, names.machine))}</span>
              <span className={`usage-summary-pct${toneClass(tone)}`}>{b.collected ? `${Math.floor(100 * r + 1e-9)} %` : "—"}</span>
              <span className={`usage-summary-bar${toneClass(tone)}`} role="img" aria-label={b.collected ? `${Math.floor(100 * r + 1e-9)} %` : t("reading…")}>
                <span style={{ width: `${Math.min(100, Math.max(0, 100 * r))}%` }} />
              </span>
              <span className="usage-summary-sub">
                {budgetWords(b)}
                {missing && ` · ${missing}`}
              </span>
            </div>
          );
        })}
        {covering.length === 0 && !viewOnly && (
          <div>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                onDone();
                actions.openDialog({ kind: "budget", budget: null });
              }}
            >
              {t("Add a budget")}
            </button>
          </div>
        )}
      </section>
      <section className="usage-summary-section">
        <h4 className="usage-summary-head">{t("Cost — an estimate")}</h4>
        {usage ? (
          <>
            <p className="usage-summary-text">{t("{cost} API-equivalent for this conversation · {responses}", { cost: estimateWords(usage.cost), responses: plural(usage.turns, "response") })}</p>
            <p className="usage-summary-note">{t("An estimate at API prices, not a bill: on a subscription it measures where the work went.")}</p>
          </>
        ) : (
          <p className="usage-summary-note">{t("No cost yet.")}</p>
        )}
      </section>
      <div className="usage-summary-foot">
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            onDone();
            actions.openDialog({ kind: "settings", section: "usage" });
          }}
        >
          {t("Open the usage report")}
        </button>
      </div>
    </div>
  );
}

// Context is the pane's context window: its fill and its own tone, or in words why no fill is known
function Context({ usage }: { usage?: PaneUsage }) {
  if (!usage) return <p className="usage-summary-note">{t("Not reported yet: it shows after the agent's first answer.")}</p>;
  const { share, percent, tone } = contextOf(usage);
  if (share === null || percent === null) return <p className="usage-summary-note">{t("{used} read; this model's window is not known.", { used: tokFine(usage.context) })}</p>;
  return (
    <div className="usage-summary-row">
      <span className="usage-summary-name">{usage.name}</span>
      <span className={`usage-summary-pct${toneClass(tone)}`}>{percent} %</span>
      <span className={`usage-summary-bar${toneClass(tone)}`} role="img" aria-label={`${percent} %`}>
        <span style={{ width: `${Math.min(100, 100 * share)}%` }} />
      </span>
      <span className="usage-summary-sub">
        {t("{used} of {window} ({pct} %) · {responses}", { used: tokFine(usage.context), window: tokFine(usage.window), pct: percent, responses: plural(usage.turns, "response") })}
      </span>
    </div>
  );
}
