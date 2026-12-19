import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "@/lib/i18n";
import type { Health } from "./api";
import { concerns, updateLabel } from "./concerns";

const health = (over: Partial<Health>): Health => ({ at: "2026-10-13T10:00:00Z", disk_free_gb: 100, disk_used_pct: 40, load1: 0.5, ...over }) as Health;
const keys = (list: ReturnType<typeof concerns>) => list.map((c) => c.key);

describe("concerns", () => {
  it("is empty without vitals, and when everything is current", () => {
    expect(concerns(undefined, undefined, "v0.5.0", false)).toEqual([]);
    expect(concerns(health({ claude: "2.1.325" }), { at: "", claude: "2.1.325" }, "v0.5.0", false)).toEqual([]);
  });
  it("offers every agent that is out on one line, picked in the Update… window", () => {
    const h = health({ claude: "2.1.325", codex: "0.40.0", kimi: "2.0.0" });
    const list = concerns(h, { at: "", claude: "2.2.0", codex: "0.41.0", kimi: "2.1.1" }, "v0.5.0", false);
    expect(keys(list)).toEqual(["agents"]);
    expect(list[0]).toEqual({
      key: "agents",
      text: "Claude Code 2.2.0 is out (2.1.325 here); Codex 0.41.0 is out (0.40.0 here); Kimi Code 2.1.1 is out (2.0.0 here)",
      update: "pick",
    });
  });
  it("counts OpenCode with the agents, in its place after Kimi Code", () => {
    const h = health({ opencode: "2.6.3", codex: "0.40.0" });
    const list = concerns(h, { at: "", opencode: "2.6.4", codex: "0.41.0" }, "v0.5.0", false);
    expect(list).toEqual([{ key: "agents", text: "Codex 0.41.0 is out (0.40.0 here); OpenCode 2.6.4 is out (2.6.3 here)", update: "pick" }]);
    expect(concerns(health({ opencode: "2.6.4" }), { at: "", opencode: "2.6.4" }, "v0.5.0", false)).toEqual([]);
  });
  it("keeps Claude Code's status fault on its own row and names the newest of every other agent under it", () => {
    const old = health({ claude: "2.1.323", codex: "0.40.0" });
    const list = concerns(old, { at: "", claude: "2.1.330", codex: "0.41.0" }, "v0.9.0", false);
    expect(keys(list)).toEqual(["claude", "agents"]);
    expect(list[0]).toEqual({ key: "claude", text: "Claude Code 2.1.323 tells remuda-core no status: its agents show none until it is 2.1.325 or later", update: "claude" });
    expect(list[1]?.text).toBe("Codex 0.41.0 is out (0.40.0 here)");
    expect(list[1]?.update).toBe("pick");
  });
  it("says that a Claude Code older than 2.1.325 tells remuda-core no status, its update the same button", () => {
    const old = health({ claude: "2.1.323", remuda_core: "rc 0.2.0" });
    const latest = { at: "", claude: "2.1.330" };
    expect(concerns(old, latest, "v0.9.0", false, [], false)).toEqual([
      { key: "claude", text: "Claude Code 2.1.323 tells remuda-core no status: its agents show none until it is 2.1.325 or later", update: "claude" },
    ]);
    expect(concerns(health({ claude: "2.1.325", remuda_core: "rc 0.2.4" }), latest, "v0.9.0", false)[0]?.text).toBe("Claude Code 2.1.330 is out (2.1.325 here)");
    expect(concerns(health({ claude: "2.1.325", remuda_core: "rc 0.2.0" }), { at: "", claude: "2.1.325" }, "v0.9.0", false, [], false)).toEqual([]);
  });
  it("says first, on a remote whose vitals find no remuda-core, that it is not installed, its button the Install row", () => {
    const list = concerns(health({ claude: "2.1.325" }), { at: "", claude: "2.1.325" }, "v0.9.0", true, [], false);
    expect(list[0]).toEqual({ key: "core", text: "remuda-core is not installed", bad: true, update: "core" });
    expect(updateLabel("core")).toBe("Install");
    expect(keys(concerns(health({ claude: "2.1.325", remuda_core: "rc 0.2.4" }), undefined, "v0.9.0", true))).not.toContain("core");
    expect(keys(concerns(health({ claude: "2.1.325" }), undefined, "v0.9.0", false, [], false))).not.toContain("core");
    expect(keys(concerns(health({ error: "ssh: timeout" }), undefined, undefined, true, [], false))).toEqual(["err"]);
  });
  it("says the same to a viewer link's page, with no update to run, since the server refuses it every one", () => {
    const h = health({ claude: "2.1.0", disk_used_pct: 96 });
    const stopped = [{ pane: "w1:p1", agent: "claude", title: "api" }];
    const latest = { at: "", claude: "2.2.0" };
    const full = concerns(h, latest, "v0.9.0", false, stopped);
    const viewer = concerns(h, latest, "v0.9.0", false, stopped, true);
    expect(full.filter((c) => c.update).length).toBeGreaterThan(0);
    expect(viewer.map((c) => c.text)).toEqual(full.map((c) => c.text));
    expect(viewer.filter((c) => c.update)).toEqual([]);
    expect(viewer.find((c) => c.key === "disk")?.bad).toBe(true);
  });
  it("puts the chats a reboot stopped first, vitals or none, with a Resume", () => {
    const stopped = [{ pane: "w1:p1", agent: "claude", title: "api" }];
    expect(concerns(undefined, undefined, "v0.9.0", false, stopped)).toEqual([{ key: "stopped", text: "1 chat stopped with the reboot: Claude Code in api", update: "recover" }]);
    const list = concerns(health({}), { at: "" }, "v0.9.0", false, [...stopped, { pane: "w2:p1", agent: "codex", title: "web" }]);
    expect(keys(list)).toEqual(["stopped"]);
    expect(list[0]?.text).toBe("2 chats stopped with the reboot: Claude Code in api, Codex in web");
    expect(updateLabel("recover")).toBe("Resume…");
  });
  it("compares a remote's remuda with this one, and both with the newest release", () => {
    const remote = concerns(health({ remuda: "v0.4.0", remuda_core: "rc 0.2.4" }), { at: "", remuda: "v0.5.0" }, "v0.5.0", true);
    expect(keys(remote)).toEqual(["ui", "release"]);
    expect(keys(concerns(health({ remuda_core: "rc 0.2.4" }), undefined, "v0.5.0", true))).toEqual(["ui"]);
    expect(keys(concerns(health({}), { at: "", remuda: "v0.6.0" }, "v0.5.0", false))).toEqual(["release"]);
  });
  it("flags a full disk, bad from 95%", () => {
    expect(concerns(health({ disk_used_pct: 91 }), undefined, undefined, false)).toMatchObject([{ key: "disk", bad: false }]);
    expect(concerns(health({ disk_used_pct: 96 }), undefined, undefined, false)).toMatchObject([{ key: "disk", bad: true }]);
    expect(keys(concerns(health({ disk_free_gb: 4 }), undefined, undefined, false))).toEqual(["disk"]);
  });
  it("shows a read that failed outright as bad", () => {
    expect(concerns(health({ error: "ssh: timeout" }), undefined, undefined, true)).toMatchObject([{ key: "err", bad: true }]);
  });
  it("labels the button by what the update does", () => {
    expect(updateLabel("pick")).toBe("Update…");
    expect(updateLabel("claude")).toBe("Update");
    expect(updateLabel("remuda")).toBe("Deploy");
    expect(updateLabel("remuda-release")).toBe("Download & install");
    expect(updateLabel("restart-claude")).toBe("Restart");
  });
  describe("in Russian", () => {
    afterEach(() => setLang("en"));
    it("says what is out and labels the buttons in the page's language", () => {
      setLang("ru");
      const list = concerns(health({ claude: "2.1.325", code_server: "4.90.0" }), { at: "", claude: "2.2.0", code: "4.99.0" }, "v0.5.0", false);
      expect(list.map((c) => c.text)).toEqual(["Вышел Claude Code 2.2.0 (здесь 2.1.325)", "remuda теперь ставит code-server 4.99.0 (здесь 4.90.0)"]);
      expect(["pick", "claude", "remuda", "restart-claude"].map(updateLabel)).toEqual(["Обновить…", "Обновить", "Развернуть", "Перезапустить"]);
      expect(concerns(health({}), undefined, undefined, true, [], false)[0]?.text).toBe("remuda-core не установлен");
      expect(updateLabel("core")).toBe("Установить");
    });
  });
});
