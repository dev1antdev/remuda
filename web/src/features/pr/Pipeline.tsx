// The failed jobs of a GitLab merge request's pipeline and of every pipeline its trigger jobs started: each pipeline
// with its commit and its failed and canceled jobs, the end of a job's log on demand and the way to its full log in
// GitLab. PipelineFailures is the body on its own, so the pull request panel may show it for a merge request later.

import { useEffect, useState, type ReactNode } from "react";
import { useNow } from "@/lib/clock";
import { openUrl } from "@/lib/host";
import { useQuery } from "@/lib/query";
import { ago } from "@/lib/time";
import { t } from "@/lib/i18n";
import { Dialog, Icon, Notice, Tip } from "@/ui";
import { fetchPipeline, fetchTrace, type FailedJob, type Pipeline } from "./api";
import { kindIcon, kindTone, kindWords, type CheckKind } from "./model";
import { emptyWords, jobKind, jobStatusWords, orderedJobs, pipelineHeading, pipelineKind, reasonWords, shownPipelines, viaWords } from "./failedJobs";

type Read = { fetching: boolean; at: number | null };

function KindIcon({ kind }: { kind: CheckKind }) {
  return <Icon name={kindIcon(kind)} size={14} className={`is-${kindTone(kind)}${kind === "running" ? " is-spinning" : ""}`} aria-label={kindWords(kind)} />;
}

// useReadAt is when the tree on screen was last read
function useReadAt(data: unknown): number | null {
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (data) setAt(Date.now());
  }, [data]);
  return at;
}

// PipelineFailures lists the head pipeline and every downstream pipeline that has something to show; it reads on the
// mount and when stamp changes, never polls.
export function PipelineFailures({
  machineId,
  paneId,
  label,
  stamp,
  onRead,
}: {
  machineId: string;
  paneId: string;
  label: string;
  stamp: number;
  onRead?: (read: Read) => void;
}) {
  const tree = useQuery(() => fetchPipeline(machineId, paneId), [machineId, paneId, stamp], { keep: true });
  const at = useReadAt(tree.data);
  useEffect(() => {
    onRead?.({ fetching: tree.fetching, at });
  }, [onRead, tree.fetching, at]);
  const data = tree.data;
  let body: ReactNode;
  if (!data) {
    body = tree.error ? <Notice tone="error">{tree.error}</Notice> : <p className="pr-empty">{t("Reading the pipelines…")}</p>;
  } else {
    const head = data.pipelines[0];
    const shown = head ? shownPipelines(data) : [];
    body = (
      <>
        {tree.error && <Notice tone="error">{tree.error}</Notice>}
        {data.cut && <p className="pr-empty">{t("Some downstream pipelines were not read: there are too many, or they nest too deep.")}</p>}
        {shown.length === 0
          ? <p className="pr-empty">{emptyWords(data)}</p>
          : shown.map((p) => <PipelineGroup key={`${p.id}:${p.via?.join("›") ?? ""}`} p={p} head={head!} machineId={machineId} paneId={paneId} />)}
      </>
    );
  }
  return <div className="pr-body">{body}</div>;
}

function PipelineGroup({ p, head, machineId, paneId }: { p: Pipeline; head: Pipeline; machineId: string; paneId: string }) {
  const via = viaWords(p);
  const failure = p.status === "failed" || p.status === "canceled";
  return (
    <section className="pr-group">
      <div className="pr-group-head">
        <KindIcon kind={pipelineKind(p.status)} />
        <span>{pipelineHeading(p, head)}</span>
        {via && <span>{via}</span>}
        {(p.commit.short || p.commit.title) && (
          <span className="pr-group-aside" title={p.commit.title}>
            {p.commit.short && <span className="pr-commit-sha">{p.commit.short}</span>}
            {p.commit.short && p.commit.title ? " " : ""}
            {p.commit.title}
          </span>
        )}
      </div>
      <div className="pr-group-body">
        {p.web_url && (
          <button type="button" className="linkish" onClick={() => openUrl(p.web_url)}>
            <Icon name="external-link" size={12} /> {t("Open the pipeline in GitLab")}
          </button>
        )}
        {p.elsewhere && <p className="pr-empty">{t("It runs on another GitLab instance; open it there.")}</p>}
        {p.error && <Notice tone="error">{p.error}</Notice>}
        {p.triggers_error && <Notice tone="warn">{t("Its child pipelines could not be read: {error}", { error: p.triggers_error })}</Notice>}
        {p.more && <p className="pr-empty">{t("GitLab listed only its first 100; its page in GitLab has them all.")}</p>}
        {p.unread && <p className="pr-empty">{t("Not read: there were too many pipelines, or reading them took too long.")}</p>}
        {!p.unread && !p.elsewhere && !p.error && failure && p.failed.length === 0 && (
          <p className="pr-empty">{t("No job failed in it; its page in GitLab says why.")}</p>
        )}
        {orderedJobs(p).map((job) => (
          <JobRow key={`${job.id}:${job.trigger ? "t" : ""}`} machineId={machineId} paneId={paneId} project={p.project} job={job} />
        ))}
      </div>
    </section>
  );
}

