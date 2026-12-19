// The Usage panel's Spend tab opens with these two sections: the plan limits of every agent's subscription, and the budgets.

import { actions } from "@/app/store";
import type { Machine } from "@/features/roster/api";
import { machineLabel } from "@/features/roster/options";
import { useSharing } from "@/features/roster/useSharing";
import { useNow } from "@/lib/clock";
import { t, tn } from "@/lib/i18n";
import { ago } from "@/lib/time";
import { Icon, Tip } from "@/ui";
import type { BudgetStatus } from "./api";
import { budgetTone, budgetWords, missingWords, ratio, scopeWords } from "./budgets";
import { agentName, errorWords, forecastTone, forecastWords, limitTone, machineWindows, planWords, resetTime, spendWords, windowTitle } from "./limits";
import { holdWords, modelWords, offerWords, runLabel } from "./offers";
import { letOfferBe, takeOffer, useOffers } from "./useOffers";

// PlanLimits is the panel's first section: the picked machine's agents' subscriptions (or every machine with limits,
// each row named by its machine), as full as their latest reading says and when each runs out at this pace — their
// windows, a monthly spend limit and why an agent failed — and the held schedules offered on the other vendor
// (useOffers, none for a viewer)
export function PlanLimits({ machines, machine, viewOnly }: { machines: Machine[]; machine: string; viewOnly: boolean }) {
  const now = useNow(30_000);
  const { machineLabel: labelOf } = useSharing();
  const offers = useOffers();
  const hasLimits = (m: Machine) => machineWindows(m, now).length > 0 || (m.limits?.accounts ?? []).length > 0;
  const shown = machine === "all" ? machines.filter(hasLimits) : machines.filter((m) => m.id === machine);
  const several = shown.length > 1;
  const prefix = (m: Machine) => (several ? `${labelOf(m)} · ` : "");
  const title = (m: Machine, at: string | undefined) => (at ? t("Read on {machine}, {ago}", { machine: labelOf(m), ago: ago(at) }) : undefined);
  const windows = shown.flatMap((m) => machineWindows(m, now).map((w) => ({ m, w })));
  const accounts = shown.flatMap((m) => (m.limits?.accounts ?? []).map((a) => ({ m, a })));
  if (windows.length === 0 && accounts.length === 0 && offers.length === 0) return null;
  return (
    <section className="budgets plan-limits">
      <h3>{t("Plan limits")}</h3>
      {windows.length === 0 && accounts.length === 0 && <div className="empty">{t("No plan limits read yet.")}</div>}
      {windows.map(({ m, w }) => {
        const tone = limitTone(w.used);
        const forecast = forecastWords(w, now);
        const plan = planWords(accounts.find((x) => x.m.id === m.id && x.a.agent === w.agent)?.a.plan ?? "");
        return (
          <div key={`${m.id}|${w.agent}|${w.name}|${w.scope ?? ""}`} className={`budget-row${tone ? ` is-${tone}` : ""}`} title={title(m, w.at)}>
            <span className="budget-scope">
              {prefix(m)}
              {agentName(w.agent)}
              {plan ? ` (${plan})` : ""} · {windowTitle(w)}
              <span className="usage-row-sub"> · {t("resets {time}", { time: resetTime(w.resets_at, now) })}</span>
              {forecast && <span className={`limit-forecast${forecastTone(w) ? ` is-${forecastTone(w)}` : ""}`}>{forecast}</span>}
            </span>
            <span className="budget-bar" aria-hidden="true">
              <span style={{ width: `${Math.min(100, w.used)}%` }} />
            </span>
            <span className="budget-words">{Math.floor(w.used)} %</span>
          </div>
        );
      })}
      {accounts.map(({ m, a }) => {
        const own = machineWindows(m, now).filter((w) => w.agent === a.agent);
        const plan = planWords(a.plan ?? "");
        const named = (withPlan: boolean) => `${agentName(a.agent)}${withPlan && plan ? ` (${plan})` : ""}`;
        if (a.spend) {
          return (
            <div key={`${m.id}|${a.agent}|account`} className={`budget-row${limitTone(a.spend.percent) ? ` is-${limitTone(a.spend.percent)}` : ""}`} title={title(m, a.at)}>
              <span className="budget-scope">
                {prefix(m)}
                {named(own.length === 0 || !a.error)} · {t("Extra usage this month")}
                {a.error && <span className="usage-row-sub"> · {errorWords(a)}</span>}
              </span>
              <span className="budget-bar" aria-hidden="true">
                <span style={{ width: `${Math.min(100, Math.max(0, a.spend.percent))}%` }} />
              </span>
              <span className="budget-words">{spendWords(a.spend)}</span>
            </div>
          );
        }
        if (!a.error && own.length > 0) return null;
        return (
          <div key={`${m.id}|${a.agent}|account`} className="budget-row" title={title(m, a.at)}>
            <span className="budget-scope">
              {prefix(m)}
              {named(own.length === 0)}
              <span className="usage-row-sub"> · {a.error ? errorWords(a) : t("This account has no plan limits.")}</span>
            </span>
          </div>
        );
      })}
      {offers.map((o) => (
        <div key={o.id} className="limit-offer">
          <div className="limit-offer-words">
            {offerWords(o)}
            <span className="usage-row-sub">
              {" "}
              {holdWords(o, now)} · {modelWords(o)}
            </span>
          </div>
          <button type="button" className="btn sm primary" onClick={() => void takeOffer(o)}>
            {runLabel(o)}
          </button>
          <button type="button" className="btn sm ghost" onClick={() => void letOfferBe(o)}>
            {t("Let it wait")}
          </button>
        </div>
      ))}
    </section>
  );
}

