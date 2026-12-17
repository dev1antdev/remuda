import { describe, expect, it } from "vitest";
import type { FailedJob, Pipeline, PipelineTree } from "./api";
import { emptyWords, jobKind, jobStatusWords, orderedJobs, pipelineHeading, pipelineKind, reasonWords, shownPipelines, viaWords } from "./failedJobs";

const job = (over: Partial<FailedJob> = {}): FailedJob => ({
  id: 77,
  name: "unit",
  stage: "test",
  status: "failed",
  allow_failure: false,
  web_url: "https://gitlab.example.com/team/app/-/jobs/77",
  ...over,
});

const pipe = (over: Partial<Pipeline> = {}): Pipeline => ({
  id: 9001,
  project: "team/app",
  status: "failed",
  web_url: "https://gitlab.example.com/team/app/-/pipelines/9001",
  commit: { sha: "abc123", short: "abc123" },
  failed: [],
  ...over,
});

const tree = (pipelines: Pipeline[] = []): PipelineTree => ({
  label: "MR !9",
  url: "https://gitlab.example.com/team/app/-/merge_requests/9",
  pipelines,
});

describe("the failed jobs dialog's model", () => {
  it("shows the pipelines with something to say and leaves out a passing one, in order", () => {
    const shown = [
      pipe({ id: 1, status: "failed", failed: [job()] }),
      pipe({ id: 2, status: "success", error: "glab: 403 Forbidden" }),
      pipe({ id: 3, status: "success", triggers_error: "glab: 429 Too Many Requests" }),
      pipe({ id: 4, status: "success", more: true }),
      pipe({ id: 5, status: "success", unread: true }),
      pipe({ id: 6, status: "success", elsewhere: true }),
      pipe({ id: 7, status: "canceled" }),
      pipe({ id: 8, status: "success" }),
      pipe({ id: 9, status: "running" }),
    ];
    expect(shownPipelines(tree(shown)).map((p) => p.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(shownPipelines(tree())).toEqual([]);
  });

  it("names the head pipeline, a child pipeline of the same project and one in another project", () => {
    const head = pipe({ id: 9001 });
    expect(pipelineHeading(head, head)).toBe("Pipeline #9001");
    expect(pipelineHeading(pipe({ id: 9002, via: ["tests"] }), head)).toBe("Child pipeline #9002");
    expect(pipelineHeading(pipe({ id: 9100, project: "other/app", via: ["deploy"] }), head)).toBe("Pipeline #9100 in other/app");
  });

  it("names the trigger jobs that led to a pipeline, nothing for the head", () => {
    expect(viaWords(pipe())).toBe("");
    expect(viaWords(pipe({ via: ["tests"] }))).toBe("via tests");
    expect(viaWords(pipe({ via: ["tests", "unit-suite"] }))).toBe("via tests › unit-suite");
  });

  it("puts the jobs not allowed to fail first, in GitLab's order", () => {
    const p = pipe({
      failed: [job({ id: 1, name: "audit", allow_failure: true }), job({ id: 2, name: "unit" }), job({ id: 3, name: "docs", allow_failure: true }), job({ id: 4, name: "e2e" })],
    });
    expect(orderedJobs(p).map((j) => j.name)).toEqual(["unit", "e2e", "audit", "docs"]);
    expect(orderedJobs(pipe())).toEqual([]);
  });

  it("draws an allowed failure as skipped and a real one as failed", () => {
    expect(jobKind(job())).toBe("failure");
    expect(jobKind(job({ allow_failure: true }))).toBe("skipped");
  });

  it("draws a pipeline by its status, unknown ones as pending", () => {
    expect(pipelineKind("failed")).toBe("failure");
    expect(pipelineKind("canceled")).toBe("failure");
    expect(pipelineKind("success")).toBe("success");
    expect(pipelineKind("running")).toBe("running");
    expect(pipelineKind("skipped")).toBe("skipped");
    expect(pipelineKind("manual")).toBe("skipped");
    expect(pipelineKind("pending")).toBe("pending");
    expect(pipelineKind("created")).toBe("pending");
    expect(pipelineKind("")).toBe("pending");
  });

  it("says how a job stands and whether it was allowed to fail", () => {
    expect(jobStatusWords(job())).toBe("Failed");
    expect(jobStatusWords(job({ status: "canceled" }))).toBe("Canceled");
    expect(jobStatusWords(job({ allow_failure: true }))).toBe("Failed · allowed to fail");
    expect(jobStatusWords(job({ status: "canceled", allow_failure: true }))).toBe("Canceled · allowed to fail");
  });

  it("reads GitLab's failure reason with its underscores as spaces, nothing for none", () => {
    expect(reasonWords("script_failure")).toBe("script failure");
    expect(reasonWords("runner_system_failure")).toBe("runner system failure");
    expect(reasonWords("")).toBe("");
    expect(reasonWords(undefined)).toBe("");
  });

  it("says when no pipeline ran and when none of them failed", () => {
    expect(emptyWords(tree())).toBe("No pipeline has run on MR !9 yet.");
    expect(emptyWords(tree([pipe({ status: "success" })]))).toBe("Nothing has failed in the pipelines of MR !9.");
  });
});
