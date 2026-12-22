// The workspaces of a machine by the memory their terminals weigh, each with its heaviest process and its terminals, a
// click opening one, and Sleep or Wake beside a workspace: the load popup of the status bar and the folded section of a
// Fleet card read the same list.

import { useState } from "react";
import { actions } from "@/app/store";
import type { Machine, Session } from "@/features/roster/api";
import { useSharing } from "@/features/roster/useSharing";
import { askSleep, wake } from "@/features/sleep/flows";
import { canSleep } from "@/features/sleep/sleep";
import { t } from "@/lib/i18n";
import { Icon, Tip } from "@/ui";
import { cpuLevel, cpuWords, footWords, memLevel, memWords, paneToOpen, runtimeOf, terminalName, workspaceLine, type Usage, type WorkspaceLoad } from "./load";

// LoadList is the workspaces by memory, remuda-core's own at the foot, what the CPU share means: the status bar's popup
// and a Fleet card's folded section; head: the popup's title line
export function LoadList({ usage, machine, onPick, head = false }: { usage: Usage; machine: Machine; onPick: () => void; head?: boolean }) {
  const { sessionHidden, folderName } = useSharing();
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const byId = new Map(machine.sessions.map((s) => [s.id, s]));
  const nameOf = (ws: WorkspaceLoad) => {
    const session = byId.get(ws.id);
    if (!session) return t("remuda's own");
    return sessionHidden(machine.id, session) ? folderName(machine.id, session.folder || session.dir || "", session.name) : session.name;
  };
  const open = (paneId: string | undefined) => {
    if (!paneId) return;
    onPick();
    actions.openPane(machine.id, paneId);
  };
  return (
    <div className="load-list">
      {head && (
        <div className="load-head">
          <Icon name="activity" size={14} />
          <strong>{t("Load")}</strong>
          <span className="load-head-sum">{t("CPU {cpu} · {mem} of {total}", { cpu: usage.cpu_known ? cpuWords(usage.total.cpu) : "…", mem: memWords(usage.total.rss_kb), total: memWords(usage.mem_kb) })}</span>
        </div>
      )}
      {usage.workspaces.length === 0 && <div className="load-empty">{t("No terminal runs anything on this machine now.")}</div>}
      {usage.workspaces.map((ws) => {
        const session = byId.get(ws.id);
        const folded = unfolded !== ws.id;
        return (
          <div key={ws.id} className="load-ws">
            <div className="load-row">
              <Tip text={folded ? t("Show its terminals") : t("Hide its terminals")} side="left">
                <button type="button" className="icon-btn sm" aria-expanded={!folded} aria-label={folded ? t("Show its terminals") : t("Hide its terminals")} onClick={() => setUnfolded(folded ? ws.id : null)}>
                  <Icon name={folded ? "chevron-right" : "chevron-down"} size={12} />
                </button>
              </Tip>
              <button type="button" className="btn ghost sm load-ws-name" disabled={!session} onClick={() => open(session && paneToOpen(session))}>
                <span className="load-ws-title">{nameOf(ws)}</span>
                <span className="load-ws-line">{workspaceLine(ws)}</span>
              </button>
              <SleepSlot machineId={machine.id} session={session} name={nameOf(ws)} onPick={onPick} />
              <Numbers cpu={ws.cpu} kb={ws.rss_kb} known={usage.cpu_known} total={usage.mem_kb} />
            </div>
            {!folded &&
              ws.terminals.map((term) => (
                <div key={term.pane} className="load-row is-terminal">
                  <button type="button" className="btn ghost sm load-ws-name" onClick={() => open(term.pane)}>
                    <span className="load-ws-line">{terminalName(session, term)}</span>
                  </button>
                  <Numbers cpu={term.cpu} kb={term.rss_kb} known={usage.cpu_known} total={usage.mem_kb} />
                </div>
              ))}
          </div>
        );
      })}
      <div className="load-row is-core">
        <span className="load-ws-name">
          <span className="load-ws-title">remuda-core</span>
          <span className="load-ws-line">{t("the terminal runtime itself")}</span>
        </span>
        <Numbers cpu={runtimeOf(usage).cpu} kb={runtimeOf(usage).rss_kb} known={usage.cpu_known} total={usage.mem_kb} />
      </div>
      <div className="load-foot">{footWords(usage)}</div>
    </div>
  );
}

function Numbers({ cpu, kb, known, total }: { cpu: number; kb: number; known: boolean; total: number }) {
  const cpuTone = known ? cpuLevel(cpu) : "";
  const memTone = memLevel(kb, total);
  return (
    <span className="load-nums">
      <span className={cpuTone ? `is-${cpuTone}` : undefined}>{known ? cpuWords(cpu) : "…"}</span>
      <span className={memTone ? `is-${memTone}` : undefined}>{memWords(kb)}</span>
    </span>
  );
}

// SleepSlot is a workspace's Sleep… while its agents could be put to sleep, Wake while it sleeps, else its room kept
// empty so the numbers beside it never move
function SleepSlot({ machineId, session, name, onPick }: { machineId: string; session: Session | undefined; name: string; onPick: () => void }) {
  const named = `“${name}”`;
  if (session?.asleep) {
    const label = t("Wake {workspace}", { workspace: named });
    return (
      <Tip text={label} side="left">
        <button type="button" className="icon-btn sm load-sleep" aria-label={label} onClick={() => (onPick(), void wake(machineId, session))}>
          <Icon name="sun" size={12} />
        </button>
      </Tip>
    );
  }
  if (session && canSleep(session)) {
    const label = t("Sleep {workspace}…", { workspace: named });
    return (
      <Tip text={label} side="left">
        <button type="button" className="icon-btn sm load-sleep" aria-label={label} onClick={() => (onPick(), askSleep(machineId, session))}>
          <Icon name="moon" size={12} />
        </button>
      </Tip>
    );
  }
  return <span className="icon-btn sm load-sleep is-vacant" aria-hidden="true" />;
}
