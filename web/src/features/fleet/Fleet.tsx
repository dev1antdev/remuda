// The Fleet place: every machine of the fleet as a card — state, what it carries, who runs there, what is out of date
// with the one button that answers it, its ⋯ menu — then Fleet setup, how every machine is set up side by side, as the
// page's second section. It reads the machines' load only while it is on screen. A viewer link sees the cards drawn from
// the roster alone, read-only, and no setup table.

import { useEffect, useRef, useState } from "react";
import { actions, app } from "@/app/store";
import { useMachineOrder } from "@/features/roster/useMachineOrder";
import { useRoster } from "@/features/roster/useRoster";
import { concerns } from "@/features/roster/concerns";
import { useSharing } from "@/features/roster/useSharing";
import UpdatesDialog from "@/features/updates/Updates";
import { t } from "@/lib/i18n";
import { Empty, Icon, Notice } from "@/ui";
import FleetSetup from "./FleetSetup";
import MachineCard from "./MachineCard";

const serverVersion = __REMUDA_VERSION__ === "dev" ? undefined : __REMUDA_VERSION__;

export default function Fleet() {
  const { machines, latest, viewOnly, loaded } = useRoster();
  const share = useSharing();
  const order = useMachineOrder(machines, !viewOnly);
  const at = app.use((s) => s.fleetAt);
  const setup = useRef<HTMLDivElement>(null);
  const [release, setRelease] = useState(false);
  const local = machines.find((m) => m.id === "local");
  const out = concerns(local?.health, latest, serverVersion, false, [], viewOnly).find((c) => c.key === "release");
  // a Fleet setup asked for from elsewhere (the palette, a machine's menu) is scrolled to once
  useEffect(() => {
    if (at !== "setup" || viewOnly) return;
    setup.current?.scrollIntoView({ block: "start" });
    actions.fleetShown();
  }, [at, viewOnly, loaded]);
  return (
    <main className="fleet">
      <div className="fleet-head">
        <div className="fleet-title">
          <h1>{t("Fleet")}</h1>
          <p className="dim">{t("Every machine your agents run on, and how each is doing.")}</p>
        </div>
        {!viewOnly && (
          <div className="fleet-head-actions">
            <button type="button" className="btn" onClick={() => actions.openDialog({ kind: "update-everywhere" })}>
              <Icon name="refresh-cw" size={14} /> {t("Update everywhere…")}
            </button>
            <button type="button" className="btn" onClick={() => actions.openDialog({ kind: "machine" })}>
              <Icon name="plus" size={14} /> {t("Add a PC…")}
            </button>
          </div>
        )}
      </div>
      {out && (
        <Notice tone="info" className="fleet-release">
          <span>{share.redact(out.text)}</span>
          {!viewOnly && out.update && (
            <button type="button" className="btn sm" onClick={() => setRelease(true)}>
              {t("Download & install")}
            </button>
          )}
        </Notice>
      )}
      {release && local && <UpdatesDialog machine={local} what="remuda-release" onClose={() => setRelease(false)} />}
      {machines.length === 0 ? (
        <Empty icon="server" title={loaded ? t("No machine yet.") : t("Reading the machines…")} hint={loaded && !viewOnly ? t("Add a PC to run agents on it too.") : undefined} />
      ) : (
        <div className="fleet-cards">
          {order.shown.map((machine, i) => (
            <MachineCard
              key={machine.id}
              machine={machine}
              latest={latest}
              serverVersion={serverVersion}
              viewOnly={viewOnly}
              step={order.canMove ? { first: i === 0, last: i === order.shown.length - 1, move: (by) => order.step(machine.id, by) } : undefined}
            />
          ))}
        </div>
      )}
      {!viewOnly && (
        <div ref={setup} className="fleet-setup-host">
          <FleetSetup />
        </div>
      )}
    </main>
  );
}