// Budgets is the panel's second section: every limit with a thin bar of its period's spend, and the way to add or edit one
// where the screen may change them (a viewer link's screen sees the limits only, and nothing when there are none)
export function Budgets({ budgets, machines, editable }: { budgets: BudgetStatus[]; machines: Machine[]; editable: boolean }) {
  const label = (id: string) => machineLabel(machines, id);
  if (!editable && budgets.length === 0) return null;
  return (
    <section className="budgets">
      <h3>
        {t("Budgets")}
        {editable && (
          <button type="button" className="btn sm" onClick={() => actions.openDialog({ kind: "budget", budget: null })}>
            <Icon name="plus" size={12} /> {t("Add a budget")}
          </button>
        )}
      </h3>
      {budgets.length === 0 && <div className="empty">{t("No budgets yet: a limit per day, week or month, on everything or one machine or folder. The usage pill shows a marker at 80 %, a push comes at 80 % and at the limit.")}</div>}
      {budgets.map((b) => {
        const r = ratio(b);
        const tone = budgetTone(r);
        const missing = missingWords(b, label);
        return (
          <div key={b.id} className={`budget-row${tone ? ` is-${tone}` : ""}`} title={missing || undefined}>
            <span className="budget-scope">
              {scopeWords(b, label)}
              {b.note && <span className="usage-row-sub"> · {b.note}</span>}
              {missing && <span className="usage-row-sub"> · {tn(b.missing?.length ?? 0, "{n} machine not counted", "{n} machines not counted")}</span>}
            </span>
            <span className="budget-bar" aria-hidden="true">
              <span style={{ width: `${Math.min(100, 100 * r)}%` }} />
            </span>
            <span className="budget-words">{budgetWords(b)}</span>
            {editable && (
              <Tip text={t("Edit this budget")}>
                <button type="button" className="icon-btn sm" aria-label={t("Edit this budget")} onClick={() => actions.openDialog({ kind: "budget", budget: b })}>
                  <Icon name="edit" size={14} />
                </button>
              </Tip>
            )}
          </div>
        );
      })}
    </section>
  );
}
