// Chat is the chat lens: the transcript from Claude Code's own session file, read server-side and polled
// at the pane's pace; sending types into the live pane; text selected in an answer can be quoted into the reply.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { actions, app } from "@/app/store";
import { useAgentTargets } from "@/features/agents/useAgentTargets";
import SendToAgent from "@/features/agents/SendToAgent";
import type { OpenFile } from "@/features/files/target";
import { act } from "@/app/act";
import { createTab, sendKeys, submitPrompt, type PaneUsage } from "@/features/roster/api";
import { useSharing } from "@/features/roster/useSharing";
import { copyText } from "@/lib/host";
import { usePref } from "@/lib/prefs";
import { errMsg } from "@/lib/text";
import { whenShort } from "@/lib/time";
import { Empty, Icon, Notice, Select, useTimedNotice } from "@/ui";
import type { Subagent, Turn } from "./api";
import Composer from "./Composer";
import { DeniedNotice } from "./DeniedNotice";
import { ChatStatus } from "./ChatStatus";
import { ShellsLine } from "./ShellsLine";
import { shellsOf } from "./shells";
import { ALL_REVEALED, anchorsItself, hiddenCount, idle, nextReveal } from "./mount";
import { isPinned, pinKey, pinOf, togglePin, type Pin } from "./pins";
import { PlanBar } from "./PlanBar";
import { promptedAt, type LiveRead } from "./progress";
import { ProgressLine } from "./ProgressLine";
import { PromptsList } from "./PromptsList";
import { QuestionCard } from "./QuestionCard";
import { quoteText } from "./quote";
import { revealTurn } from "./reveal";
import { Ribbon } from "./ActivityRibbon";
import { TimelineBar } from "./TimelineBar";
import { turnLink } from "./turnLink";
import { TurnView } from "./TurnView";
import { useChat } from "./useChat";
import { useFind } from "./useFind";
import { useFollowBottom } from "./useFollowBottom";
import { useQuote } from "./useQuote";
import { useScreenRead } from "./useScreenRead";
import { useUndoTurns } from "./useUndoTurns";
import { t } from "@/lib/i18n";

