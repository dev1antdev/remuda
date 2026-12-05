import { describe, expect, it } from "vitest";
import { chatKey, validatorFor, type ChatRead } from "./memory";

describe("chatKey", () => {
  const lens = { machineId: "gog", paneId: "w1:p1", sessionId: null, dir: "/work/app" };

  it("is the same for the lens, the files rail and the warm-up of one pane's live conversation", () => {
    const warmup = { machineId: "gog", paneId: "w1:p1", sessionId: null, dir: "/work/app" };
    const rail = { machineId: "gog", paneId: "w1:p1", sessionId: null, dir: "/work/app", last: undefined, subagent: undefined };
    expect(chatKey(lens)).toBe(chatKey(warmup));
    expect(chatKey(lens)).toBe(chatKey(rail));
  });

  it("tells another session, a last and a subagent apart", () => {
    const key = chatKey(lens);
    expect(chatKey({ ...lens, sessionId: "abc" })).not.toBe(key);
    expect(chatKey({ ...lens, last: 4 })).not.toBe(key);
    expect(chatKey({ ...lens, subagent: "agent-1" })).not.toBe(key);
    expect(chatKey({ ...lens, dir: "/work/other" })).not.toBe(key);
  });
});

describe("validatorFor", () => {
  const read: ChatRead = { key: "k1", body: { sessions: [], turns: [] }, etag: '"v1"' };

  it("gives the ETag of the body on screen while it is the current conversation's", () => {
    expect(validatorFor(read, "k1")).toBe('"v1"');
  });

  it("sends nothing for a body of another conversation, or for none", () => {
    expect(validatorFor(read, "k2")).toBeNull();
    expect(validatorFor(null, "k1")).toBeNull();
  });

  it("never names a newer read another consumer kept under the same key", () => {
    const newer: ChatRead = { key: "k1", body: { sessions: [], turns: [] }, etag: '"v2"' };
    // what is on screen is read; what the memory holds for the key is never asked for
    expect(validatorFor(read, "k1")).toBe('"v1"');
    expect(validatorFor(newer, "k1")).toBe('"v2"');
  });
});
