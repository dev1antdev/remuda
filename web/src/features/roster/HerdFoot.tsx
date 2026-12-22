// The herd's foot: how many machines the fleet has and how many are away, and the way to the Fleet place. Present for a
// viewer too, who reads the same words and opens the same page.

import { actions } from "@/app/store";
import { Icon } from "@/ui";
import { t, tn } from "@/lib/i18n";
import type { Machine } from "./api";

export function HerdFoot({ machines }: { machines: Machine[] }) {
  if (machines.length === 0) return null;
  const away = machines.filter((m) => m.state === "error").length;
  const connecting = machines.filter((m) => m.state === "connecting").length;
  const tone = away > 0 ? "is-error" : connecting > 0 ? "is-connecting" : "is-connected";
  const words = [tn(machines.length, "{n} machine", "{n} machines"), away > 0 ? t("{n} away", { n: away }) : ""].filter(Boolean).join(" · ");
  return (
    <div className="herd-foot">
      <span className={`machine-state ${tone}`} aria-hidden="true" />
      <span className="herd-foot-words">{words}</span>
      <button type="button" className="linkish herd-foot-fleet" onClick={() => actions.openFleet()}>
        <span className="herd-foot-fleet-word">{t("Fleet")}</span>
        <Icon name="chevron-right" size={12} />
      </button>
    </div>
  );
}
