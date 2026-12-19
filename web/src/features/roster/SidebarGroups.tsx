// The two groups over the machines, after Orchi's and munza's sidebars: "Needs you" — every agent waiting on the person,
// the oldest wait first, each with its reason in words, what it asks (read off its screen) or the watchdog's note, a
// click opening it and nothing answered from here — and the agents the person pinned, in pin order. Neither is drawn
// when it holds nobody.

import type { KeyboardEvent } from "react";
import { DEFAULT_OPEN_LENS, OPEN_LENS_KEY, openLensOf, type OpenLens } from "@/app/openLens";
import { actions } from "@/app/store";
import { usePref } from "@/lib/prefs";
import { Logo } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";
import { askWords, inboxShape, opensWords, reasonOf, reasonWords, type Pinned, type Waiting } from "./sidebarAgents";
import type { Asked } from "./questions";
import { AgentLine, type LineProps } from "./AgentLines";
import { AgentShape } from "./marks";
import { folderOf, shortAge } from "./workspaces";
import type { Sharing } from "./useSharing";
import { t, tc } from "@/lib/i18n";

// NeedsYou is the inbox: a row per waiting agent, its reason and ask amber (red for a note) and wrapped to two lines,
// each row wearing its agent's mark
export function NeedsYou({ waiting, questions, share, now, selected }: { waiting: Waiting[]; questions: Map<string, Asked>; share: Sharing; now: number; selected: string | null }) {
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
        <InboxRow key={w.key} waiting={w} asked={questions.get(w.key)} share={share} now={now} on={selected === w.key} opens={opens} />
      ))}
    </section>
  );
}

function InboxRow({ waiting: w, asked, share, now, on, opens }: { waiting: Waiting; asked: Asked | undefined; share: Sharing; now: number; on: boolean; opens: string }) {
  const hidden = share.sessionHidden(w.machine.id, w.session);
  const workspace = hidden ? share.folderName(w.machine.id, folderOf(w.session), w.session.name) : w.session.name;
  const machine = share.machineLabel(w.machine);
  const read = hidden ? undefined : asked;
  const reason = hidden ? "unknown" : reasonOf(w.pane, read?.kind);
  const reasonText = reasonWords(reason);
  const ask = hidden ? t("waiting for your answer") : share.redact(askWords(w.pane, read?.line));
  const agent = VENDOR_NAME[w.pane.agent] ?? w.pane.agent;
  const shape = inboxShape(w.pane);
  const open = () => actions.openPane(w.machine.id, w.pane.id);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open();
  };
  const label = [reasonText, agent, workspace, machine, shortAge(w.since, now), ask].filter(Boolean).join(" · ");
  return (
    <div className={`inbox-row${on ? " on" : ""}${shape === "note" ? " is-note" : ""}`} role="button" tabIndex={0} onClick={open} onKeyDown={onKey} aria-label={label} title={`${workspace} · ${machine}\n${reasonText}: ${ask}\n${opens}`}>
      <Logo agent={w.pane.agent} />
      <span className="inbox-text">
        <span className="inbox-where">
          <span className="inbox-workspace">{workspace}</span>
          <span className="inbox-machine">{machine}</span>
        </span>
        <span className="inbox-ask"><span className="inbox-reason">{reasonText}</span> {ask}</span>
      </span>
      <AgentShape shape={shape} step={0} compact />
      <span className="ws-age">{shortAge(w.since, now)}</span>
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
