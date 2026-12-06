// Settings › skillshare: a machine's skillshare and its own dashboard. The dashboard is started at a press, runs on the
// machine, and is shown here framed by this page only; remuda never stops it, and the command that does is shown.

import { useState } from "react";
import UpdatesDialog from "@/features/updates/Updates";
import type { Machine } from "@/features/roster/api";
import { machineOptions } from "@/features/roster/options";
import { t } from "@/lib/i18n";
import { copyText, openUrl } from "@/lib/host";
import { usePref } from "@/lib/prefs";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { Icon, Notice, Select, Tip } from "@/ui";
import { openSkillshare, skillshareStatus, startSkillshare } from "./api";
import { showAs, viewOf } from "./view";

const MACHINE_PREF = "skillshare.machine";
const STOP = "SKILLSHARE_UI_BASE_PATH= skillshare ui stop --host 127.0.0.1 --port 7321";
const STOP_POWERSHELL = "$env:SKILLSHARE_UI_BASE_PATH=$null; skillshare ui stop --host 127.0.0.1 --port 7321";

export default function SkillshareSection({ machines }: { machines: Machine[] }) {
  const options = machineOptions(machines);
  const [kept, keep] = usePref<string>(MACHINE_PREF, "");
  const machineId = options.some((option) => option.value === kept) ? kept : (options[0]?.value ?? "");
  const machine = machines.find((m) => m.id === machineId);
  const name = machine?.label ?? machineId;
  const [updates, setUpdates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [frameKey, setFrameKey] = useState(0);

  const status = useQuery(() => (machineId ? skillshareStatus(machineId) : Promise.resolve(undefined)), [machineId], { enabled: !!machineId });
  const view = viewOf(status.data ?? undefined, status.error);
  const dashboard = useQuery(() => (machineId && status.data?.running ? openSkillshare(machineId) : Promise.resolve(undefined)), [machineId, status.data?.running], {
    enabled: !!machineId && !!status.data?.running,
  });
  const how = status.data?.running && dashboard.data ? showAs(dashboard.data.url, location.hostname, location.protocol) : null;
  const host = hostOf(dashboard.data?.url);

  if (!machineId) {
    return (
      <section className="settings-section skillshare-section">
        <p className="modal-hint">{t("No connected machine.")}</p>
      </section>
    );
  }

  const start = async () => {
    setFailure("");
    setBusy(true);
    try {
      const answer = await startSkillshare(machineId);
      status.mutate(() => answer);
    } catch (e) {
      setFailure(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const reload = () => {
    status.reload();
    dashboard.reload();
    setFrameKey((n) => n + 1);
  };

  return (
    <section className="settings-section skillshare-section">
      <div className="skillshare-bar">
        <Select
          value={machineId}
          options={options}
          onChange={(id) => {
            keep(id);
            setFailure("");
          }}
        />
        <span className="skillshare-version">{view === "running" && status.data?.version ? `skillshare ${status.data.version}` : ""}</span>
        {view === "running" && (
          <>
            {how !== "elsewhere" && how !== "unsupported" && (
              <Tip text={t("Open the dashboard in its own tab")}>
                <button type="button" className="icon-btn" aria-label={t("Open the dashboard in its own tab")} onClick={() => dashboard.data && openUrl(dashboard.data.url)}>
                  <Icon name="external-link" size={16} />
                </button>
              </Tip>
            )}
            <Tip text={t("Reload the dashboard: a fresh frame, when it lost its connection or shows a stale state")}>
              <button type="button" className="icon-btn" aria-label={t("Reload the dashboard")} onClick={reload}>
                <Icon name="refresh-cw" size={16} />
              </button>
            </Tip>
          </>
        )}
      </div>

      {view === "loading" && <p className="modal-hint">{t("Looking for skillshare on {machine}…", { machine: name })}</p>}

      {view === "unreachable" && (
        <>
          <Notice tone="error">{status.error}</Notice>
          <div className="skillshare-row">
            <button type="button" className="btn" onClick={status.reload}>
              {t("Check again")}
            </button>
          </div>
        </>
      )}

      {view === "absent" && (
        <>
          <p className="modal-hint">{t("skillshare is not installed on {machine}.", { machine: name })}</p>
          <div className="skillshare-row">
            <button type="button" className="btn primary" onClick={() => setUpdates(true)}>
              {t("Open Updates")}
            </button>
          </div>
        </>
      )}

      {view === "migrate" && (
        <p className="modal-hint">
          {t("An old ~/.config/skillshare folder is still on this machine. Run skillshare once in a terminal there so it moves it, then start the dashboard.")}
        </p>
      )}

      {view === "init" && (
        <>
          <p className="modal-hint">{t("skillshare is not set up on {machine} yet. Run this in a terminal there:", { machine: name })}</p>
          <Command text="skillshare init" />
        </>
      )}

      {view === "stopped" && (
        <>
          <p className="modal-hint">
            {t("Start runs skillshare's own dashboard there in the background, on 127.0.0.1:7321, and opens it here on a cockpit port of that machine's that only you can reach. The first start downloads its interface.")}
          </p>
          {failure && (
            <Notice tone="error">
              <pre className="skillshare-error">{failure}</pre>
            </Notice>
          )}
          <div className="skillshare-row">
            <button type="button" className="btn primary" disabled={busy} onClick={() => void start()}>
              {busy ? t("Starting…") : t("Start the dashboard")}
            </button>
          </div>
        </>
      )}

      {view === "running" && (
        <>
          {failure && (
            <Notice tone="error">
              <pre className="skillshare-error">{failure}</pre>
            </Notice>
          )}
          {dashboard.error && (
            <Notice tone="error">
              <pre className="skillshare-error">{dashboard.error}</pre>
            </Notice>
          )}
          {!dashboard.data && !dashboard.error && <p className="modal-hint">{t("Opening the dashboard…")}</p>}
          {how === "unsupported" && (
            <p className="modal-hint">
              {t("This remuda is reached through a tunnel (such as tailscale serve) that carries its page but not the cockpit ports the dashboard is served on. Use remuda's own tailnet mode (-tailscale), or open remuda at its plain address on this network, to see the dashboard.")}
            </p>
          )}
          {how === "elsewhere" && dashboard.data && (
            <p className="modal-hint">
              {t("This dashboard opens at {host}. The browser keeps remuda's sign-in per address: open remuda at {cockpit}, sign in there, and open Settings › skillshare from it.", {
                host,
                cockpit: dashboard.data.cockpit,
              })}{" "}
              <a href={dashboard.data.cockpit} target="_blank" rel="noreferrer">
                {dashboard.data.cockpit}
              </a>
            </p>
          )}
          {how === "tab" && dashboard.data && (
            <div className="skillshare-row">
              <button type="button" className="btn primary" onClick={() => dashboard.data && openUrl(dashboard.data.url)}>
                {t("Open the dashboard")}
              </button>
            </div>
          )}
          {how === "frame" && dashboard.data && (
            <iframe key={`${machineId}:${frameKey}`} className="skillshare-frame" src={dashboard.data.url} title={t("skillshare on {machine}", { machine: name })} />
          )}
          <p className="modal-hint">{t("It runs until {machine} restarts. To stop it now, run in a terminal there:", { machine: name })}</p>
          <Command text={STOP} />
          {machine?.os === "windows" && (
            <>
              <p className="modal-hint">{t("or in PowerShell:")}</p>
              <Command text={STOP_POWERSHELL} />
            </>
          )}
        </>
      )}

      {updates && machine && <UpdatesDialog machine={machine} onClose={() => setUpdates(false)} />}
    </section>
  );
}

// Command is a line to run on a machine, with a button that copies it.
function Command({ text }: { text: string }) {
  return (
    <div className="skillshare-command">
      <code>{text}</code>
      <button type="button" className="btn sm" onClick={() => void copyText(text)}>
        <Icon name="copy" size={14} /> {t("Copy")}
      </button>
    </div>
  );
}

// hostOf is a URL's hostname, "" when it does not parse.
function hostOf(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return new URL(raw).hostname;
  } catch {
    return "";
  }
}
