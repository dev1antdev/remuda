import { describe, expect, it } from "vitest";
import { afterCancel, countdown, pairingOutcome } from "./pairing";

describe("countdown", () => {
  it("shows minutes and seconds, rounding up so 0:01 holds until the end", () => {
    expect(countdown(600000)).toBe("10:00");
    expect(countdown(581000)).toBe("9:41");
    expect(countdown(400)).toBe("0:01");
    expect(countdown(0)).toBe("0:00");
    expect(countdown(-5000)).toBe("0:00");
  });
});

describe("pairingOutcome", () => {
  it("waits until the server says how the code ended, and never reads a clock", () => {
    expect(pairingOutcome(null)).toBeNull();
    expect(pairingOutcome(undefined)).toBeNull();
    expect(pairingOutcome({ state: "waiting" })).toBeNull();
    expect(pairingOutcome({ state: "used", device: "Safari on iPhone" })).toEqual({ kind: "paired", device: "Safari on iPhone" });
    expect(pairingOutcome({ state: "expired" })).toEqual({ kind: "expired" });
    expect(pairingOutcome({ state: "gone" })).toEqual({ kind: "gone" });
  });
});

describe("afterCancel", () => {
  it("hides a cancel that worked, and reports a sign-in, expiry or loss that came first", () => {
    expect(afterCancel({ cancelled: true, state: "gone" })).toEqual({ kind: "cancelled" });
    expect(afterCancel({ cancelled: false, state: "used", device: "Safari on iPhone" })).toEqual({ kind: "paired", device: "Safari on iPhone" });
    expect(afterCancel({ cancelled: false, state: "expired" })).toEqual({ kind: "expired" });
    expect(afterCancel({ cancelled: false, state: "gone" })).toEqual({ kind: "gone" });
    expect(afterCancel({ cancelled: false, state: "waiting" })).toEqual({ kind: "gone" });
  });
});
