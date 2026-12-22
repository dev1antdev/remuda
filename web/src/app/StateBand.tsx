// The state band: the one place an agent's decision stands, over the tab strip, on every lens. An asking agent's
// choices are buttons here (one answerQuestion each, as the chat's card did), a plan limit offers the person's own
// booking, a note offers the terminal, a finish its pull request and its changes. Nothing is pressed by itself and no
// key is typed into a pane that is not asking. Alt+A focuses the region (never a button); inside it a digit presses
// that option and Esc sends the dialog's Esc.

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { answerQuestion, fetchQuestion } from "@/features/chat/api";
import { PromptKeys } from "@/features/chat/PromptKeys";
import { speakerName } from "@/features/chat/turnHead";
import { useKeys } from "@/features/chat/useKeys";
import { panelOpener } from "@/features/roster/prMenu";
import { AgentShape } from "@/features/roster/marks";
import { useRoster } from "@/features/roster/useRoster";
import { useSharing } from "@/features/roster/useSharing";
import { bookContinue, cancelContinue } from "@/features/usage/api";
import { machineWindows } from "@/features/usage/limits";
import { useLive, useLiveConnected, watchPane } from "@/lib/live";
import { isMac } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { t } from "@/lib/i18n";
import { act } from "./act";
import { bandOf, readsDialog, type BandAction } from "./band";
import { bandKeyAsked, digitOption } from "./bandKey";
import { folderOf, type Located } from "./current";
import { actions, app } from "./store";

export default function StateBand({ current, lens }: { current: Located; lens: string }) {
  const { machine, pane } = current;
  const { viewOnly } = useRoster();
  const share = useSharing();
  const hidden = share.sessionHidden(machine.id, current.session);
  const reads = readsDialog(pane, hidden);
  const connected = useLiveConnected();
  const { data, reload } = useQuery(() => fetchQuestion(machine.id, pane.id), [machine.id, pane.id], { every: connected ? 10000 : 2000, enabled: reads, keep: true });
  useEffect(() => {
    if (!reads) return;
    return watchPane(machine.id, pane.id);
  }, [reads, machine.id, pane.id]);
  useLive("chat", (event) => {
    if (reads && event.machine === machine.id && event.pane === pane.id) reload();
  });
  const question = reads ? data : undefined;
  const [sending, setSending] = useState(false);
  const { keys, error, clear } = useKeys(machine.id, pane.id);
  const folder = folderOf(current);
  const band = bandOf({
    pane,
    session: current.session,
    speaker: speakerName(pane.agent),
    question,
    windows: machineWindows(machine, Date.now()),
    hidden,
    viewOnly,
    lens,
    canOpenPR: !!pane.pr && !!panelOpener(machine.id, pane.id, pane.pr, folder),
    now: Date.now(),
  });
  const region = useRef<HTMLElement>(null);
  const asking = band?.asking ?? false;
  useEffect(() => {
    if (!band) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const press = { code: e.code, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, target: e.target as Element | null };
      if (!bandKeyAsked(press, !!app.get().dialog, isMac, asking)) return;
      e.preventDefault();
      e.stopPropagation();
      region.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [!band, asking]);
  if (!band) return null;

  const choose = async (index: number, label: string) => {
    if (!question || sending) return;
    setSending(true);
    clear();
    try {
      // one request: the server re-reads the dialog, checks its key and the choice's words, and presses the keys under the
      // pane's lock — a dialog replaced since the band read it is a 409, never keys into whatever came next
      await answerQuestion(machine.id, pane.id, index, label, question.key);
    } catch {
      // stale: another device answered it, or the agent moved on; the read below shows what is there now
    } finally {
      setSending(false);
      setTimeout(reload, 600);
    }
  };
  const run = (action: BandAction) => {
    if (action.id === "option") void choose(action.index, action.label);
    else if (action.id === "esc") void keys(["esc"]);
    else if (action.id === "terminal") actions.setLens("terminal");
    else if (action.id === "review") actions.setLens("changes");
    else if (action.id === "continue") void act(bookContinue(machine.id, pane.id, action.reset));
    else if (action.id === "calloff") void act(cancelContinue(machine.id, pane.id));
    else if (action.id === "pr" && pane.pr) panelOpener(machine.id, pane.id, pane.pr, folder)?.();
  };
  // inside the focused region alone: a digit presses the option the dialog numbers so, Esc sends the dialog's Esc; Enter and
  // Space do nothing here, and a digit typed on a button, a field or the terminal is never taken
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !band.asking) return;
    if (e.key === "Escape") {
      e.preventDefault();
      void keys(["esc"]);
      return;
    }
    const n = digitOption(e.code);
    const option = n ? band.actions.find((a): a is Extract<BandAction, { id: "option" }> => a.id === "option" && a.n === n) : undefined;
    if (!option) return;
    e.preventDefault();
    run(option);
  };
  const shape = band.kind === "ask" ? "asking" : band.kind === "done" ? "done" : "note";
  return (
    <section ref={region} className={`band is-${band.tone}`} role="region" aria-label={band.label} tabIndex={-1} onKeyDown={onKeyDown} data-band={band.kind}>
      <AgentShape shape={shape} step={0} compact />
      <div className="band-words">
        <div className="band-title">{band.title}</div>
        {(band.command || band.detail) && (
          <div className="band-detail">
            {band.command && <code className="band-command">{band.command}</code>}
            {band.detail && <span className="band-why">{band.detail}</span>}
          </div>
        )}
        {error && <div className="band-error">{error}</div>}
      </div>
      {(band.actions.length > 0 || band.keys) && (
        <div className="band-actions">
          {band.actions.map((action) => (
            <button key={action.id === "option" ? `option-${action.n}` : action.id} type="button" className={`btn${action.id === "option" && action.primary ? " primary" : action.id === "review" || action.id === "continue" ? " primary" : ""}`} disabled={sending && action.id === "option"} onClick={() => run(action)}>
              {actionWords(action)}
            </button>
          ))}
          {band.keys && <PromptKeys onKeys={(list) => void keys(list)} />}
        </div>
      )}
    </section>
  );
}

function actionWords(action: BandAction): string {
  switch (action.id) {
    case "option":
      return action.label;
    case "esc":
      return t("Esc");
    case "terminal":
      return t("Open the terminal");
    case "continue":
      return t("Continue after the reset");
    case "calloff":
      return t("Call it off");
    case "pr":
      return t("Open {pr}", { pr: action.label });
    case "review":
      return t("Review changes");
  }
}
