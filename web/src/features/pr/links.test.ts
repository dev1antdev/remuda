import { describe, expect, it } from "vitest";
import { filesURL, mergeFromURL, opensPanel, prFromURL } from "./links";

describe("the request addresses a link names", () => {
  it("reads a GitLab merge request's host, project and number", () => {
    expect(mergeFromURL("https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613")).toEqual({ host: "gitlab.gog.com", project: "gog-backend/games-db", number: 613 });
    expect(mergeFromURL("https://gitlab.com/group/sub/project/-/merge_requests/9#note_44")).toEqual({ host: "gitlab.com", project: "group/sub/project", number: 9 });
    expect(mergeFromURL("https://gitlab.example.org/team/app/merge_requests/3")).toEqual({ host: "gitlab.example.org", project: "team/app", number: 3 });
  });
  it("is null for anything else", () => {
    expect(mergeFromURL("https://github.com/o/r/pull/7")).toBeNull();
    expect(mergeFromURL("https://gitlab.com/g/p/-/merge_requests/0")).toBeNull();
    expect(mergeFromURL("https://gitlab.com/g//p/-/merge_requests/1")).toBeNull();
    expect(mergeFromURL("not a url")).toBeNull();
  });
  it("opens the panel on a pull request and on a merge request, not on anything else", () => {
    expect(opensPanel("https://github.com/o/r/pull/7")).toBe(true);
    expect(opensPanel("https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613")).toBe(true);
    expect(opensPanel("https://github.com/o/r/issues/7")).toBe(false);
    expect(opensPanel("https://example.com/x")).toBe(false);
    expect(prFromURL("https://github.com/o/r/pull/7")).toEqual({ repo: "o/r", number: 7 });
  });
  it("goes to the request's files page on its own site", () => {
    expect(filesURL("https://github.com/o/r/pull/7")).toBe("https://github.com/o/r/pull/7/files");
    expect(filesURL("https://gitlab.gog.com/g/p/-/merge_requests/613")).toBe("https://gitlab.gog.com/g/p/-/merge_requests/613/diffs");
    expect(filesURL("https://gitlab.gog.com/g/p/-/merge_requests/613/")).toBe("https://gitlab.gog.com/g/p/-/merge_requests/613/diffs");
  });
});
