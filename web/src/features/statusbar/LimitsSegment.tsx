// The status bar's plan limits: the agents of the machine on screen, each logo and "5h 38% · wk 54%" in the tone
// remuda gives a window's use — or its spend limit's month ("mo 6%"), or why nothing was read; hovering one shows its
// card — each window's bar with a tick at the share of its time gone and the verdict on the pace, the forecast, the
// reset, how old the reading is — and a click opens the Usage panel.

import type { LimitSpend, LimitWindow, Machine } from "@/features/roster/api";
import { useSharing } from "@/features/roster/useSharing";
import { agentName, errorShort, errorWords, forecastTone, forecastWords, limitTone, machineWindows, planWords, resetTime, spendWords } from "@/features/usage/limits";
import { useNow } from "@/lib/clock";
import { t } from "@/lib/i18n";
import { ago } from "@/lib/time";
import { Logo, Tip } from "@/ui";
import { byAgent, elapsedShare, segmentText, segmentWindows, shownShare, spendSegment, stale, tickWords, timeGone, timeLeft, verdict, verdictWords, windowLabel, type AgentLimits } from "./pace";

export default function Limits({ machine, remaining, onOpen }: { machine?: Machine; remaining: boolean; onOpen: () => void }) {
  const now = useNow(30_000);
  const groups = byAgent(machineWindows(machine, now), machine?.limits?.accounts);
  return (
    <div className="status-limits">
      {groups.length > 0 && <span className="status-quiet">{remaining ? t("Remaining") : t("Used")}</span>}
      {groups.length === 0 && (
        <Tip text={t("remuda reads the plan limits of Claude Code, Codex and OpenCode Go on this machine every 5 minutes; none read here yet.")} side="top">
          <button type="button" className="btn ghost sm status-item" onClick={onOpen}>
            {t("no plan limits read")}
          </button>
        </Tip>
      )}
      {groups.map((group) => (
        <Tip key={group.agent} text={<LimitsCard group={group} machine={machine} now={now} remaining={remaining} />} side="top" className="tip-card">
          <button type="button" className={`btn ghost sm status-item status-agent${stale(group.at, now) || group.account?.error ? " is-stale" : ""}`} onClick={onOpen} aria-label={t("{agent}'s plan limits: open the Usage panel", { agent: agentName(group.agent) })}>
            <Logo agent={group.agent} />
            <Segment group={group} remaining={remaining} />
          </button>
        </Tip>
      ))}
    </div>
  );
}

const toneClass = (tone: string) => (tone ? ` is-${tone}` : "");

// Segment is what one agent's button says: the plan's own windows, else the spend limit's month, else why nothing
// was read (or its plan, when it has nothing to show)
function Segment({ group, remaining }: { group: AgentLimits; remaining: boolean }) {
  const windows = segmentWindows(group);
  if (windows.length > 0) {
    return (
      <>
        {windows.map((w, i) => (
          <span key={`${w.name}|${w.scope ?? ""}`} className="status-window">
            {i > 0 && <span className="status-sep">·</span>}
            <span className={`status-num${toneClass(limitTone(w.used))}`}>{segmentText(w, remaining)}</span>
          </span>
        ))}
      </>
    );
  }
  if (group.account?.spend) {
    const spend = group.account.spend;
    return (
      <span className="status-window">
        <span className={`status-num${toneClass(limitTone(spend.percent))}`}>{spendSegment(spend, remaining)}</span>
      </span>
    );
  }
  if (group.account?.error) {
    return (
      <span className="status-window">
        <span className="status-num">{errorShort(group.account.error)}</span>
      </span>
    );
  }
  return (
    <span className="status-window">
      <span className="status-num">{group.account?.plan ? planWords(group.account.plan) : t("no plan")}</span>
    </span>
  );
}

