import { describe, expect, it } from "vitest";
import type { Machine, Session } from "@/features/roster/api";
import { repositoriesOf } from "@/features/roster/worktree/sources";
import { chosenPlace, placeKey, rememberedPlace, startPlaces } from "./place";

const workspace = (id: string, over: Partial<Session>): Session =>
  ({ id, name: id, status: "idle", active_tab_id: "", tabs: [], ...over }) as Session;

const machine = (over: Partial<Machine> = {}): Machine =>
  ({
    id: "local",
    label: "This Mac",
    state: "connected",
    sessions: [
      workspace("scratch", { scratch: true, dir: "/tmp/shell" }),
      workspace("nogit", { dir: "/code/notes" }),
      workspace("app", { dir: "/code/app", folder: "/code/app", branch: "main" }),
      workspace("wt", { dir: "/code/app/.worktrees/x", folder: "/code/app", branch: "x", worktree: { repo_key: "app", repo_name: "app", linked: true, checkout_path: "/code/app/.worktrees/x" } }),
    ],
    ...over,
  }) as Machine;

describe("where an agent may start on an issue", () => {
  it("offers the repositories the worktree dialog accepts, and only those", () => {
    expect(startPlaces([machine()]).map((p) => p.root)).toEqual(["/code/app"]);
  });
  it("leaves out a machine that is not connected", () => {
    expect(startPlaces([machine({ state: "connecting" })])).toEqual([]);
  });
  it("names the machine and the repository", () => {
    expect(startPlaces([machine()])[0]).toEqual({ machine: "local", root: "/code/app", workspace: "app", label: "This Mac · app" });
  });
  it("opens the worktree dialog on the repository chosen", () => {
    const place = startPlaces([machine()])[0]!;
    const session = machine().sessions.find((s) => s.id === place.workspace)!;
    const first = repositoriesOf(machine(), session.folder || session.dir || "")[0]!;
    expect(first.root).toBe(place.root);
    expect(first.workspace).toBe(place.workspace);
  });
});

describe("the remembered start place", () => {
  const places = startPlaces([machine()]);
  it("is remembered per site and project", () => {
    expect(placeKey("https://a.atlassian.net", "CRMOPS-6279")).toBe("https://a.atlassian.net|CRMOPS");
    expect(placeKey("https://b.atlassian.net", "CRMOPS-1")).toBe("https://b.atlassian.net|CRMOPS");
  });
  it("comes back when it is still one of the places", () => {
    expect(rememberedPlace(places, { machine: "local", root: "/code/app" })?.workspace).toBe("app");
  });
  it("is nothing when it is gone, so nothing is preselected", () => {
    expect(rememberedPlace(places, { machine: "local", root: "/code/old" })).toBeNull();
    expect(rememberedPlace(places, { machine: "gone", root: "/code/app" })).toBeNull();
    expect(rememberedPlace(places, undefined)).toBeNull();
  });
});

describe("where Start agent goes", () => {
  const places = startPlaces([machine()]);
  const saved = { machine: "local", root: "/code/app" };
  it("is the person's pick while it is still a place", () => {
    expect(chosenPlace(places, places[0]!, saved)?.root).toBe("/code/app");
  });
  it("is nothing when the pick stopped being a place, never another repository", () => {
    const gone = { machine: "local", root: "/code/old", workspace: "old", label: "old" };
    expect(chosenPlace(places, gone, saved)).toBeNull();
  });
  it("is the remembered place when nothing was picked", () => {
    expect(chosenPlace(places, null, saved)?.workspace).toBe("app");
  });
});
