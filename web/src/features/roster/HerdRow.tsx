// One row of the herd: the agent's tile (its vendor's mark, a terminal for a shell), its title, its state in a word with
// where it is, one fact at the right edge, and — while it asks — the command it asks about on a line of its own, whose
// room is kept from the moment the agent is blocked. A press opens the agent; the pin and the ⋯ menu wait under the datum
// until the pointer, the focus or a finger asks for them. Nothing here changes a row's height when a value changes.

import type { KeyboardEvent, MouseEvent } from "react";
import { actions } from "@/app/store";
import { asleepLineTip, asleepTip } from "@/features/sleep/sleep";
import { Icon, Logo, Menu, Tip, type MenuItem } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";
import { t } from "@/lib/i18n";
import type { LimitWindow } from "./api";
import { datumOf, folderNameOf, type HerdRow as Row } from "./herd";
import { AgentShape, CacheMark } from "./marks";
import type { Asked } from "./questions";
import { displayOf, rowLabel, stateWords, type RadarPrefs } from "./radar";
import { inboxAsk, reasonOf, reasonWords } from "./sidebarAgents";
import type { Sharing } from "./useSharing";
import { workspaceMenuItems } from "./WorkspaceMenu";

export type RowShared = {
  prefs: RadarPrefs;
  share: Sharing;
  step: number; // the spinner's frame
  now: number;
  selected: string | null; // agentKey of the pane on screen
  several: boolean; // the roster holds more than one machine: the machine is named where a reader could not tell
  byProject: boolean; // under a project's head: the branch is the place, the project is the head
  editable: boolean;
  jiraSite?: string;
  onPin?: (key: string) => void; // none for a viewer, whose pins would not follow it anywhere
};

const keep = (e: MouseEvent) => e.stopPropagation();

// stateWord is the state in one word, beside its mark: why a row waits, else what the agent is doing
function stateWord(row: Row, asked: Asked | undefined): string {
  const { session } = row;
  if (row.kind === "asleep") return t("Asleep");
  if (row.kind === "shell") return session.asleep ? t("Asleep") : t("Terminal");
  if (row.shape === "asking") return reasonWords(reasonOf(row.pane, asked?.kind));
  if (row.shape === "note") return row.pane.radar?.alert ? t("Stuck") : t("Plan limit");
  if (row.group === "working") return t("Working");
  if (row.group === "ready") return t("Done");
  return t("Idle");
}

export function HerdRow({ row, asked, windows, shared }: { row: Row; asked: Asked | undefined; windows: LimitWindow[]; shared: RowShared }) {
  const { machine, session, pane } = row;
  const { prefs, share, step, now, selected, several, byProject, editable, jiraSite, onPin } = shared;
  const hidden = share.sessionHidden(machine.id, session);
  const kind = pane.agent || pane.asleep?.agent || "";
  const vendor = kind ? (VENDOR_NAME[kind] ?? kind) : "";
  const title = hidden ? vendor || t("terminal") : row.kind === "asleep" ? pane.asleep?.title || vendor : row.kind === "shell" ? session.name : rowLabel(pane, row.tab, session.name, prefs);
  const project = hidden ? share.folderName(machine.id, session.folder || session.dir || "", session.name) : folderNameOf(session);
  const where = byProject ? (hidden ? "" : (session.branch ?? "")) : project;
  const word = stateWord(row, asked);
  const datum = datumOf(row, now, windows);
  const on = selected === row.key;
  const machineName = share.machineLabel(machine);
  const display = pane.agent ? displayOf(pane, prefs, now) : "idle";
  const open = () => actions.selectPane(machine.id, pane.id);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    open();
  };
  const asks = row.group === "needs" && (pane.radar?.state === "blocked" || !!pane.radar?.alert);
  const say = asks && !hidden ? inboxAsk(pane, asked, false) : null;
  const askWords = say && (pane.radar?.alert || asked) ? share.redact(say.ask) : "";
  const folder = session.dir || session.worktree?.checkout_path || pane.cwd || "";
  const stateLine = pane.agent ? stateWords(display, pane.radar?.last_active, now, pane.radar?.since) : "";
  const tip = hidden
    ? [title, word].filter(Boolean).join("\n")
    : row.kind === "asleep" && pane.asleep
      ? `${asleepLineTip(pane.asleep.agent, title, pane.asleep.at, !!pane.asleep.unseen)}\n${session.name}`
      : row.kind === "shell" && session.asleep
        ? `${session.name}\n${asleepTip(session.asleep.agents)}`
      : [title, `${session.name}${session.branch ? ` · ${session.branch}` : ""}`, [kind, pane.radar?.alert || stateLine].filter(Boolean).join(" · "), several ? machineName : "", folder].filter(Boolean).join("\n");
  const label = [title, word, where, several ? machineName : "", datum.label].filter(Boolean).join(" · ");
  const items = (): MenuItem[] => workspaceMenuItems(machine, session, { name: hidden ? share.folderName(machine.id, session.folder || session.dir || "", session.name) : "", masked: hidden }, jiraSite);
  return (
    <div
      className={`herd-row is-${row.group} shape-${row.shape}${on ? " on" : ""}${row.pinned ? " is-pinned" : ""}${row.kind === "asleep" || row.shape === "asleep" ? " is-asleep" : ""}`}
      role="button"
      tabIndex={0}
      data-pane={pane.id}
      aria-current={on ? "true" : undefined}
      aria-label={label}
      title={tip}
      onClick={open}
      onKeyDown={onKey}
    >
      <span className="herd-tile" aria-hidden="true">
        {kind ? <Logo agent={kind} /> : <Icon name="terminal" size={14} />}
      </span>
      <span className="herd-words">
        <span className="herd-title">{title}</span>
        <span className="herd-state">
          <AgentShape shape={row.shape} step={step} compact unseen={row.pane.asleep?.unseen} />
          <span className="herd-state-word">{word}</span>
          {where && <span className="herd-where">· {where}</span>}
          {several && !byProject && <span className="herd-machine">· {machineName}</span>}
          {prefs.cacheCountdown && pane.agent && row.group !== "working" && <CacheMark pane={pane} now={now} />}
        </span>
        {asks && (askWords ? say?.code ? <code className="herd-ask is-command">{askWords}</code> : <span className="herd-ask">{askWords}</span> : <span className="herd-ask is-reserved" aria-hidden="true" />)}
      </span>
      <span className="herd-side">
        <span className="herd-datum" aria-hidden="true">
          {datum.text}
        </span>
        <span className="herd-actions">
          {onPin && row.kind !== "shell" && <PinButton pinned={row.pinned} onPin={() => onPin(row.key)} />}
          {editable && (
            <Menu
              label={t("Workspace actions")}
              tip={t("Workspace actions")}
              items={items}
              trigger={
                <button type="button" className="icon-btn sm herd-menu" aria-label={t("Workspace actions")} onClick={keep}>
                  <Icon name="more" size={14} />
                </button>
              }
            />
          )}
        </span>
      </span>
    </div>
  );
}

// PinButton pins the agent to the top of its group, or unpins it
function PinButton({ pinned, onPin }: { pinned: boolean; onPin: () => void }) {
  const what = pinned ? t("Unpin this agent") : t("Pin this agent to the top");
  return (
    <Tip text={what}>
      <button
        type="button"
        className={`icon-btn sm agent-pin${pinned ? " on" : ""}`}
        aria-label={what}
        aria-pressed={pinned}
        onClick={(e) => {
          keep(e);
          onPin();
        }}
      >
        <Icon name={pinned ? "pin-off" : "pin"} size={12} />
      </button>
    </Tip>
  );
}