// LimitsCard is one agent's every window, spend limit and failure in full, the hover card of its segment
function LimitsCard({ group, machine, now, remaining }: { group: AgentLimits; machine?: Machine; now: number; remaining: boolean }) {
  const { redact, machineLabel } = useSharing();
  const old = stale(group.at, now);
  const account = group.account;
  const read = group.at ? (old ? t("last reading {ago}", { ago: ago(group.at, now) }) : t("read {ago}", { ago: ago(group.at, now) })) : "";
  return (
    <div className="limits-card">
      <div className="limits-card-head">
        <Logo agent={group.agent} />
        <strong>{agentName(group.agent)}</strong>
        {account?.plan && <span className="limits-row-sub">{planWords(account.plan)}</span>}
        {read && <span className={`limits-card-age${old ? " is-old" : ""}`}>{read}</span>}
      </div>
      <div className={`limits-card-rows${old ? " is-stale" : ""}`}>
        {group.windows.map((w) => (
          <WindowRow key={`${w.name}|${w.scope ?? ""}`} w={w} now={now} remaining={remaining} />
        ))}
        {account?.spend && <SpendRow spend={account.spend} />}
      </div>
      {account?.error && <div className="limits-row-sub limits-row-forecast is-amber">{errorWords(account)}</div>}
      <div className="limits-card-foot">{t("On {machine}. A click opens the Usage panel.", { machine: redact(machine ? machineLabel(machine) : "") })}</div>
    </div>
  );
}

function WindowRow({ w, now, remaining }: { w: LimitWindow; now: number; remaining: boolean }) {
  const share = elapsedShare(w, now);
  const tick = share === null ? null : remaining ? 1 - share : share;
  const tone = limitTone(w.used);
  const forecast = forecastWords(w, now);
  const shown = shownShare(w.used, remaining);
  return (
    <div className="limits-row">
      <div className="limits-row-main">
        <span className="limits-row-name">
          {windowLabel(w.name)}
          {w.scope ? ` · ${w.scope}` : ""}
        </span>
        <span className={`limits-bar${toneClass(tone)}`} role="img" aria-label={share === null ? `${shown} %` : tickWords(w.used, share, remaining)}>
          <span className="limits-bar-fill" style={{ width: `${shown}%` }} />
          {tick !== null && <span className="limits-bar-tick" style={{ left: `${tick * 100}%` }} />}
        </span>
        <span className={`limits-row-pct${toneClass(tone)}`}>{remaining ? t("{n} % left", { n: Math.max(0, Math.ceil(100 - w.used)) }) : t("{n} %", { n: Math.floor(w.used) })}</span>
        <span className="limits-row-left">{timeLeft(w.resets_at, now)}</span>
      </div>
      {share !== null && (
        <div className="limits-row-pace">
          <span className={`limits-verdict is-${verdict(w.used, share)}`}>{verdictWords(verdict(w.used, share))}</span>
          <span className="limits-row-why"> · {timeGone(share, remaining)}</span>
        </div>
      )}
      <div className="limits-row-sub">
        {t("resets {time}", { time: resetTime(w.resets_at, now) })}
        {forecast && <span className={`limits-row-forecast${toneClass(forecastTone(w))}`}> · {forecast}</span>}
      </div>
    </div>
  );
}

// SpendRow is a monthly spend limit — Claude's extra usage on an Enterprise seat — with its bar and figures
function SpendRow({ spend }: { spend: LimitSpend }) {
  const tone = limitTone(spend.percent);
  const shown = Math.min(100, Math.max(0, spend.percent));
  return (
    <div className="limits-row">
      <div className="limits-row-main">
        <span className="limits-row-name">{t("Extra usage this month")}</span>
        <span className={`limits-bar${toneClass(tone)}`} role="img" aria-label={`${shown} %`}>
          <span className="limits-bar-fill" style={{ width: `${shown}%` }} />
        </span>
        <span className={`limits-row-pct${toneClass(tone)}`}>{t("{n} %", { n: Math.floor(spend.percent) })}</span>
      </div>
      <div className="limits-row-sub">{spendWords(spend)}</div>
    </div>
  );
}