export default function Chat({ machineId, paneId, status, origin, dir, usage, workspaceId, agent, active = true, subagent, session, viewOnly = false, focused = true, promptsIn = null, notice }: {
  machineId: string;
  paneId: string; // "" shows a transcript on its own (a search jump), read-only
  status: string;
  origin: string; // "workspace on machine", named in a forwarded message
  dir: string;
  usage?: PaneUsage;
  workspaceId?: string; // with agent: an older session picked here can be resumed in a new tab of this workspace
  agent?: string;
  active?: boolean; // the lens on screen; a hidden one keeps its state and waits
  focused?: boolean; // in the split view, the side the find bar serves; the terminal beside it has the bar otherwise
  subagent?: string; // with no pane: one subagent's own conversation, read-only
  session?: string; // with no pane: the session to show when no jump names it (the viewer)
  viewOnly?: boolean; // a viewer link signed the page in: the conversation shows, nothing is typed
  promptsIn?: HTMLElement | null; // the inspector's slot the prompts list is drawn into; null while it shows something else or is closed
  notice?: ReactNode; // a word over the composer from elsewhere on the page: a plan limit the agent stopped on
}) {
  const readOnly = !paneId;
  const agents = useAgentTargets();
  const share = useSharing(); // the notice names a hidden folder's workspace by its neutral name
  // the jump names its pane ("" = the viewer): this chat takes it only when it is that pane's
  const anyJump = app.use((s) => s.jump);
  const jump = anyJump && anyJump.machineId === machineId && anyJump.paneId === paneId ? anyJump : null;
  const onOpenFile = useCallback<OpenFile>((target) => actions.openFile(machineId, paneId, target, dir), [machineId, paneId, dir]);
  const [forward, setForward] = useState<string | null>(null);
  const onForward = useCallback((text: string) => setForward(`From ${origin}:\n\n${text}`), [origin]);
  const others = agents.some((a) => a.machineId !== machineId || a.paneId !== paneId);
  const [forwarded, showForwarded, clearForwarded] = useTimedNotice(4000);
  const [sessionId, setSessionId] = useState<string | null>(jump?.session ?? session ?? null);
  const live = useRef<string | undefined>(undefined); // the pane's own session, noted while it is the one shown
  // the session picked here is the one the export (in the tab strip, the palette) saves; the pane's live one is null
  useEffect(() => {
    if (readOnly) return;
    actions.showChatSession(sessionId);
    return () => actions.showChatSession(null);
  }, [sessionId, readOnly]);
  const [actionError, setActionError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const busy = status === "run" || status === "input";

  // the transcript, at the pane's pace: two seconds while the agent works or asks, ten otherwise
  const { data: chat, error: fetchError, fresh } = useChat({ machineId, paneId, sessionId, dir, every: busy ? 2000 : 10000, active, subagent });
  // the pane's own session id goes to the store, so the Pins list can tell its pins from an older session's
  useEffect(() => {
    if (readOnly || sessionId !== null || !chat?.session_id) return;
    actions.setChatLive(chat.session_id);
  }, [readOnly, sessionId, chat?.session_id]);
  useEffect(() => () => actions.setChatLive(null), []);

  // a long conversation mounts from its end: the last turns at once, the earlier ones in idle slices; the find bar and a
  // jump to an earlier turn want them all at once. `revealed` belongs to one session, so a switch starts over.
  const turns = chat?.turns ?? [];
  // the pane's own live conversation as it stands, for a lost composer send's transcript check: only while the chat
  // shows the pane's live session, the body is fresh for these inputs and the conversation is its own (never the
  // folder's newest fallback)
  const liveAtSendRef = useRef<{ session: string; turns: Turn[] } | null>(null);
  liveAtSendRef.current = !readOnly && sessionId === null && fresh && chat?.own && chat.session_id ? { session: chat.session_id, turns } : null;
  const liveAtSend = useCallback(() => liveAtSendRef.current, []);
  // the shells the agent started in the background, as the turns shown tell of them
  const shells = useMemo(() => shellsOf(chat?.turns ?? []), [chat?.turns]);
  const loaded = chat?.session_id; // the file on screen, which the revealed count belongs to
  const [reveal, setReveal] = useState<{ session?: string; n: number }>({ n: 0 });
  const revealed = reveal.session === loaded ? reveal.n : 0;
  const hidden = hiddenCount(turns.length, revealed);
  const revealAll = useCallback(() => setReveal({ session: loaded, n: ALL_REVEALED }), [loaded]);
  const anchor = useRef<{ height: number; top: number } | null>(null); // the log's measure before a slice, for a browser without scroll anchoring
  useEffect(() => {
    const log = logRef.current;
    if (hidden === 0 || !active || !log) return;
    return idle(log.ownerDocument.defaultView ?? window, () => {
      anchor.current = { height: log.scrollHeight, top: log.scrollTop };
      setReveal((r) => ({ session: loaded, n: nextReveal(turns.length, r.session === loaded ? r.n : 0) }));
    });
  }, [hidden, active, loaded, turns.length]);
  useLayoutEffect(() => {
    const log = logRef.current;
    const was = anchor.current;
    anchor.current = null;
    if (!log || !was || anchorsItself()) return;
    log.scrollTop = was.top + (log.scrollHeight - was.height);
  }, [hidden]);
  const finding = app.use((s) => s.find !== null);
  useEffect(() => {
    if (finding && hidden > 0) revealAll();
  }, [finding, hidden, revealAll]);
  useFind(logRef, { active: active && focused, chat, mounted: hidden === 0 });
  const follow = useFollowBottom(logRef, { active, chat, startAtBottom: !jump?.turn, mounted: hidden });
  // a quote of a selected piece of an answer, handed to the composer; the selection let go once it is there
  const [quote, setQuote] = useState<{ text: string; n: number } | undefined>(undefined);
  const onQuote = useCallback((selected: string) => {
    const text = quoteText(selected);
    if (!text) return;
    setQuote((was) => ({ text, n: (was?.n ?? 0) + 1 }));
    logRef.current?.ownerDocument.getSelection()?.removeAllRanges();
  }, []);
  const quotePop = useQuote(logRef, !readOnly && !viewOnly && active && focused, onQuote);
  const undo = useUndoTurns({ machineId, paneId, dir, turns, status, enabled: active && !readOnly && !viewOnly });
  // the pane's screen, read for Claude Code's permission mode and, while it works, its spinner: one read for both
  const working = status === "run";
  const claude = agent === "claude" && !readOnly;
  const screen = useScreenRead(machineId, paneId, { enabled: active && claude, working });
  const since = useMemo(() => promptedAt(turns), [turns]);
  const underWay = useMemo<LiveRead | null>(() => (working ? { progress: claude ? screen.read?.progress : undefined, readAt: screen.read?.at ?? 0, since } : null), [working, claude, screen.read, since]);

  // a search hit: scroll to its turn once that session is on screen, or say it is older than the loaded tail
  const pendingTurn = useRef<string | null>(jump?.turn ?? null);
  const [jumpMiss, setJumpMiss] = useState(false);
  const shownSession = useRef<string | undefined>(undefined);
  shownSession.current = chat?.session_id;
  // a subagent's own conversation opens in the transcript viewer, read-only, under this conversation's session
  const onOpenSubagent = useCallback(
    (s: Subagent) => actions.openViewer({ machine: machineId, dir, session: shownSession.current ?? "", subagent: { id: s.id, description: s.description || s.kind || s.id } }),
    [machineId, dir],
  );
  // a link to a turn of a pane's conversation: the address with the pane, the session shown and the turn's first record
  const onLink = useCallback(
    (turn: Turn) => {
      const id = turn.ids?.[0];
      if (!id) return;
      void copyText(turnLink(location.origin, { machineId, paneId, session: shownSession.current ?? "", turn: id })).then((ok) =>
        actions.notify(ok ? t("Link copied") : t("The link could not be copied"), { brief: true, error: !ok }),
      );
    },
    [machineId, paneId],
  );
  // the pins of this folder's conversations: a bookmark on a turn of the session shown, kept per folder so it outlives a compaction
  const [pins, setPins] = usePref<Pin[]>(pinKey(machineId, dir), []);
  const pinnedIds = useMemo(() => new Set(pins.map((p) => p.turn)), [pins]);
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const onPin = useCallback(
    (turn: Turn) => {
      const pin = pinOf(turn, shownSession.current ?? "");
      if (!pin) return;
      const was = isPinned(pinsRef.current, pin.turn);
      setPins((prev) => togglePin(prev, pin));
      actions.notify(was ? t("Unpinned") : t("Pinned — Pins… in the View menu lists it"), { brief: true });
    },
    [setPins],
  );
  useEffect(() => {
    if (!jump) return;
    pendingTurn.current = jump.turn || null;
    follow.stick.current = !jump.turn;
    setJumpMiss(false);
    // the session on screen is not refetched: the query blanks the log first; a jump naming no session takes the one shown
    if (jump.session && shownSession.current !== jump.session) setSessionId(jump.session);
  }, [jump]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = pendingTurn.current;
    const log = logRef.current;
    if (!id || !log || !chat || !jump || (jump.session && chat.session_id !== jump.session)) return;
    const el = log.querySelector(`[data-ids~="${CSS.escape(id)}"]`);
    if (!el && hidden > 0 && turns.some((t) => t.ids?.includes(id))) {
      revealAll(); // the turn is loaded but not mounted yet: this effect runs again once it is
      return;
    }
    pendingTurn.current = null;
    actions.clearJump();
    if (!el) {
      setJumpMiss(true);
      follow.stick.current = true;
      return;
    }
    follow.stick.current = false;
    revealTurn(log, el);
    // remove, reflow, add: the CSS animation restarts when the class is still there from a previous jump
    el.classList.remove("turn-hit");
    void (el as HTMLElement).offsetWidth;
    el.classList.add("turn-hit");
    setTimeout(() => el.classList.remove("turn-hit"), 2600);
  }, [chat, jump, hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  // a jump into a session the lens cannot open (a pin whose file is gone): said once, the conversation shown stays
  useEffect(() => {
    if (!jump || !fetchError || !pendingTurn.current || (chat && chat.session_id === jump.session)) return;
    pendingTurn.current = null;
    actions.clearJump();
    actions.notify(t("That turn's conversation could not be opened: {error}", { error: fetchError }), { error: true });
    if (!readOnly) setSessionId(null);
  }, [fetchError, jump, chat, readOnly]);

  const sessions = chat?.sessions ?? [];
  if (sessionId === null && chat?.session_id) live.current = chat.session_id;
  const older = sessionId !== null && sessionId !== live.current ? sessionId : null;
  const resume = () => {
    if (!older || !workspaceId || !agent) return;
    void act(createTab({ machine: machineId, workspace: workspaceId, name: "", agent, resume: older }).then((created) => actions.selectPane(machineId, created.pane)));
  };
  const keys = (ks: string[]) =>
    sendKeys(machineId, paneId, ks).then(
      () => true,
      (e) => {
        setActionError(errMsg(e));
        return false;
      },
    );
  const context = usage && usage.window > 0 ? usage.context / usage.window : 0;
  const error = actionError ?? (fetchError || null);

  return (
    <div className="chat">
      {sessions.length > 1 && (
        <div className="chat-session-row">
          <Select
            className="chat-session-pick"
            value={sessionId ?? chat?.session_id ?? ""}
            onChange={setSessionId}
            options={sessions.map((s) => ({ value: s.id, label: s.title || s.id.slice(0, 8), hint: whenShort(s.mod_time) }))}
          />
          {older && workspaceId && agent && !viewOnly && (
            <button type="button" className="btn sm" title={t("A new tab in this workspace, the agent started on this conversation")} onClick={resume}>
              <Icon name="corner-down-left" size={12} /> {t("Resume in a new tab")}
            </button>
          )}
        </div>
      )}
      <TimelineBar turns={turns} machineId={machineId} paneId={paneId} session={chat?.session_id} />
      {!readOnly && !older && chat?.session_id && (
        <Ribbon turns={turns} status={status} dir={dir} unread={t("Before the compaction: this file goes on from a summary of the one before")} onJump={(turn) => actions.jumpTo(machineId, paneId, chat.session_id ?? "", turn)} className="chat-ribbon" />
      )}
      <PlanBar plan={chat?.plan} />
      <div className="chat-main">
        <div className="chat-log" ref={logRef} onScroll={follow.onScroll}>
          {turns.length === 0 && chat === null && <div className="empty chat-empty">{t("Loading…")}</div>}
          {turns.length === 0 && chat !== null && readOnly && <Empty icon="message" title={t("This transcript is empty.")} />}
          {turns.length === 0 && chat !== null && !readOnly && busy && (
            <div className="empty chat-empty">{t("The agent is working: its first words will show here.")}</div>
          )}
          {turns.length === 0 && chat !== null && !readOnly && !busy && (
            <Empty
              icon="message"
              title={t("No transcript for this pane's folder yet.")}
              hint={t("The agent has written nothing here so far. Its terminal shows what it is doing.")}
              action={
                <button type="button" className="btn sm" onClick={() => actions.setLens("terminal")}>
                  <Icon name="terminal" size={14} /> {t("Show the terminal")}
                </button>
              }
            />
          )}
          {turns.slice(hidden).map((t, i) => (
            <TurnView
              key={t.ids?.[0] || hidden + i}
              turn={t}
              machineId={machineId}
              onOpenFile={onOpenFile}
              onForward={others ? onForward : undefined}
              onLink={readOnly ? undefined : onLink}
              onPin={readOnly ? undefined : onPin}
              pinned={!!t.ids?.[0] && pinnedIds.has(t.ids[0])}
              subagents={chat?.subagents}
              onOpenSubagent={onOpenSubagent}
              shells={shells}
              diffs
              undo={t.ids?.[0] ? undo.byAnswer.get(t.ids[0]) : undefined}
              onUndo={undo.onUndo}
              live={working && hidden + i === turns.length - 1}
              finding={finding}
            />
          ))}
        </div>
      </div>
      {promptsIn && active && createPortal(<PromptsList turns={turns} loading={chat === null} live={underWay} usage={usage} machineId={machineId} paneId={paneId} session={chat?.session_id} dir={dir} onOpenFile={onOpenFile} />, promptsIn)}
      {!readOnly && !viewOnly && status === "input" && (
        <Notice tone="warn" icon="alert-triangle" className="chat-notice">
          <QuestionCard machineId={machineId} paneId={paneId} active={active} onKeys={keys}>
            {t("The agent is waiting for an answer — check the terminal, or:")}
          </QuestionCard>
        </Notice>
      )}
      {!readOnly && notice}
      {!readOnly && <DeniedNotice machineId={machineId} session={chat?.session_id ?? ""} denied={chat?.denied} onTerminal={() => actions.setLens("terminal")} />}
      {error && (
        <Notice tone="error" className="chat-notice" onDismiss={() => setActionError(null)}>
          {error}
        </Notice>
      )}
      {!readOnly && !viewOnly && context >= 0.8 && status !== "run" && (
        <Notice
          tone="warn"
          icon="chart"
          className={`chat-notice${context >= 0.9 ? " is-red" : ""}`}
          action={
            <button type="button" className="linkish" onClick={() => void submitPrompt(machineId, paneId, "/compact").catch((e) => setActionError(errMsg(e)))}>
              {t("Compact now")}
            </button>
          }
        >
          {t("Context {pct}% full — Claude Code compacts on its own near the edge; compacting now keeps the summary yours to steer.", { pct: Math.round(100 * context) })}
        </Notice>
      )}
      {jumpMiss && (
        <Notice tone="info" className="chat-notice" onDismiss={() => setJumpMiss(false)}>
          {t("That turn is older than the loaded part of this transcript (the last 16 MB).")}
        </Notice>
      )}
      {quotePop && (
        <button
          type="button"
          className="btn sm quote-pop"
          style={{ right: Math.max(8, document.documentElement.clientWidth - quotePop.x), top: Math.max(8, quotePop.y - 34) }}
          title={t("Quote it in your reply (Q)")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onQuote(quotePop.text)}
        >
          <Icon name="message" size={12} /> {t("Quote")}
        </button>
      )}
      {!readOnly && !older && <ShellsLine shells={shells} onOpen={viewOnly ? undefined : (shell) => onOpenFile({ path: shell.output, prefer: "file" })} />}
      {!readOnly && <ChatStatus status={status} verb={underWay?.progress?.verb} />}
      {underWay && <ProgressLine live={underWay} />}
      {!readOnly && !viewOnly && <Composer machineId={machineId} paneId={paneId} working={working} dir={dir} agent={agent} quote={quote} screen={claude ? { mode: screen.read?.mode, reread: screen.reload } : undefined} liveAtSend={liveAtSend} shownSession={chat?.session_id} active={active} />}
      {!readOnly && viewOnly && <div className="chat-viewonly">{t("Viewing only")}</div>}
      {forwarded && (
        <Notice tone="success" icon="check" className="chat-notice" onDismiss={clearForwarded}>
          {forwarded}
        </Notice>
      )}
      {forward !== null && (
        <SendToAgent
          title={t("Forward to another agent")}
          text={forward}
          agents={agents}
          currentPane={{ machineId, paneId }}
          exclude={{ machineId, paneId }}
          rememberKey={`forward:${machineId}|${paneId}`}
          onClose={() => setForward(null)}
          onSend={async (target, text) => {
            await submitPrompt(target.machineId, target.paneId, text);
            setForward(null);
            const workspace = share.folderName(target.machineId, target.folder ?? "", target.sessionName);
            showForwarded(t("Forwarded to {agent} in {workspace}.", { agent: target.agent, workspace }));
          }}
        />
      )}
    </div>
  );
}
