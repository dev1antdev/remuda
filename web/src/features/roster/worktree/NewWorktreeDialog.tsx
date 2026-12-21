// The New worktree dialog, after Orca's Create worktree: a project of the machine, a source — a branch (checked out
// already, local, or only on origin), an open issue, a pull request, or a new branch from a base — and the Details it
// fills, with a sentence saying exactly what Create will do. Create (⌘↵ / Ctrl+↵) asks the server, which works the plan
// out again from a fresh read: remuda makes the worktree, git fetches and tracks around it, the setup script and the agent
// start as the project says.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useCurrent } from "@/app/current";
import { actions } from "@/app/store";
import { usePref, writePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { Dialog, Icon, Notice, Select, Tip } from "@/ui";
import { t } from "@/lib/i18n";
import type { AgentKind, Machine, Session } from "../api";
import { useSharing } from "../useSharing";
import { defaultAgent, suggestBranch, useStart } from "../dialogs";
import { DEFAULTS, setupLine } from "../project/project";
import ProjectSettingsDialog from "../project/ProjectSettingsDialog";
import { modelOf } from "../startOptions";
import { agentLine } from "../summary";
import { ConfirmBar } from "./ConfirmBar";
import { createFrom, fetchLists, fetchOrigin, fetchSource, lookUp, type Found, type Made, type NewWorktree } from "./api";
import { Details, noteOf } from "./Details";
import { createWords, fill, fromPR, pickOf, planOf, type Pick } from "./plan";
import { SourceList, SourceTabs } from "./SourcePicker";
import { baseChoices, emptyOf, items, jumpFor, MODES, repositoriesOf, type EmptyList, type Item, type Lists, type Mode } from "./sources";
import { worktreeSummary } from "./summary";

type Trouble = { at: "source" | "fetch" | "setup" | "create"; text: string };

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export default function NewWorktreeDialog({ machine, session, agents, issue, title: issueTitle = "", prompt: issuePrompt, branch: askedBranch, onMade, onClose }: {
  machine: Machine;
  session: Session; // a workspace of the repository it opens on
  agents: AgentKind[];
  issue?: number; // the issues panel's Start: the dialog opens on its Issue tab with this issue picked
  repo?: string; // that issue's repository, owner/repo
  title?: string;
  prompt?: string; // the first prompt the issues panel wrote for that issue, in place of the project's template
  branch?: string; // the branch a Jira issue asked for: the dialog opens on New with it filled
  onMade: (made: Made, stays: boolean) => void; // stays: "Create more" kept the dialog open after a background create
  onClose: () => void;
}) {
  const share = useSharing();
  const repos = useMemo(() => repositoriesOf(machine, session.folder || session.dir || ""), [machine, session]);
  const [root, setRoot] = useState(repos[0]?.root ?? session.folder ?? session.dir ?? "");
  const repo = repos.find((r) => r.root === root);
  const answer = useQuery(() => fetchSource(machine.id, root), [machine.id, root]);
  const src = answer.data?.source ?? null;
  const settings = answer.data?.settings ?? {};
  const lists = useQuery<Lists | null>(() => (src?.github ? fetchLists(machine.id, src.github) : Promise.resolve(null)), [machine.id, src?.github ?? ""]);
  const [found, setFound] = useState<Found[]>(() => (issue ? [{ kind: "issue", number: issue, title: issueTitle, state: "OPEN" }] : [])); // the issue asked for, listed even past the open list's first page
  const allLists = useMemo(() => withFound(lists.data, found), [lists.data, found]);

  const [savedMode, setSavedMode] = usePref<Mode>("worktree.mode", "new");
  const [mode, setMode] = useState<Mode>(issue ? "issue" : askedBranch ? "new" : MODES.includes(savedMode) ? savedMode : "new");
  const [query, setQuery] = useState(issue ? `#${issue}` : "");
  const [at, setAt] = useState(0);
  const [pick, setPick] = useState<Pick>({ kind: "new" });
  const [branch, setBranch] = useState(() => askedBranch || suggestBranch());
  const [name, setName] = useState("");
  const [base, setBase] = useState("");
  const [run, setRun] = useState<boolean | null>(true);
  const [fetching, setFetching] = useState(false);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState(false);
  const [sent, setSent] = useState<{ root: string; branch: string }[]>([]); // the branches this dialog sent to be made here
  const done = useRef(false);
  const alive = useRef(true);
  const shown = useCurrent();
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const field = useRef<HTMLInputElement>(null);
  const branchField = useRef<HTMLInputElement>(null);
  const filled = useRef(""); // the first prompt as the template last filled it: an edit of the person's is kept
  const [rememberedAgent] = usePref("worktree.agent", "");
  const start = useStart(defaultAgent(agents, rememberedAgent || "claude"), askedBranch ? issuePrompt ?? "" : "");
  const agentTouched = useRef(false);

  const issueBranch = (number: number, title: string) => fill(settings.issue_branch || DEFAULTS.issue_branch, number, title, src?.github ?? "", "");
  const listOf = (q: string) => items(mode, q, src, allLists, answer.data?.home ?? "", (i) => issueBranch(i.number, i.title));
  const rows = listOf(query);
  const where = { home: answer.data?.home ?? "", root: answer.data?.root ?? "", location: settings.location ?? "" };
  const plan = src ? planOf(src, branch, base, pick, where, sent.filter((s) => s.root === root).map((s) => s.branch)) : null;
  const note = noteOf(plan, fromPR(pick, branch), looking, answer.loading);
  const setup = answer.data?.setup ? setupLine(src?.team?.script, settings.setup) : "";
  const setupShown = plan?.action === "open" ? "" : setup;
  const empty: EmptyList = emptyOf(mode, query, listOf("").length, src, answer.loading, answer.error, allLists);
  const opened = plan !== null && plan.action === "open" && machine.sessions.some((s) => s.dir === plan.path || s.worktree?.checkout_path === plan.path);

  // a repository read: its base and what its project starts a worktree with
  useEffect(() => {
    if (!answer.data) return;
    setBase(answer.data.settings.base || answer.data.source.base);
    setRun(answer.data.settings.setup_when === "ask" ? null : answer.data.settings.setup_when !== "skip");
    const own = answer.data.settings.agent;
    if (own && !agentTouched.current) start.pickAgent(own);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer.data]);

  // the issue the issues panel asked for, filled in once its row stands: the open list may come after the source
  const askedFilled = useRef(false);
  useEffect(() => {
    if (!issue || askedFilled.current) return;
    const row = rows.find((r) => r.kind === "issue" && r.number === issue);
    if (!row) return;
    askedFilled.current = true;
    setAt(rows.indexOf(row));
    fillFrom(row);
  });

  // the first row of a list chosen as it comes in, so the Details are never empty while there is something to pick
  useEffect(() => {
    if (mode !== "new" && rows[at] && (pick.kind === "new" || !rows.some((r) => sameSource(r, pick)))) choose(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.length, mode]);

  const prefill = (next: Pick, nextBranch: string, title: string) => {
    const template = next.kind === "issue" ? settings.issue_prompt || DEFAULTS.issue_prompt : next.kind === "pr" ? settings.pr_prompt || DEFAULTS.pr_prompt : "";
    const asked = issuePrompt && next.kind === "issue" && next.number === issue;
    const text = asked ? issuePrompt : template && src?.github && next.number ? fill(template, next.number, title, src.github, nextBranch) : "";
    if (start.draft.prompt === filled.current || !start.draft.prompt.trim()) start.setDraft((d) => ({ ...d, prompt: text }));
    filled.current = text;
  };

  const choose = (i: number) => {
    const row = rows[i];
    setAt(i);
    if (!row) return;
    if (row.kind === "lookup") return void resolve(row.want, row.number);
    fillFrom(row);
  };

  // fillFrom fills the Details from a row: its pick, the branch and name it suggests, the first prompt of its template
  const fillFrom = (row: Item) => {
    const filledIn = pickOf(row, issueBranch);
    setPick(filledIn.pick);
    setBranch(filledIn.branch);
    setName(filledIn.name);
    prefill(filledIn.pick, filledIn.branch, filledIn.name);
  };

  const clearTrouble = (at: Trouble["at"]) => setTrouble((cur) => (cur?.at === at ? null : cur));

  const resolve = async (want: "issue" | "pr", number: number) => {
    if (!src?.github || looking) return;
    setLooking(true);
    setPick({ kind: want, number });
    clearTrouble("source");
    try {
      const hit = await lookUp(machine.id, src.github, number);
      setFound((list) => [hit, ...list.filter((f) => f.number !== hit.number)]);
      switchMode(hit.kind, `#${number}`);
      const row = items(hit.kind, `#${number}`, src, withFound(lists.data ?? { issues: [], prs: [] }, [hit]), answer.data?.home ?? "", (i) => issueBranch(i.number, i.title))[0];
      if (row && row.kind !== "lookup") fillFrom(row);
    } catch (e) {
      setTrouble({ at: "source", text: errMsg(e) });
    } finally {
      setLooking(false);
    }
  };

  const switchMode = (next: Mode, text = "") => {
    setMode(next);
    setSavedMode(next);
    setQuery(text);
    setAt(0);
    setTrouble(null);
    if (next === "new") {
      setPick({ kind: "new" });
      setBranch(suggestBranch());
      setName("");
      prefill({ kind: "new" }, "", "");
    } else setPick({ kind: "new" });
    queueMicrotask(() => field.current?.focus());
  };

  const typed = (text: string) => {
    const jump = pasted(query, text) ? jumpFor(mode, text, allLists) : null; // a reference pasted whole, never one typed digit by digit
    if (jump) return switchMode(jump, text);
    setQuery(text);
    setAt(0);
    const first = listOf(text)[0];
    if (!first) return;
    if (first.kind === "lookup") return setPick({ kind: first.want, number: first.number });
    fillFrom(first);
  };

  // the branch typed on the New tab: a pasted issue or pull request goes to its tab, as it does from the search
  const typedBranch = (text: string) => {
    const jump = mode === "new" && pasted(branch, text) ? jumpFor(mode, text, allLists) : null;
    if (jump) return switchMode(jump, text.trim());
    setBranch(text);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
      e.preventDefault();
      choose((at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
    }
    const row = rows[at];
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && row?.kind === "lookup") {
      e.preventDefault();
      void resolve(row.want, row.number);
    }
  };

  const fetchNow = async () => {
    if (!src || fetching) return;
    setFetching(true);
    clearTrouble("fetch");
    try {
      await fetchOrigin(machine.id, src.root);
      answer.reload();
      lists.reload();
    } catch (e) {
      setTrouble({ at: "fetch", text: errMsg(e) });
    } finally {
      setFetching(false);
    }
  };

  const ready = !!plan && plan.action !== "error" && !busy && !!repo && !looking;
  const go = async () => {
    if (done.current || !ready || !src || !repo) return;
    setTrouble((cur) => (cur && (cur.at === "create" || cur.at === "setup") ? null : cur));
    if (setupShown && run === null) return setTrouble({ at: "setup", text: t("Choose whether to run the setup script.") });
    done.current = true;
    // the pane on screen is kept as the selection when nothing was asked for, so the background create never takes it
    actions.holdShown(shown);
    setBusy(true);
    const extras = start.options();
    writePref("worktree.agent", start.agent);
    const request: NewWorktree = { machine: machine.id, workspace: repo.workspace, root, branch: branch.trim(), base, name: name.trim(), agent: start.agent, pick, setup: setupShown && run !== null ? (run ? "run" : "skip") : "", ...extras };
    const keep = more; // what the box said at the press decides, not what it says when the answer comes
    try {
      const made = await createFrom(request);
      if (!alive.current) return; // closed meanwhile: the create goes on in the sidebar, and nothing here is touched
      const stays = keep && !made.opened;
      if (stays) {
        done.current = false;
        setBusy(false);
        setSent((list) => [...list, { root: request.root, branch: request.branch }]);
        setName("");
        const active = document.activeElement;
        const free = !active || active === document.body || !!active.closest(".nw-create"); // a field the person is in keeps the focus
        queueMicrotask(() => {
          if (free && alive.current) (modeRef.current === "new" ? branchField : field).current?.focus();
        });
      }
      onMade(made, stays);
    } catch (e) {
      if (!alive.current) return;
      done.current = false;
      setTrouble({ at: "create", text: errMsg(e) });
      setBusy(false);
    }
  };

  const onDialogKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!e.repeat) void go();
    }
  };

  const repoLabel = (root: string) => share.redact(root.split(/[\\/]/).filter(Boolean).pop() ?? root);
  const shownRows = share.on ? rows.map((row) => ({ ...row, sub: share.redact(row.sub) })) : rows; // an Open row's place names the repository's folder
  const shownEmpty: EmptyList = { ...empty, words: share.redact(empty.words) };
  const agent = agentLine(agents, start.agent, modelOf(start.agent, start.draft), t("None · just a terminal"));
  const summary = src && plan
    ? worktreeSummary({
        project: repoLabel(root),
        machine: share.machineLabel(machine),
        src,
        where,
        plan,
        branch,
        pick,
        agent,
        opened,
        name,
        args: start.agent === "shell" ? "" : start.draft.args,
        setup: setupShown,
        run,
      })
    : null;
  return (
    <Dialog
      as="form"
      size="md"
      className="new-worktree"
      title={t("New worktree")}
      icon="git-branch"
      controls={
        <Tip text={t("Project settings…")}>
          <button type="button" className="icon-btn nw-settings" aria-label={t("Project settings…")} disabled={!src} onClick={() => setEditing(true)}>
            <Icon name="sliders" size={16} />
          </button>
        </Tip>
      }
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <div onKeyDown={onDialogKey} className="nw-body">
        <label>
          {t("Project")}
          <Select value={root} onChange={setRoot} options={repos.map((r) => ({ value: r.root, label: repoLabel(r.root), hint: share.machineHidden(machine.id) ? undefined : share.redact(r.root), icon: <Icon name="folder" size={14} /> }))} />
        </label>
        <SourceTabs mode={mode} onMode={(m) => switchMode(m)} bases={src ? baseChoices(src) : [base]} base={base} onBase={setBase} showBase={plan?.action === "new" && plan.fromBase} fetching={fetching} onFetch={() => void fetchNow()} />
        {trouble?.at === "fetch" && <Notice tone="error">{share.redact(trouble.text)}</Notice>}
        {mode !== "new" && <SourceList mode={mode} query={query} onQuery={typed} rows={shownRows} at={at} onPick={choose} empty={shownEmpty} onEmptyAction={(action) => (action === "clear" ? typed("") : switchMode("new"))} field={field} onKey={onKey} />}
        {trouble?.at === "source" && <Notice tone="error">{share.redact(trouble.text)}</Notice>}
        {answer.error && mode === "new" && <Notice tone="error">{share.redact(answer.error)}</Notice>}
        <Details
          branch={branch}
          onBranch={typedBranch}
          branchField={branchField}
          note={share.redact(note.note)}
          error={note.error}
          name={name}
          onName={setName}
          namePlaceholder={t("Follows the branch")}
          agents={agents}
          agent={start.agent}
          onAgent={(a) => {
            agentTouched.current = true;
            start.pickAgent(a);
          }}
          draft={start.draft}
          onDraft={start.setDraft}
          onRecipe={start.applyRecipe}
          machine={machine.id}
          setup={setupShown}
          run={run}
          onRun={(v) => {
            setRun(v);
            clearTrouble("setup");
          }}
          setupError={trouble?.at === "setup" ? share.redact(trouble.text) : ""}
        />
      </div>
      <ConfirmBar summary={summary} redact={share.redact} error={trouble?.at === "create" ? trouble.text : ""}>
        <span className="nw-keys">{mode === "new" ? t("↵ create · esc close") : t("↑↓ choose · ↵ create · esc close")}</span>
        <label className="check-row">
          <input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} />
          {t("Create more")}
        </label>
        <button type="button" className="btn" onClick={onClose}>
          {t("Cancel")}
        </button>
        <button type="submit" className="btn primary nw-create" disabled={!ready}>
          {busy && <span className="spinner" aria-hidden="true" />}
          {createWords(plan, busy)}
          <kbd>{isMac ? "⌘↵" : "Ctrl+↵"}</kbd>
        </button>
      </ConfirmBar>
      {editing && <ProjectSettingsDialog machineId={machine.id} root={root} onClose={() => setEditing(false)} onSaved={() => answer.reload()} />}
    </Dialog>
  );
}

// pasted says the field took more than one character at once: a paste, or a link dropped in
const pasted = (before: string, after: string): boolean => after.length - before.length > 1;

// withFound adds the numbers looked up to the open lists, so their rows say what they are from then on
function withFound(lists: Lists | null, found: Found[]): Lists | null {
  if (found.length === 0) return lists;
  if (!lists) lists = { issues: [], prs: [] }; // the issue asked for stands before the open list is read
  const issues = [...found.filter((f) => f.kind === "issue" && !lists.issues.some((i) => i.number === f.number)).map((f) => ({ number: f.number, title: f.title })), ...lists.issues];
  const prs = [...found.filter((f) => f.kind === "pr" && !lists.prs.some((p) => p.number === f.number)).map((f) => ({ number: f.number, title: f.title, head: f.head ?? "", cross_repo: f.cross_repo })), ...lists.prs];
  return { ...lists, issues, prs };
}

// sameSource says the row is what the Details were filled from
function sameSource(row: ReturnType<typeof items>[number], pick: Pick): boolean {
  if (row.kind === "issue" || row.kind === "pr") return pick.kind === row.kind && pick.number === row.number;
  if (row.kind === "lookup") return false;
  return pick.kind === "branch" && pick.branch === row.branch;
}