function JobRow({ machineId, paneId, project, job }: { machineId: string; paneId: string; project: string; job: FailedJob }) {
  const [open, setOpen] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const reason = reasonWords(job.reason);
  return (
    <div className="pr-check">
      <div className="pr-check-row">
        <button type="button" className="pr-check-name" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "chevron-down" : "chevron-right"} size={12} />
          <KindIcon kind={jobKind(job)} />
          <span>{job.name}</span>
        </button>
        <span className="pr-when">
          {job.stage} · {jobStatusWords(job)}
        </span>
      </div>
      {open && (
        <div className="pr-check-body">
          {reason && <p className="pr-empty">{reason}</p>}
          {job.trigger && <p className="pr-empty">{t("A trigger job that started no pipeline.")}</p>}
          {job.web_url && (
            <button type="button" className="linkish" onClick={() => openUrl(job.web_url)}>
              <Icon name="external-link" size={12} /> {t("Full log in GitLab")}
            </button>
          )}
          {!job.trigger &&
            (showLog ? (
              <TraceLog machineId={machineId} paneId={paneId} project={project} job={job.id} />
            ) : (
              <button type="button" className="linkish" onClick={() => setShowLog(true)}>
                {t("Show the end of the log")}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function TraceLog({ machineId, paneId, project, job }: { machineId: string; paneId: string; project: string; job: number }) {
  const trace = useQuery(() => fetchTrace(machineId, paneId, project, job), [machineId, paneId, project, job]);
  if (trace.loading) return <p className="pr-empty">{t("Reading the log…")}</p>;
  if (trace.error) return <Notice tone="error">{trace.error}</Notice>;
  const data = trace.data;
  if (!data) return <p className="pr-empty">{t("Reading the log…")}</p>;
  return (
    <>
      {data.cut && <p className="pr-empty">{t("The end of the log:")}</p>}
      <pre className="pr-log">{data.text || t("The log is empty.")}</pre>
    </>
  );
}

export default function PipelineDialog({ machineId, paneId, label, onClose }: { machineId: string; paneId: string; label: string; onClose: () => void }) {
  const [stamp, setStamp] = useState(0);
  const [read, setRead] = useState<Read>({ fetching: true, at: null });
  const now = useNow(30_000);
  return (
    <Dialog
      title={t("Failed jobs of {pr}", { pr: label })}
      icon="alert-triangle"
      size="lg"
      className="pr-pipeline"
      onClose={onClose}
      controls={
        <Tip text={t("Read GitLab again")}>
          <button type="button" className="icon-btn" aria-label={t("Read GitLab again")} onClick={() => setStamp((n) => n + 1)}>
            <Icon name="refresh-cw" size={16} />
          </button>
        </Tip>
      }
    >
      <PipelineFailures machineId={machineId} paneId={paneId} label={label} stamp={stamp} onRead={setRead} />
      <footer className="pr-foot">
        <span className="pr-foot-branch">{label}</span>
        <span className="pr-foot-when">{read.fetching ? t("Updating…") : read.at ? t("Updated {when}", { when: ago(read.at, now) }) : ""}</span>
      </footer>
    </Dialog>
  );
}
