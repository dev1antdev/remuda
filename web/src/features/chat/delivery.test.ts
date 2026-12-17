import { describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import type { SendReceipt, Turn } from "./api";
import {
  ASK_EVERY,
  CHECKING_FOR,
  EMPTY,
  GIVE_UP,
  MAX_TRACKED,
  MARGIN,
  READ_EVERY,
  READ_SLOW,
  RECOVER_AFTER,
  TAIL,
  afterAnswer,
  afterRead,
  afterReceipt,
  begin,
  deliveryKey,
  due,
  excerpt,
  lastTurns,
  newId,
  normalize,
  remove,
  retryAsk,
  tick,
  timesSaid,
  trim,
  update,
  updateIf,
  type DeliveryState,
  type Tracked,
} from "./delivery";

setLang("en");

const userTurn = (text: string): Turn => ({ role: "user", parts: [{ type: "text", text }] });
const saidOnce: Turn[] = [userTurn("hello"), { role: "assistant", parts: [{ type: "text", text: "hi" }] }];
const T0 = 1_000_000_000;
const bound = { session: "s1", turns: saidOnce };

function sending(over: Partial<Tracked> = {}): Tracked {
  const { record } = begin(EMPTY, { id: "id1", text: "hello", dir: "/w", boot: "boot1", live: null }, T0);
  return { ...record, ...over };
}

function receipt(over: Partial<SendReceipt> = {}): SendReceipt {
  return { state: "pending", uptime: 100, kept: 900, boot: "boot1", ...over };
}

describe("the delivery helpers", () => {
  it("newId is 32 lowercase hex digits and differs each time", () => {
    expect(newId()).toMatch(/^[0-9a-f]{32}$/);
    expect(newId()).not.toBe(newId());
  });
  it("normalize trims and collapses whitespace runs", () => {
    expect(normalize("  run \n\t tests  ")).toBe("run tests");
    expect(normalize("a\n\nb")).toBe("a b");
  });
  it("excerpt is one line cut at 60 characters", () => {
    expect(excerpt("hello\n  world")).toBe("hello world");
    expect(excerpt(Array(80).fill("a").join(""))).toBe(Array(60).fill("a").join("") + "…");
  });
  it("deliveryKey names the pref per machine, folder and pane", () => {
    expect(deliveryKey("local", "/w/app", "w1:p1")).toBe("delivery:local|/w/app|w1:p1");
  });
  it("lastTurns takes the tail", () => {
    expect(lastTurns(saidOnce, 1)).toEqual([saidOnce[1]]);
    expect(lastTurns(saidOnce, TAIL)).toBe(saidOnce);
  });
});

describe("timesSaid", () => {
  it("counts the person's words in user turns and queued messages, never another agent's or near misses", () => {
    const turns: Turn[] = [
      userTurn("run  tests"),
      { role: "user", parts: [{ type: "text", text: "look" }, { type: "text", text: "[image]" }] },
      { role: "user", parts: [{ type: "text", text: "a" }, { type: "text", text: "b" }] },
      {
        role: "assistant",
        parts: [
          { type: "queued", text: "also the README" },
          { type: "queued", text: "peer says", from: "general-purpose" },
        ],
      },
      userTurn("run tests please"),
    ];
    expect(timesSaid(turns, "run tests")).toBe(1);
    expect(timesSaid(turns, "look")).toBe(1);
    expect(timesSaid(turns, "a b")).toBe(1);
    expect(timesSaid(turns, "also the README")).toBe(1);
    expect(timesSaid(turns, "peer says")).toBe(0);
    expect(timesSaid(turns, "run tests please")).toBe(1);
    expect(timesSaid(turns, "run")).toBe(0);
  });
});

describe("begin", () => {
  it("writes a sending record before the request, bound to the live conversation with its count", () => {
    const { state, record } = begin(EMPTY, { id: "a1", text: "  hello \n", dir: "/w", boot: "boot1", live: bound }, T0);
    expect(record.text).toBe("hello");
    expect(record.at).toBe(T0);
    expect(record.phase).toBe("sending");
    expect(record.shown).toBe("checking");
    expect(record.boot).toBe("boot1");
    expect(record.session).toBe("s1");
    expect(record.before).toBe(1);
    expect(record.notes).toBeUndefined();
    expect(state.tracked).toEqual([record]);
    expect(state.recent).toEqual([{ text: "hello", at: T0 }]);
  });

  it("keeps the queue's note ids", () => {
    const { record } = begin(EMPTY, { id: "a2", text: "x", dir: "/w", notes: ["n1", "n2"], live: null }, T0);
    expect(record.notes).toEqual(["n1", "n2"]);
  });

  it("leaves the session unbound when the live conversation is not the pane's own or is stale, and when this device sent the same text recently", () => {
    const { record } = begin(EMPTY, { id: "a3", text: "hello", dir: "/w", live: null }, T0);
    expect(record.session).toBeUndefined();
    expect(record.before).toBeUndefined();

    const first = begin(EMPTY, { id: "a4", text: "hello", dir: "/w", live: bound }, T0).state;
    // the same text again within 30 minutes: the transcript cannot tell the two apart
    const again = begin(first, { id: "a5", text: "hello", dir: "/w", live: bound }, T0 + 60_000);
    expect(again.record.session).toBeUndefined();
    expect(again.record.before).toBeUndefined();
    // another text stays bound, and drops the oldest of the recent ones once the list is full
    const other = begin(first, { id: "a6", text: "world", dir: "/w", live: bound }, T0 + 60_000);
    expect(other.record.session).toBe("s1");
    expect(other.record.before).toBe(0);
    // past 30 minutes the same text is told apart again
    const later = begin(first, { id: "a7", text: "hello", dir: "/w", live: bound }, T0 + 30 * 60_000 + 1);
    expect(later.record.session).toBe("s1");
  });

  it("drops the oldest past MAX_TRACKED", () => {
    let state: DeliveryState = EMPTY;
    for (let i = 0; i < MAX_TRACKED + 2; i++) state = begin(state, { id: `r${i}`, text: `t${i}`, dir: "/w", live: null }, T0 + i).state;
    expect(state.tracked.map((r) => r.id)).toEqual(["r2", "r3", "r4", "r5", "r6"]);
  });
});

describe("afterAnswer", () => {
  it("a lost answer moves a sending record to asking and ignores a taken-over one", () => {
    const out = afterAnswer(sending(), "lost", T0 + 1);
    expect(out).toEqual({ kind: "next", record: expect.objectContaining({ phase: "asking", step: 0, next: T0 + 1 + ASK_EVERY[0]! }) });
    expect(afterAnswer(sending({ phase: "asking" }), "lost", T0 + 1)).toEqual({ kind: "ignore" });
  });

  it("a direct refusal while sending is thrown, and ignored once taken over", () => {
    expect(afterAnswer(sending(), { direct: "no agent" }, T0)).toEqual({ kind: "refused", error: "no agent" });
    expect(afterAnswer(sending({ phase: "asking" }), { direct: "no agent" }, T0)).toEqual({ kind: "ignore" });
  });

  it("a delivery counts whichever state the record is in", () => {
    expect(afterAnswer(sending(), { state: "delivered" }, T0)).toEqual({ kind: "delivered" });
    expect(afterAnswer(sending({ phase: "asking" }), { state: "delivered" }, T0)).toEqual({ kind: "delivered" });
  });

  it("a refusal or a paste with a state settles a sending record with its words", () => {
    expect(afterAnswer(sending(), { state: "refused", error: "busy" }, T0)).toEqual({ kind: "refused", error: "busy" });
    expect(afterAnswer(sending(), { state: "pasted", error: "paste" }, T0)).toEqual({ kind: "refused", error: "paste" });
    expect(afterAnswer(sending({ phase: "asking" }), { state: "refused", error: "busy" }, T0)).toEqual({ kind: "ignore" });
  });

  it("an unconfirmed answer sends a bound sending record to reading, and a taken-over one is left alone", () => {
    const { record } = begin(EMPTY, { id: "id1", text: "hello", dir: "/w", live: bound }, T0);
    const out = afterAnswer(record, { state: "unconfirmed", error: "lost mid-send" }, T0 + 5);
    expect(out).toEqual({
      kind: "next",
      record: expect.objectContaining({ phase: "reading", shown: "checking", readFrom: T0 + 5, next: T0 + 5, error: "lost mid-send", session: "s1" }),
    });
    expect(afterAnswer({ ...record, phase: "asking" }, { state: "unconfirmed", error: "x" }, T0)).toEqual({ kind: "ignore" });
  });
});

describe("afterReceipt", () => {
  const asking = (over: Partial<Tracked> = {}) => sending({ phase: "asking", step: 0, next: T0 + 1, boot: "boot1", ...over });
  const boundAsking = (over: Partial<Tracked> = {}) => {
    const { record } = begin(EMPTY, { id: "id1", text: "hello", dir: "/w", boot: "boot1", live: bound }, T0);
    return { ...record, phase: "asking" as const, step: 0, next: T0 + 1, ...over };
  };

  it("pending asks again on the backoff, staying at 15 s", () => {
    const out = afterReceipt(asking(), receipt({ state: "pending" }), T0 + 2000);
    expect(out).toEqual({ kind: "tracking", record: expect.objectContaining({ phase: "asking", step: 1, next: T0 + 2000 + ASK_EVERY[1]! }) });
    const late = afterReceipt(asking({ step: 9, next: T0 }), receipt({ state: "pending" }), T0 + 2000);
    expect(late.kind === "tracking" && late.record.next).toBe(T0 + 2000 + ASK_EVERY[ASK_EVERY.length - 1]!);
  });

  it("delivered settles the record", () => {
    expect(afterReceipt(asking(), receipt({ state: "delivered" }), T0)).toEqual({ kind: "delivered" });
  });

  it("refused and pasted settle the record with the server's words and no more checks", () => {
    const refused = afterReceipt(asking(), receipt({ state: "refused", error: "agent busy" }), T0);
    expect(refused).toEqual({ kind: "tracking", record: expect.objectContaining({ shown: "refused", error: "agent busy", next: undefined }) });
    const pasted = afterReceipt(asking(), receipt({ state: "pasted", error: "pasted, no Enter" }), T0);
    expect(pasted).toEqual({ kind: "tracking", record: expect.objectContaining({ shown: "pasted", error: "pasted, no Enter", next: undefined }) });
  });

  it("unconfirmed reads the transcript, keeping the words for the unconfirmed notice", () => {
    const out = afterReceipt(boundAsking(), receipt({ state: "unconfirmed", error: "connection lost" }), T0 + 5000);
    expect(out).toEqual({
      kind: "tracking",
      record: expect.objectContaining({ phase: "reading", shown: "checking", readFrom: T0 + 5000, next: T0 + 5000, error: "connection lost" }),
    });
  });

  it("an unknown id is proven unsent only when the same process served it and its lifetime still holds from the record", () => {
    const now = T0 + 60_000;
    const proven = afterReceipt(boundAsking(), receipt({ state: "unknown", kept: 900 }), now);
    expect(proven).toEqual({
      kind: "tracking",
      record: expect.objectContaining({ shown: "refused", error: "Your message did not reach remuda: nothing was sent.", next: undefined }),
    });
    // the boundary: inside kept - MARGIN is proven, at it is not
    const inside = afterReceipt(boundAsking({ at: now - (900_000 - MARGIN) + 1 }), receipt({ state: "unknown", kept: 900 }), now);
    expect(inside.kind === "tracking" && inside.record.shown).toBe("refused");
    const edge = afterReceipt(boundAsking({ at: now - (900_000 - MARGIN) }), receipt({ state: "unknown", kept: 900 }), now);
    expect(edge).toEqual({ kind: "tracking", record: expect.objectContaining({ phase: "reading", shown: "checking", next: now }) });
    // another process: a restart may have forgotten the receipt
    const restarted = afterReceipt(boundAsking(), receipt({ state: "unknown", boot: "other" }), now);
    expect(restarted).toEqual({ kind: "tracking", record: expect.objectContaining({ phase: "reading", shown: "checking", next: now }) });
    // the boot unknown at the send: no proof
    const noBoot = afterReceipt(boundAsking({ boot: undefined }), receipt({ state: "unknown" }), now);
    expect(noBoot).toEqual({ kind: "tracking", record: expect.objectContaining({ phase: "reading", shown: "checking" }) });
    // an unbound record reads nothing: unconfirmed at once
    const unbound = afterReceipt(asking(), receipt({ state: "unknown", boot: "other" }), now);
    expect(unbound).toEqual({ kind: "tracking", record: expect.objectContaining({ phase: "reading", shown: "unconfirmed", next: undefined }) });
  });
});

describe("afterRead", () => {
  const reading = (over: Partial<Tracked> = {}): Tracked => {
    const { record } = begin(EMPTY, { id: "id1", text: "hello", dir: "/w", boot: "boot1", live: bound }, T0);
    return { ...record, phase: "reading" as const, readFrom: T0, shown: "checking" as const, next: T0, ...over };
  };
  const reply = (turns: Turn[], over: { session_id?: string; etag?: string | null } = {}) => ({ session_id: "s1", turns, etag: '"e1"', ...over });

  it("a rising count in the same session is a delivery", () => {
    expect(afterRead(reading(), reply([userTurn("hello"), userTurn("hello")]), T0 + 5000)).toEqual({ kind: "delivered" });
  });

  it("a mismatched session id is no evidence", () => {
    const out = afterRead(reading(), reply([userTurn("hello"), userTurn("hello")], { session_id: "s2" }), T0 + 5000);
    expect(out).toEqual({ kind: "tracking", record: expect.objectContaining({ phase: "reading", shown: "checking", next: T0 + 5000 + READ_EVERY, etag: '"e1"' }) });
  });

  it("an unchanged count or a 304 is no evidence and reads again 5 s on, 30 s once unconfirmed", () => {
    const same = afterRead(reading(), reply([userTurn("hello")]), T0 + 5000);
    expect(same).toEqual({ kind: "tracking", record: expect.objectContaining({ next: T0 + 5000 + READ_EVERY }) });
    const unchanged = afterRead(reading(), null, T0 + 5000);
    expect(unchanged).toEqual({ kind: "tracking", record: expect.objectContaining({ next: T0 + 5000 + READ_EVERY }) });
    const slow = afterRead(reading({ shown: "unconfirmed" }), null, T0 + 5000);
    expect(slow).toEqual({ kind: "tracking", record: expect.objectContaining({ next: T0 + 5000 + READ_SLOW }) });
  });

  it("keeps the last ETag and asks with it", () => {
    const first = afterRead(reading({ etag: '"e0"' }), null, T0 + 5000);
    expect(first.kind === "tracking" && first.record.etag).toBe('"e0"');
    const next = afterRead(reading(), reply([userTurn("hello")], { etag: '"e2"' }), T0 + 5000);
    expect(next.kind === "tracking" && next.record.etag).toBe('"e2"');
  });

  it("an unbound record reads nothing and settles unconfirmed", () => {
    const out = afterRead(sending({ phase: "reading", next: T0 }), reply([userTurn("hello"), userTurn("hello")]), T0);
    expect(out).toEqual({ kind: "tracking", record: expect.objectContaining({ shown: "unconfirmed", next: undefined }) });
  });
});

describe("tick and due", () => {
  const reading = (over: Partial<Tracked> = {}): Tracked => {
    const { record } = begin(EMPTY, { id: "id1", text: "hello", dir: "/w", boot: "boot1", live: bound }, T0);
    return { ...record, phase: "reading" as const, readFrom: T0, shown: "checking" as const, next: T0, ...over };
  };

  it("a 304-only history reaches unconfirmed at 120 s", () => {
    let r = reading();
    for (let now = T0; now <= T0 + CHECKING_FOR + READ_EVERY; now += READ_EVERY) {
      r = tick(r, now);
      if (r.next !== undefined && r.next <= now) {
        const out = afterRead(r, null, now);
        if (out.kind === "tracking") r = out.record;
      }
    }
    expect(r.shown).toBe("unconfirmed");
  });

  it("nothing is due past 30 minutes and an unconfirmed record stays unconfirmed", () => {
    const r = tick(reading({ next: T0 + READ_EVERY }), T0 + GIVE_UP + 1);
    expect(r.shown).toBe("unconfirmed");
    expect(r.next).toBeUndefined();
    const plan = due({ tracked: [r], recent: [] }, T0 + GIVE_UP + 2);
    expect(plan.asks).toEqual([]);
    expect(plan.reads).toEqual([]);
    expect(plan.wake).toBeNull();
  });

  it("a refused or pasted record is not turned unconfirmed by the deadline", () => {
    expect(tick(sending({ shown: "refused", next: undefined }), T0 + GIVE_UP + 1).shown).toBe("refused");
    expect(tick(sending({ shown: "pasted", next: undefined }), T0 + GIVE_UP + 1).shown).toBe("pasted");
  });

  it("a sending record is taken over after 30 s only when no live tab holds it, then asks on the backoff", () => {
    const { state, record } = begin(EMPTY, { id: "id1", text: "hello", dir: "/w", live: null }, T0);
    const early = due(state, T0 + RECOVER_AFTER - 1);
    expect(early.state.tracked[0]!.phase).toBe("sending");
    expect(early.wake).toBe(T0 + RECOVER_AFTER);

    const held = due(state, T0 + RECOVER_AFTER + 1, new Set([record.id]));
    expect(held.state.tracked[0]!.phase).toBe("sending");
    expect(held.wake).toBeNull();

    const taken = due(state, T0 + RECOVER_AFTER + 1);
    const moved = taken.state.tracked[0]!;
    expect(moved.phase).toBe("asking");
    expect(moved.step).toBe(0);
    expect(moved.next).toBe(T0 + RECOVER_AFTER + 1 + ASK_EVERY[0]!);
    expect(taken.asks).toEqual([]);
    expect(taken.wake).toBe(moved.next);

    const asking = due(taken.state, moved.next!);
    expect(asking.asks.map((r) => r.id)).toEqual([record.id]);
    expect(asking.state).toBe(taken.state); // nothing moved: the same state
  });

  it("a reading record with a bound session is read when due", () => {
    const r = reading();
    const plan = due({ tracked: [r], recent: [] }, T0);
    expect(plan.reads.map((x) => x.id)).toEqual(["id1"]);
  });

  it("keeps the same state when nothing moved", () => {
    const state: DeliveryState = { tracked: [reading()], recent: [] };
    const plan = due(state, T0);
    expect(plan.state).toBe(state);
  });
});

describe("state operations", () => {
  it("update and updateIf change only their record and leave an untouched state alone", () => {
    let state = begin(EMPTY, { id: "a", text: "a", dir: "/w", live: null }, T0).state;
    state = begin(state, { id: "b", text: "b", dir: "/w", live: null }, T0 + 1).state;
    const moved = update(state, "a", (r) => retryAsk(r, T0 + 10));
    expect(moved.tracked.find((r) => r.id === "a")!.step).toBe(1);
    expect(moved.tracked.find((r) => r.id === "b")).toBe(state.tracked[1]);
    expect(updateIf(state, "a", "asking", (r) => retryAsk(r, T0))).toBe(state); // not asking: untouched
    expect(update(state, "missing", (r) => retryAsk(r, T0))).toBe(state);
    expect(remove(state, "missing")).toBe(state);
  });

  it("trim drops records past 24 h and recent texts past 30 min", () => {
    const old = begin(EMPTY, { id: "old", text: "old text", dir: "/w", live: null }, 0).state;
    const fresh = begin(old, { id: "new", text: "new text", dir: "/w", live: null }, 100_000).state;
    expect(trim(fresh, 100_000)).toBe(fresh);
    // past 30 minutes the old recent text goes; records stay
    const afterRecent = trim(fresh, 1_800_001);
    expect(afterRecent.recent.map((r) => r.text)).toEqual(["new text"]);
    expect(afterRecent.tracked.map((r) => r.id)).toEqual(["old", "new"]);
    // past 24 hours the old record goes too
    const afterDay = trim(fresh, 86_400_001);
    expect(afterDay.tracked.map((r) => r.id)).toEqual(["new"]);
    expect(afterDay.recent).toEqual([]);
  });

  it("two tabs' writes by id keep each other's records", () => {
    // tab B's cached copy before tab A's send
    const start = begin(EMPTY, { id: "old", text: "first", dir: "/w", live: null }, T0).state;
    // tab A adds its new send to the pref
    const afterA = begin(start, { id: "fresh", text: "second", dir: "/w", live: null }, T0 + 1).state;
    // tab B updates the old record by id through a read-modify-write of the pref as it stands now, never from its
    // stale copy; both records are still there
    const afterB = update(afterA, "old", (r) => retryAsk(r, T0 + 2));
    expect(afterB.tracked.map((r) => r.id)).toEqual(["old", "fresh"]);
    // the old pattern (computing from the stale copy and writing it whole) would have lost the new record
    expect(update(start, "old", (r) => retryAsk(r, T0 + 2)).tracked.map((r) => r.id)).toEqual(["old"]);
  });
});
