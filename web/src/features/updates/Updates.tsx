// Updates on a machine, from the page: what can be updated (the agents, remuda-core,
// remuda itself), each shown as the command it would run; a chosen one runs as
// a job whose output streams in. Run sends the command shown back: the server runs that or refuses.

import { useEffect, useRef, useState } from "react";
import { actions } from "@/app/store";
import { fetchJob, listJobs, listUpdates, startUpdate, type Job, type Update } from "@/features/updates/api";
import type { Machine } from "@/features/roster/api";
import Icon from "@/ui/icons";
import { errMsg } from "@/lib/text";
import { Dialog, Notice } from "@/ui";
import { useQuery } from "@/lib/query";
import { useSharing } from "@/features/roster/useSharing";
import { pickable } from "./everywhere";
import { tn, t as tr } from "@/lib/i18n";

// missingText says why the update asked for is not on the machine's list
function missingText(what: string): string {
  switch (what) {
    case "remuda":
      return tr("This remuda cannot be deployed there: that needs a remote machine of the same OS and CPU, and a released build here.");
    case "remuda-release":
      return tr("No newer release of remuda is known for this machine.");
    case "core":
      return tr("remuda-core is there already, or it has no build for this machine.");
  }
  return tr("Nothing to update called “{what}” there any more.", { what });
}

// lastJob is the job last started per machine, so the dialog opened again shows the one still running
const lastJob = new Map<string, string>();

