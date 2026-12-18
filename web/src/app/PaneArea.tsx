// The pane area: the tab strip (at a desk its tools slot holds the lens's controls, Run, the lens switch, Files and
// the View menu; under 920 px only the lens's controls, Run and View), the four lenses of the pane on screen with the
// files rail beside them, or a transcript on its own. On the compact layout the tab strip is not drawn:
// the header's picker and tools menu stand for it and the find bar opens as a row of its own while it is on.
// A lens stays mounted once seen, scoped to the pane: it never mounts hidden, since a terminal opened
// unseen would attach at 80×24 and resize the shared pane. The split view (app/split.ts) shows the chat and the
// terminal side by side, the store's lens naming the focused side; the terminal is the same mounted lens either way.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { COMPACT_QUERY, NARROW_QUERY, useMedia } from "@/lib/media";
import { isMac, isTouch } from "@/lib/prefs";
import { basename } from "@/lib/text";
import { renameTab } from "@/features/roster/api";
import { NO_MACHINES, startOn } from "@/features/roster/server";
import { useRoster } from "@/features/roster/useRoster";
import { useSharing } from "@/features/roster/useSharing";
import { ChatTools } from "@/features/chat/ChatTools";
import { FindTool } from "@/features/chat/FindBar";
import TabStrip from "@/features/roster/TabStrip";
import RunButton from "@/features/roster/project/RunButton";
import Chat from "@/features/chat/Chat";
import { useChatWarmup } from "@/features/chat/useChatWarmup";
import FilesRail, { FilesToggle } from "./FilesRail";
import Review from "@/features/review/Review";
import { GitLens } from "@/features/git/GitLens";
import { onWindows } from "@/features/roster/system";
import { TerminalLens, TerminalTools } from "@/features/terminal/TerminalLens";
import { LimitNotice } from "@/features/usage/LimitNotice";
import { agentWakeKey } from "@/features/sleep/sleep";
import { shellOpened, subscribeWakes, wakesVersion } from "@/features/sleep/wakeAgent";
import { AsleepNotice, WakePanel } from "@/features/sleep/WakePanel";
import { machineWindows } from "@/features/usage/limits";
import { Empty, Icon, Notice, PANELS, Resizer } from "@/ui";
import { WindowsPaths } from "@/ui/Markdown";
import FollowPRLinks from "@/features/pr/FollowPRLinks";
import { act } from "./act";
import { folderOf, type Located } from "./current";
import { actions, app, type Lens } from "./store";
import { inspectorTabs, sheetHolds, shownTab } from "./inspector";
import { keepsTerminal, lensOn, lensPanelId, lensTabId } from "./paneLens";
import LensSwitch from "./LensSwitch";
import { useLensMenuItems } from "./lensItems";
import { SPLIT_QUERY, shownLenses, splitOn } from "./split";
import { askRenameTab, closeTabFlow, newAgentTab, newTerminal } from "./tabActions";
import ViewMenu from "./ViewMenu";
import { t as tr } from "@/lib/i18n";

