// What one automation's runs spent over the chosen period, as a row says it: the runs, the tokens, the estimate,
// the last run, and what has no usage data — never a doubtful figure shown as zero.

import { t, tn } from "@/lib/i18n";
import { fmtDate } from "@/lib/time";
import { plural } from "@/lib/text";
import { tok, usd } from "@/features/usage/format";
import type { UsageTotals } from "@/features/usage/api";
import type { Schedule, ScheduleSpend, ScheduleSpendReport } from "./api";

// costWords is a measured total's estimate: a part without a price, or no price at all for its model
export function costWords(total: UsageTotals): string {
  if (total.unknown >= total.turns) return t("no price for its model");
  const cost = usd(total.cost);
  return total.unknown > 0 ? t("~{cost} + unpriced tokens", { cost }) : `~${cost}`;
}

// tokensOf is the tokens a total counts, as the meter sums them.
function tokensOf(total: UsageTotals): number {
  return (total.input ?? 0) + (total.output ?? 0) + (total.cache_read ?? 0) + (total.cache_write ?? 0) + (total.cache_write_1h ?? 0);
}

// lastRunWords is a measured last run's figure: its tokens when its model has no price, else its estimate.
function lastRunWords(total: UsageTotals): string {
  return total.unknown >= total.turns ? t("{n} tokens", { n: tok(tokensOf(total)) }) : costWords(total);
}

// spendWords is a schedule's runs over the period as its row says them; undefined when it had none in the period
export function spendWords(spend: ScheduleSpend | undefined, period: { since: string; counted_since: string }): string {
  const late = Date.parse(period.counted_since) > Date.parse(period.since);
  const day = fmtDate(period.counted_since);
  if (!spend) return late ? t("No runs since {day}", { day }) : t("No runs in this period");
  const parts: string[] = [];
  parts.push(late ? t("{runs} since {day}", { runs: plural(spend.runs, "run"), day }) : plural(spend.runs, "run"));
  if (spend.measured > 0) {
    const total = spend.total;
    parts.push(t("{n} tokens", { n: tok(tokensOf(total)) }));
    parts.push(costWords(total));
  }
  if (spend.runs > 1) {
    switch (spend.last.state) {
      case "measured":
        if (spend.last.spent) parts.push(t("last run {cost}", { cost: lastRunWords(spend.last.spent) }));
        break;
      case "running":
        parts.push(t("last run still running"));
        break;
      case "missing":
        parts.push(t("last run without usage data"));
        break;
    }
  }
  if (spend.missing > 0) parts.push(tn(spend.missing, "{n} without usage data", "{n} without usage data"));
  if (spend.running > 0) parts.push(tn(spend.running, "{n} still running", "{n} still running"));
  return parts.join(" · ");
}

// agentSpendWords is an agent automation's line: its runs in the period, its agent's usage being not counted (on a
// Windows PC too), else no runs
export function agentSpendWords(schedule: Pick<Schedule, "id" | "agent">, report: ScheduleSpendReport, agentName: string, windows: boolean): string {
  const agent = schedule.agent ?? "";
  const countedSince = report.counted[agent] ?? Object.values(report.counted).sort()[0] ?? report.since;
  const period = { since: report.since, counted_since: countedSince };
  const spend = report.schedules[schedule.id ?? ""];
  if (spend) return spendWords(spend, period);
  if (!(agent in report.counted)) return t("Usage is not counted for {agent}", { agent: agentName });
  if (windows && report.not_on_windows.includes(agent)) return t("Usage is not counted for {agent} on Windows", { agent: agentName });
  return spendWords(undefined, period);
}

// promptSpendWords is a prompt automation's line: its counted runs in the period, undefined when it had none
export function promptSpendWords(schedule: Pick<Schedule, "id">, report: ScheduleSpendReport): string | undefined {
  const spend = report.schedules[schedule.id ?? ""];
  if (!spend) return undefined;
  return spendWords(spend, { since: report.since, counted_since: report.prompt_counted_since });
}
