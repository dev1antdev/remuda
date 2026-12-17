// The roster's contract with the server: the golden JSON of the Go test (internal/server/roster_golden_test.go) read
// against the page's hand-written types. Every key Go sends must be declared here, and every required field of the
// types must be in the answer; the constants below make tsc demand exactly the keys and optionality of each type, so a
// field added, removed or made optional in api.ts fails `make typecheck` until this file follows.

import { describe, expect, it } from "vitest";
import type { Machine, Pane, Roster, Session, Tab } from "./api";
import golden from "../../../../internal/server/testdata/roster.json?raw";

type Shape<T> = { [K in keyof T]-?: undefined extends T[K] ? "optional" : "required" };
type Level = "roster" | "machine" | "session" | "tab" | "pane";

const roster: Shape<Roster> = {
  machines: "required",
  agents: "required",
  version: "optional",
  latest: "optional",
  tailscale: "optional",
  feed: "optional",
  feed_rev: "optional",
  unread: "optional",
  budgets: "optional",
  jira: "optional",
  server: "optional",
  retirements: "optional",
  offers: "optional",
  withdrawn: "optional",
};

const machine: Shape<Machine> = {
  id: "required",
  label: "required",
  host: "optional",
  source: "optional",
  state: "required",
  error: "optional",
  reached: "optional",
  os: "optional",
  sessions: "required",
  health: "optional",
  awake: "optional",
  stopped: "optional",
  mac: "optional",
  limits: "optional",
  retiring: "optional",
  resuming: "optional",
  creating: "optional",
};

const session: Shape<Session> = {
  id: "required",
  name: "required",
  status: "required",
  active_tab_id: "required",
  worktree: "optional",
  dir: "optional",
  branch: "optional",
  sync: "optional",
  folder: "optional",
  icon: "optional",
  note: "optional",
  progress: "optional",
  review: "optional",
  collisions: "optional",
  muted_until: "optional",
  scratch: "optional",
  jira: "optional",
  ports: "optional",
  asleep: "optional",
  creating: "optional",
  tabs: "required",
};

const tab: Shape<Tab> = { id: "required", label: "required", number: "required", named: "required", status: "required", panes: "required" };

const pane: Shape<Pane> = {
  id: "required",
  title: "required",
  agent: "required",
  cwd: "required",
  focused: "required",
  status: "required",
  cols: "required",
  rows: "required",
  radar: "optional",
  usage: "optional",
  said: "optional",
  pr: "optional",
  limit: "optional",
  subagents: "optional",
  serves: "optional",
  asleep: "optional",
};

const shapes: Record<Level, Record<string, "required" | "optional">> = { roster, machine, session, tab, pane };

// unread are the keys the server sends on purpose and the page does not read, each with the reason it stays.
const unread: Record<Level, Record<string, string>> = {
  roster: {},
  machine: { core: "always true; a page of a release before Core 26g still reads it and would otherwise fall back to the screen terminal, gone since (internal/roster/roster.go)" },
  session: {},
  tab: {},
  pane: {},
};

// checkObject applies both halves of the contract at one level: what Go sent is declared, and what the type requires
// was sent.
function checkObject(level: Level, value: unknown) {
  expect(value, `${level} is not an object`).toBeTypeOf("object");
  expect(value, `${level} is null`).not.toBeNull();
  const sent = Object.keys(value as Record<string, unknown>);
  const declared = shapes[level];
  for (const key of sent) {
    if (!(key in declared) && !(key in unread[level])) {
      throw new Error(`${level}: the server sends "${key}", which the page's type does not declare — add it to ${level === "roster" ? "Roster" : level} in api.ts, or to unread with the reason it is not read`);
    }
  }
  for (const [key, kind] of Object.entries(declared)) {
    if (kind === "required" && !(key in (value as Record<string, unknown>))) {
      throw new Error(`${level}: the page's type requires "${key}", and the server did not send it`);
    }
  }
}

function objects(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

describe("the roster the server sends", () => {
  it("declares every key it sends at every level, and sends every required one", () => {
    const body = JSON.parse(golden) as Record<string, unknown>;
    checkObject("roster", body);
    for (const m of objects(body.machines)) {
      checkObject("machine", m);
      for (const s of objects((m as Record<string, unknown>).sessions)) {
        checkObject("session", s);
        for (const t of objects((s as Record<string, unknown>).tabs)) {
          checkObject("tab", t);
          for (const p of objects((t as Record<string, unknown>).panes)) checkObject("pane", p);
        }
      }
    }
  });
});
