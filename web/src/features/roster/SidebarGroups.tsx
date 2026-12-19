// The two groups over the machines, after Orchi's and munza's sidebars: "Needs you" — every agent waiting on the person,
// the oldest wait first, three lines to a row: where and when, the mark with its reason in words, and what it asks on
// its own line (a known command in code type, the watchdog's note or the screen's words otherwise), a click opening it
// and nothing answered from here — and the agents the person pinned, in pin order. Neither is drawn when it holds
// nobody.

import type { KeyboardEvent } from "react";
import { DEFAULT_OPEN_LENS, OPEN_LENS_KEY, openLensOf, type OpenLens } from "@/app/openLens";
import { actions } from "@/app/store";
import { usePref } from "@/lib/prefs";
import { Logo } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";
import { inboxAsk, inboxShape, opensWords, reasonWords, type Pinned, type Waiting } from "./sidebarAgents";
import type { Asked } from "./questions";
import { AgentLine, type LineProps } from "./AgentLines";
import { AgentShape } from "./marks";
import { folderOf, shortAge } from "./workspaces";
import type { Sharing } from "./useSharing";
import { t, tc } from "@/lib/i18n";

// NeedsYou is the inbox: a row per waiting agent — where and when, its mark with its reason in words (red for a
// note), and what it asks on a line of its own, a known command in code type — the machine named beside the workspace
// only when there is more than one machine to tell apart
export function NeedsYou({ waiting, questions, share, now, selected, several }: { waiting: Waiting[]; questions: Map<string, Asked>; share: Sharing; now: number; selected: string | null; several: boolean }) {
  const [openPref] = usePref<OpenLens>(OPEN_LENS_KEY, DEFAULT_OPEN_LENS);
  if (waiting.length === 0) return null;
  const opens = opensWords(openLensOf(openPref));
  return (
    <section className="sidebar-group needs-you" aria-label={t("Needs you")}>
      <div className="sidebar-group-head is-needs">
        <span>{t("Needs you")}</span>
        <span className="badge">{waiting.length}</span>
      </div>
      {waiting.map((w) => (
        <InboxRow key={w.key} waiting={w} asked={questions.get(w.key)} share={share} now={now} on={selected === w.key} opens={opens} several={several} />
      ))}
    </section>
  );
}

function InboxRow({ waiting: w, asked, share, now, on, opens, several }: { waiting: Waiting; asked: Asked | undefined; share: Sharing; now: number; on: boolean; opens: string; several: boolean }) {
  const hidden = share.sessionHidden(w.machine.id, w.session);
  const workspace = hidden ? share.folderName(w.machine.id, folderOf(w.session), w.session.name) : w.session.name;
  const machine = share.machineLabel(w.machine);
  const say = inboxAsk(w.pane, asked, hidden);
  const reasonText = reasonWords(say.reason);
  const head = hidden ? "" : share.redact(say.head);
  const ask = hidden ? say.ask : share.redact(say.ask);
  const age = shortAge(w.since, now);
  const agent = VENDOR_NAME[w.pane.agent] ?? w.pane.agent;
  const shape = inboxShape(w.pane);
  const open = () => actions.openPane(w.machine.id, w.pane.id);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open();
  };
  const why = head ? `${reasonText} · ${head}` : reasonText;
  const label = [reasonText, head, agent, workspace, machine, age, ask].filter(Boolean).join(" · ");
  return (
    <div className={`inbox-row${on ? " on" : ""}${shape === "note" ? " is-note" : ""}`} role="button" tabIndex={0} onClick={open} onKeyDown={onKey} aria-label={label} title={`${workspace} · ${machine}\n${why}: ${ask}\n${opens}`}>
      <Logo agent={w.pane.agent} />
      <span className="inbox-text">
        <span className="inbox-where">
          <span className="inbox-workspace">{workspace}</span>
          {several && <span className="inbox-machine">{machine}</span>}
          <span className="ws-age">{age}</span>
        </span>
        <span className="inbox-why">
          <AgentShape shape={shape} step={0} compact />
          <span className="inbox-reason">{reasonText}</span>
          {head && <span className="inbox-head">{head}</span>}
        </span>
        {say.code ? <code className="inbox-ask is-command">{ask}</code> : <span className="inbox-ask">{ask}</span>}
      </span>
    </div>
  );
}

// PinnedAgents is the pinned group: each agent's line, its workspace and machine quietly after its title
export function PinnedAgents({ pinned, share, ...props }: Omit<LineProps, "machine" | "hidden" | "where" | "selectedPane"> & { pinned: Pinned[]; share: Sharing; selected: string | null }) {
  if (pinned.length === 0) return null;
  const { selected, ...line } = props;
  return (
    <section className="sidebar-group pinned" aria-label={tc("sidebar", "Pinned")}>
      <div className="sidebar-group-head">
        <span>{tc("sidebar", "Pinned")}</span>
        <span className="badge quiet">{pinned.length}</span>
      </div>
      <div className="ws-agents">
        {pinned.map(({ key, machine, row }) => {
          const hidden = share.sessionHidden(machine.id, row.session);
          const workspace = hidden ? share.folderName(machine.id, folderOf(row.session), row.session.name) : row.session.name;
          return (
            <AgentLine
              key={key}
              row={row}
              machine={machine}
              hidden={hidden}
              where={`${workspace} · ${share.machineLabel(machine)}`}
              selectedPane={selected === key ? row.pane.id : null}
              {...line}
            />
          );
        })}
      </div>
    </section>
  );
}