export default function PaneArea({ current }: { current: Located | null }) {
  const agent = current?.pane.agent ?? "";
  const paneKey = current ? `${current.machine.id}|${current.pane.id}` : "";
  // whether the pane on screen came on screen as a shell: an agent started at its prompt keeps its terminal in view
  const [opened, setOpened] = useState({ pane: "", shell: false });
  if (opened.pane !== paneKey) setOpened({ pane: paneKey, shell: !agent });
  const pinned = opened.pane === paneKey && keepsTerminal(opened.shell, agent);
  const asked = app.use((s) => s.lens);
  const lens = pinned ? "terminal" : lensOn(asked, agent); // a shell has its terminal alone
  const viewer = app.use((s) => s.viewer);
  const sheet = app.use((s) => s.sheet);
  const inspectorTab = app.use((s) => s.inspectorTab);
  const compact = useMedia(COMPACT_QUERY); // the compact layout: no tab strip, the header's picker and tools menu instead
  const find = app.use((s) => s.find);
  const narrow = useMedia(NARROW_QUERY); // the stylesheet hides the rail there: it must not poll unseen, and the header keeps the lens switch
  const splitAsked = app.use((s) => s.split);
  const wide = useMedia(SPLIT_QUERY);
  const split = splitOn(splitAsked && !!agent, wide, isTouch, lens); // the chat beside the terminal; lens is then the focused side
  const { refresh, viewOnly, machines, server } = useRoster();
  useSyncExternalStore(subscribeWakes, wakesVersion, wakesVersion);
  const share = useSharing();
  const [revealed, setRevealed] = useState(""); // the pane shown anyway while sharing, until another is on screen
  const [promptsSlot, setPromptsSlot] = useState<HTMLElement | null>(null); // where the chat draws the inspector's prompts list
  const body = useRef<HTMLDivElement>(null);
  const viewerKey = viewer ? `viewer|${viewer.machine}|${viewer.session}` : "";
  const viewerHidden = !!viewer && (share.machineHidden(viewer.machine) || share.folderHidden(viewer.machine, viewer.dir));
  const covered = viewer ? viewerHidden && revealed !== viewerKey : !!current && share.sessionHidden(current.machine.id, current.session) && revealed !== paneKey;
  // the pin is said once to the store, so the header, the address and the palette agree; the lens is the person's again
  useEffect(() => {
    if (!pinned) return;
    actions.setLens("terminal");
    setOpened({ pane: paneKey, shell: false });
  }, [pinned, paneKey]);
  const [seenLenses, setSeenLenses] = useState<{ pane: string; lenses: Partial<Record<Lens, true>> }>({ pane: "", lenses: {} });
  useEffect(() => {
    if (!paneKey) return;
    setSeenLenses((m) => {
      const lenses = m.pane === paneKey ? { ...m.lenses } : {};
      let moved = m.pane !== paneKey;
      for (const l of shownLenses(lens, split)) {
        if (!lenses[l]) {
          lenses[l] = true;
          moved = true;
        }
      }
      return moved ? { pane: paneKey, lenses } : m;
    });
  }, [paneKey, lens, split]);
  // a covered pane's lenses take no focus, click or key: the veil is the only thing there
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    for (const child of Array.from(el.children)) if (!child.classList.contains("sharing-veil")) child.toggleAttribute("inert", covered);
    if (covered && document.activeElement instanceof HTMLElement && el.contains(document.activeElement)) document.activeElement.blur();
  }, [covered, paneKey, lens, split, seenLenses]);
  const shown = (l: Lens) => shownLenses(lens, split).includes(l);
  const seen = (l: Lens) => shown(l) || (seenLenses.pane === paneKey && !!seenLenses.lenses[l]);
  // a pane left on its terminal reads its chat once into the page's memory, so the first turn to the chat has nothing to wait for
  useChatWarmup({
    machineId: current?.machine.id ?? "",
    paneId: current?.pane.id ?? "",
    dir: current ? folderOf(current) : "",
    on: !viewer && !!current?.pane.agent && !seen("chat") && !covered,
  });
  // in the split a click or a focus in either side makes it the focused one, so the tools, the find and the keys follow
  const focusSide = (l: Lens) => {
    if (split && app.get().lens !== l) actions.setLens(l);
  };
  const lensRows = useLensMenuItems(current);
  // the sheet closes when it can no longer show (a resize past 920 px, a shell or empty pane, the sharing veil), so
  // it never lies pending and comes back by itself; PaneArea is mounted in every one of those states
  const place = viewer ? "transcript" : current?.pane.agent ? "pane" : null;
  const sheetTab = place ? shownTab(inspectorTab, inspectorTabs(place, viewer ? true : shown("chat"))) : null;
  useEffect(() => {
    if (sheet && !sheetHolds(narrow, place, covered, sheetTab)) actions.closeInspector(true);
  }, [sheet, narrow, place, covered, sheetTab]);

  if (viewer) {
    const sub = viewer.subagent;
    return (
      <main className="pane-area">
        <Notice
          tone="info"
          icon={sub ? "sparkles" : "search"}
          className="viewer-bar"
          action={
            <>
              <ChatTools />
              <ViewMenu items={viewer.subagent ? lensRows.chat.slice(0, 1) : lensRows.chat} page={false} />
            </>
          }
          onDismiss={actions.closeViewer}
        >
          {sub ? (
            <>
              {tr("A subagent of")} <b>{share.redact(basename(viewer.dir))}</b>: {viewerHidden ? "" : sub.description} {tr("— its own conversation, read-only.")}
            </>
          ) : (
            <>
              {tr("A transcript from")} <b>{share.redact(basename(viewer.dir))}</b> {tr("— no agent runs there now, so it reads only")}
            </>
          )}
        </Notice>
        <div className={`pane-body${covered ? " is-covered" : ""}`}>
          {covered ? (
            <SharingVeil onShow={() => setRevealed(viewerKey)} />
          ) : (
            <WindowsPaths.Provider value={onWindows(machines.find((m) => m.id === viewer.machine))}>
              <Chat
                key={`viewer|${viewer.machine}|${viewer.session}|${sub?.id ?? ""}`}
                machineId={viewer.machine}
                paneId=""
                status=""
                origin={sub ? `${sub.description} (a subagent of ${basename(viewer.dir)})` : `${basename(viewer.dir)} (an old transcript)`}
                dir={viewer.dir}
                session={viewer.session}
                subagent={sub?.id}
                promptsIn={promptsSlot}
              />
            </WindowsPaths.Provider>
          )}
          {!covered && <FilesRail key={viewerKey} place="transcript" chatShown narrow={narrow} covered={covered} onPromptsSlot={setPromptsSlot} />}
        </div>
      </main>
    );
  }
  if (!current) {
    return (
      <main className="pane-area">
        {server && machines.length === 0 ? (
          <Empty icon="server" title={tr("No machine yet.")} hint={tr(NO_MACHINES)} />
        ) : (
          <Empty
            icon="terminal"
            title={tr("No pane selected.")}
            hint={tr("Pick an agent in the sidebar to see its chat, its terminal and its changes.")}
            action={
              !viewOnly &&
              machines.length > 0 && (
                <button type="button" className="btn" onClick={() => actions.openDialog({ kind: "workspace", machineId: startOn(machines) })}>
                  <Icon name="plus" size={14} /> {tr("Start an agent")}
                </button>
              )
            }
          />
        )}
      </main>
    );
  }
  const { machine, session, tab, pane } = current;
  const folder = folderOf(current);
  // an agent an idle sleep put to sleep: the person opening its pane gets the waking panel over a read-only
  // terminal, then the shell and a notice with Wake; a viewer has the terminal read-only as ever
  const asleep = !viewOnly ? pane.asleep : undefined;
  const asleepKey = asleep ? agentWakeKey(machine.id, pane.id, asleep) : "";
  const waking = !!asleep && !shellOpened(asleepKey);
  // the lenses' panels answer the header's tabs of an agent's pane; a shell's switch is vacant, so its one panel has no role
  const agentPanel: "tabpanel" | undefined = pane.agent ? "tabpanel" : undefined;
  return (
    <main className="pane-area">
      {!compact && (
        <TabStrip
          session={session}
          tab={tab}
          pane={pane}
          readOnly={viewOnly}
          masked={share.sessionHidden(machine.id, session)}
          tools={
            <>
              {lens === "terminal" && !viewOnly && <FindTool what={tr("in the scrollback")} shortcut={isMac ? "⌘F" : "Ctrl+Shift+F"} note={tr("A full-screen program keeps its own history: only its screen is found.")} />}
              {lens === "terminal" && !viewOnly && <TerminalTools />}
              {lens === "chat" && <ChatTools />}
              {!viewOnly && (session.worktree || session.branch) && session.folder && <RunButton key={machine.id + "|" + session.folder} machineId={machine.id} workspace={session.id} pane={pane.id} root={session.folder} masked={share.sessionHidden(machine.id, session)} />}
              {/* above 920 px (and never on the compact layout, where the tab strip is not drawn) the switch and Files stand in the strip */}
              {!narrow && <LensSwitch lens={lens} current={current} viewOnly={viewOnly} />}
              {!narrow && <FilesToggle vacant={!pane.agent} />}
              <ViewMenu items={lens === "terminal" && !viewOnly ? lensRows.terminal : lens === "chat" ? lensRows.chat : []} shell={!pane.agent} />
            </>
          }
          onSelect={(paneId) => actions.selectPane(machine.id, paneId)}
          onNewTab={() => newAgentTab(machine.id, session)}
          onNewTerminal={() => newTerminal(machine.id, session)}
          onRename={(t, label) => void act(renameTab(machine.id, t.id, label))}
          onCloseTab={(t) => closeTabFlow(machine, session, t, share.sessionHidden(machine.id, session), share.redact(session.name))}
        />
      )}
      {compact && find && (lens === "chat" || (lens === "terminal" && !viewOnly)) && (
        <div className="find-row">
          {lens === "chat" ? (
            <FindTool toggle={false} />
          ) : (
            <FindTool toggle={false} what={tr("in the scrollback")} shortcut={isMac ? "⌘F" : "Ctrl+Shift+F"} note={tr("A full-screen program keeps its own history: only its screen is found.")} />
          )}
        </div>
      )}
      <WindowsPaths.Provider value={onWindows(machine)}>
      <FollowPRLinks machineId={machine.id} dir={folder} paneId={pane.id} off={viewOnly}>
      <div className={`pane-body${split ? " is-split" : ""}${covered ? " is-covered" : ""}`} ref={body}>
        {covered && <SharingVeil onShow={() => setRevealed(paneKey)} />}
        {waking && asleep && <WakePanel machineId={machine.id} paneId={pane.id} asleep={asleep} />}
        {seen("changes") && (
          <div className="lens-pane" id={lensPanelId("changes")} hidden={!shown("changes")} role={agentPanel} aria-labelledby={agentPanel ? lensTabId("changes") : undefined}>
            <Review key={`${machine.id}|${session.id}|${folder}`} machineId={machine.id} paneId={pane.id} dir={folder} agent={pane.agent} onSeen={refresh} active={shown("changes")} editor={!onWindows(machine)} />
          </div>
        )}
        {seen("git") && (
          <div className="lens-pane" id={lensPanelId("git")} hidden={!shown("git")} role={agentPanel} aria-labelledby={agentPanel ? lensTabId("git") : undefined}>
            <GitLens key={`${machine.id}|${session.id}|${folder}`} machineId={machine.id} dir={folder} active={shown("git")} viewOnly={viewOnly} onChanges={() => actions.setLens("changes")} />
          </div>
        )}
        {seen("chat") && (
          <div className={`lens-pane${split ? " split-chat" : ""}`} id={lensPanelId("chat")} hidden={!shown("chat")} role={agentPanel} aria-labelledby={agentPanel ? lensTabId("chat") : undefined} onFocusCapture={() => focusSide("chat")} onPointerDownCapture={() => focusSide("chat")}>
            <Chat
              key={`${machine.id}|${pane.id}`}
              machineId={machine.id}
              paneId={pane.id}
              status={pane.status}
              origin={`${session.name}${machine.id !== "local" ? ` on ${machine.label}` : ""}`}
              dir={folder}
              usage={pane.usage}
              workspaceId={session.id}
              agent={pane.agent}
              active={shown("chat")}
              focused={lens === "chat"}
              viewOnly={viewOnly}
              promptsIn={promptsSlot}
              notice={<LimitNotice machineId={machine.id} paneId={pane.id} agent={pane.agent} limit={pane.limit} windows={machineWindows(machine, Date.now())} viewOnly={viewOnly} />}
            />
          </div>
        )}
        {split && <Resizer spec={PANELS.split} edge="right" label={tr("Chat width in the split")} />}
        {seen("terminal") && (
          <div className={`lens-pane${split ? " split-terminal" : ""}`} id={lensPanelId("terminal")} hidden={!shown("terminal")} role={agentPanel} aria-labelledby={agentPanel ? lensTabId("terminal") : undefined} onFocusCapture={() => focusSide("terminal")} onPointerDownCapture={() => focusSide("terminal")}>
            <TerminalLens key={`${machine.id}|${pane.id}`} machineId={machine.id} paneId={pane.id} cols={pane.cols} rows={pane.rows} agent={pane.agent !== ""} active={shown("terminal")} focused={lens === "terminal"} readOnly={viewOnly || waking} />
          </div>
        )}
        {asleep && !waking && <AsleepNotice machineId={machine.id} paneId={pane.id} asleep={asleep} />}
        {pane.agent && (
          <FilesRail
            key={`${machine.id}|${pane.id}`}
            place="pane"
            chatShown={shown("chat")}
            narrow={narrow}
            covered={covered}
            onPromptsSlot={setPromptsSlot}
            files={{
              machineId: machine.id,
              paneId: pane.id,
              status: pane.status,
              dir: folder,
              viewOnly,
              editor: !viewOnly && !onWindows(machine),
              onOpenFile: (target) => actions.openFile(machine.id, pane.id, target, folder),
              onOpenInCode: onWindows(machine) ? undefined : (path) => (viewOnly ? actions.openFile(machine.id, pane.id, { path }, folder) : actions.openInCode(machine.id, folder, path)), // a viewer has no Code mode: the file viewer reads it; a Windows PC has no editor
            }}
          />
        )}
      </div>
      </FollowPRLinks>
      </WindowsPaths.Provider>
    </main>
  );
}

// SharingVeil covers a hidden folder's pane while the screen is shared, until the person asks to see it
function SharingVeil({ onShow }: { onShow: () => void }) {
  return (
    <div className="sharing-veil">
      <Icon name="eye-off" size={18} />
      <p>{tr("Hidden while sharing")}</p>
      <button type="button" className="btn" onClick={onShow}>
        {tr("Show this pane")}
      </button>
    </div>
  );
}
