// The failed jobs dialog's pure part: which pipelines a tree shows and in what words, how each job stands and why
// it failed, the trigger path that led to a pipeline, and what an empty tree says.

import { t, tc } from "@/lib/i18n";
import type { FailedJob, Pipeline, PipelineTree } from "./api";
import type { CheckKind } from "./model";

// shownPipelines keeps the pipelines with something to show: a failed or canceled job, a job list that could not be
// read, a trigger list that could not be read, a list cut at 100, a pipeline left unread, one on another GitLab host,
// or one whose status failed or was canceled. A pipeline that could not be read is never read as "nothing failed".
export function shownPipelines(tree: PipelineTree): Pipeline[] {
  return tree.pipelines.filter(
    (p) =>
      p.failed.length > 0 || !!p.error || !!p.triggers_error || !!p.more || !!p.unread || !!p.elsewhere || p.status === "failed" || p.status === "canceled",
  );
}

// pipelineHeading names a pipeline: the head pipeline, a child pipeline of the same project, or one in another
// project.
export function pipelineHeading(p: Pipeline, head: Pipeline): string {
  if (p.id === head.id) return t("Pipeline #{id}", { id: p.id });
  if (p.project === head.project) return t("Child pipeline #{id}", { id: p.id });
  return t("Pipeline #{id} in {project}", { id: p.id, project: p.project });
}

// viaWords names the trigger jobs that led to a pipeline; "" for the head pipeline.
export function viaWords(p: Pipeline): string {
  return p.via && p.via.length > 0 ? t("via {trigger}", { trigger: p.via.join(" › ") }) : "";
}

// orderedJobs puts the jobs not allowed to fail first, then the ones allowed to fail, in GitLab's order within each.
export function orderedJobs(p: Pipeline): FailedJob[] {
  return [...p.failed.filter((j) => !j.allow_failure), ...p.failed.filter((j) => j.allow_failure)];
}

// jobKind is a failed job's icon: a failure allowed to fail is skipped.
export function jobKind(job: FailedJob): CheckKind {
  return job.allow_failure ? "skipped" : "failure";
}

// pipelineKind is a pipeline's icon by its status.
export function pipelineKind(status: string): CheckKind {
  switch (status.toLowerCase()) {
    case "failed":
    case "canceled":
      return "failure";
    case "success":
      return "success";
    case "running":
      return "running";
    case "skipped":
    case "manual":
      return "skipped";
  }
  return "pending";
}

// jobStatusWords is how a job stands — canceled or failed — and whether it was allowed to fail.
export function jobStatusWords(job: FailedJob): string {
  const words = job.status === "canceled" ? t("Canceled") : tc("check", "Failed");
  return job.allow_failure ? `${words} · ${t("allowed to fail")}` : words;
}

// reasonWords is GitLab's own word for why a job failed, its underscores as spaces; "" when there is none.
export function reasonWords(reason?: string): string {
  return reason ? reason.replace(/_/g, " ") : "";
}

// emptyWords is what the dialog says when it has no group to show, naming the request.
export function emptyWords(tree: PipelineTree): string {
  if (tree.pipelines.length === 0) return t("No pipeline has run on {pr} yet.", { pr: tree.label });
  return t("Nothing has failed in the pipelines of {pr}.", { pr: tree.label });
}