export default function UpdatesDialog({ machine, what, onClose, onDone }: {
  machine: Machine;
  what?: string; // open on this one straight away
  onClose: () => void;
  onDone?: () => void;
}) {
  const { data, error, loading } = useQuery(() => listUpdates(machine.id), [machine.id], { keep: true });
  const [listTick, setListTick] = useState(0);
  const recent = useQuery(() => listJobs(machine.id), [machine.id, listTick], { keep: true });
  const [picked, setPicked] = useState<Update | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState("");
  const [missing, setMissing] = useState("");
  // the one asked for is picked once, on arrival; Back then shows the list
  const autoPicked = useRef(false);
  useEffect(() => {
    if (!what || !data || autoPicked.current) return;
    autoPicked.current = true;
    const u = data.find((u) => u.what === what);
    if (u) setPicked(u);
    else setMissing(missingText(what));
  }, [what, data]);
  useEffect(() => {
    const id = lastJob.get(machine.id);
    if (!id) return;
    fetchJob(id).then((j) => { if (!j.done) setJob(j); }, () => lastJob.delete(machine.id));
  }, [machine.id]);
  useEffect(() => {
    if (!job || job.done) return;
    const id = job.id;
    const t = setInterval(() => {
      fetchJob(id).then(setJob, (e) => {
        clearInterval(t);
        setErr(errMsg(e));
        setJob((j) => (j && j.id === id ? { ...j, done: true, ok: false, error: tr("lost track of the job") } : j));
      });
    }, 1000);
    return () => clearInterval(t);
  }, [job?.id, job?.done]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (job?.done) onDone?.();
  }, [job?.done]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (u: Update) => {
    setErr("");
    try {
      const { job: id } = await startUpdate(machine.id, u.what, u.command);
      lastJob.set(machine.id, id);
      setJob(await fetchJob(id));
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  const log = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [job?.output]);
  const { machineLabel, redact } = useSharing(); // under the screen-sharing mode the machine and its folders by their neutral names
  const label = machineLabel(machine).split(" · ")[0];
  const back = () => {
    setJob(null);
    setPicked(null);
    setErr("");
    setListTick((n) => n + 1);
  };
  const open = (id: string) => {
    fetchJob(id).then((j) => {
      if (!j.done) lastJob.set(machine.id, id);
      setJob(j);
    }, (e) => setErr(errMsg(e)));
  };
  // the updates chosen in the Update… window; MCP, deploying remuda itself and restarting chats keep their own rows
  const folded = (data ?? []).filter((u) => pickable(u.what));
  const separate = (data ?? []).filter((u) => !pickable(u.what));
  const openPick = () => {
    onClose();
    actions.openDialog({ kind: "update-everywhere", machineId: machine.id });
  };
  const listShown = !job && !picked;
  useEffect(() => {
    if (!listShown) return;
    const t = setInterval(() => setListTick((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, [listShown]);
  const when = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <Dialog title={job ? redact(job.title) : picked ? redact(picked.title) : tr("Updates on {machine}", { machine: label })} icon="refresh-cw" size="md" onClose={onClose} className="updates">
      {error && <Notice tone="error">{redact(error)}</Notice>}
      {err && <Notice tone="error" onDismiss={() => setErr("")}>{redact(err)}</Notice>}
      {job ? (
        <>
          {job.command && <code className="updates-cmd">{redact(job.command)}</code>}
          <pre className="updates-log" ref={log}>
            {redact(job.output) || (job.done ? "" : "…")}
          </pre>
          {job.done ? (
            job.ok ? (
              picked?.what === "remuda-release" && machine.id === "local" ? (
                <Notice tone="info" icon="refresh-cw">
                  {tr("Done. remuda is restarting here; the page offers a reload once the new version answers.")}
                </Notice>
              ) : (
                <Notice tone="success" icon="check">
                  {tr("Done.")}
                </Notice>
              )
            ) : (
              <Notice tone="error">{redact(job.error || tr("failed"))}</Notice>
            )
          ) : (
            <Notice tone="info">
              <span className="spinner" aria-hidden="true" /> {tr("Running on {machine}… (closing this keeps it running)", { machine: label })}
            </Notice>
          )}
          <div className="modal-actions">
            {job.done && (
              <button type="button" className="btn" onClick={back}>
                {tr("Back")}
              </button>
            )}
            <button type="button" className="btn primary" onClick={onClose}>
              {tr("Close")}
            </button>
          </div>
        </>
      ) : picked ? (
        <>
          <p className="updates-note">{picked.note && redact(picked.note)}</p>
          <p className="dim">
            {picked.what.startsWith("restart-")
              ? tr("This goes through remuda-core on {machine}, pane by pane:", { machine: label })
              : picked.what === "remuda-release"
                ? tr("This runs on {machine}, as you: the download from GitHub, the check, the install, the restart of remuda there:", { machine: label })
                : tr("This runs on {machine}, as you, through the shell remuda already uses there:", { machine: label })}
          </p>
          <code className="updates-cmd">{redact(picked.command)}</code>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={back}>
              {tr("Back")}
            </button>
            <button type="button" className="btn primary" onClick={() => void run(picked)}>
              <Icon name="play" size={14} /> {tr("Run")}
            </button>
          </div>
        </>
      ) : (
        <>
          {missing && <Notice tone="warn" onDismiss={() => setMissing("")}>{missing}</Notice>}
          {loading && <div className="notice hint">{tr("Looking…")}</div>}
          {data && data.length === 0 && <div className="empty">{tr("Nothing here that remuda knows how to update.")}</div>}
          <div className="updates-list">
            {folded.length > 0 && (
              <button type="button" className="updates-row" onClick={openPick}>
                <Icon name="refresh-cw" size={14} />
                <span className="updates-row-text">
                  <span>{tr("Update…")}</span>
                  <span className="dim">{tr("Pick what to update on {machine}", { machine: label })}</span>
                </span>
                <Icon name="chevron-right" size={12} />
              </button>
            )}
            {separate.map((u) => (
              <button key={u.what} type="button" className="updates-row" onClick={() => setPicked(u)}>
                <Icon name={u.what.startsWith("restart-") ? "play" : u.what === "code" ? "code" : u.what === "mcp" ? "plug" : u.what === "core" || u.what.startsWith("remuda") ? "refresh-cw" : "sparkles"} size={14} />
                <span className="updates-row-text">
                  <span>{redact(u.title)}</span>
                  <span className="dim">{redact(u.note?.split(". ")[0] ?? "")}</span>
                </span>
                <Icon name="chevron-right" size={12} />
              </button>
            ))}
          </div>
          {recent.data && recent.data.jobs.length > 0 && (
            <div className="updates-recent">
              <span className="dim">
                {tr("Ran here lately")}
                {recent.data.pending > 0 ? ` · ${tn(recent.data.pending, "{n} chat waiting to restart", "{n} chats waiting to restart")}` : ""}
              </span>
              {recent.data.jobs.map((j) => (
                <button key={j.id} type="button" className="linkish updates-job" onClick={() => open(j.id)} title={redact(j.error ?? "") || (j.done ? (j.ok ? tr("done") : tr("failed")) : tr("running"))}>
                  <Icon name={j.done ? (j.ok ? "check" : "x") : "refresh-cw"} size={12} className={j.done ? (j.ok ? "ok" : "bad") : "spin"} /> {redact(j.title)} · {when(j.started)}
                </button>
              ))}
            </div>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              title={tr("Every connected machine's pending updates, one after another, this page's own remuda last")}
              onClick={() => {
                onClose();
                actions.openDialog({ kind: "update-everywhere" });
              }}
            >
              {tr("Update everywhere…")}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                actions.openDialog({ kind: "fleet-setup" });
              }}
            >
              {tr("Fleet setup…")}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              {tr("Close")}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
