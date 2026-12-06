import { describe, expect, it } from "vitest";
import { showAs, viewOf } from "./view";

describe("viewOf", () => {
  const base = { initialized: true, running: false, version: "0.37.1" };
  it("shows a failed read first", () => {
    expect(viewOf({ ...base, running: true }, "no answer")).toBe("unreachable");
  });
  it("waits for the first answer", () => {
    expect(viewOf(undefined, "")).toBe("loading");
  });
  it("reads each state in order", () => {
    expect(viewOf({ ...base, running: true }, "")).toBe("running");
    expect(viewOf({ ...base, running: false, migrate: true }, "")).toBe("migrate");
    expect(viewOf({ initialized: false, running: false }, "")).toBe("absent");
    expect(viewOf({ ...base, initialized: false }, "")).toBe("init");
    expect(viewOf(base, "")).toBe("stopped");
  });
});

describe("showAs", () => {
  it("frames the dashboard on the page's own host", () => {
    expect(showAs("http://127.0.0.1:7330/", "127.0.0.1", "http:")).toBe("frame");
    expect(showAs("https://box.ts.net:7330/", "box.ts.net", "https:")).toBe("frame");
  });
  it("opens a tab for an address no frame-source can spell", () => {
    expect(showAs("http://[::1]:7330/", "[::1]", "http:")).toBe("tab");
  });
  it("says elsewhere when the dashboard answers on another name", () => {
    expect(showAs("https://box.ts.net:7330/", "100.64.0.2", "http:")).toBe("elsewhere");
  });
  it("says unsupported under a tunnel that carries the page and not the cockpit's ports", () => {
    expect(showAs("http://127.0.0.1:7330/", "127.0.0.1", "https:")).toBe("unsupported");
  });
});
