// The "Pair a new device" row of Settings › Devices: makes a short-lived, single-use code a new browser types on its
// sign-in page, shows it once with a countdown and Cancel, and asks the server, by the code's id, how it ended — a
// sign-in announced with the new device's name, its ten minutes run out, or it stopped working.

import { useEffect, useRef, useState } from "react";
import { actions } from "@/app/store";
import { useNow } from "@/lib/clock";
import { useQuery } from "@/lib/query";
import { errMsg } from "@/lib/text";
import { cancelPairingCode, fetchPairingState, makePairingCode, type PairingState } from "./api";
import { afterCancel, countdown, pairingOutcome, type PairingOutcome } from "./pairing";
import { t } from "@/lib/i18n";

type Shown = { id: string; code: string; ends: number };
type Ending = PairingOutcome | { kind: "cancelled" };

export default function PairDevice({ onPaired }: { onPaired: () => void }) {
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);

  const make = () => {
    if (busy || shown) return;
    setBusy(true);
    makePairingCode().then(
      ({ id, code, seconds }) => {
        setBusy(false);
        setShown({ id, code, ends: Date.now() + seconds * 1000 });
      },
      (e) => {
        setBusy(false);
        actions.notify(errMsg(e), { error: true });
      },
    );
  };

  return (
    <>
      <div className="settings-row device-row">
        <span>
          {t("Pair a new device")}
          <small>{t("A code that signs one more browser in as yours, without the token. It works once, within ten minutes.")}</small>
        </span>
        <button type="button" className="btn sm" disabled={busy || shown !== null} onClick={make}>
          {t("Make a code")}
        </button>
      </div>
      {shown && <ShownCode key={shown.id} shown={shown} onPaired={onPaired} onHide={() => setShown(null)} />}
    </>
  );
}

function ShownCode({ shown, onPaired, onHide }: { shown: Shown; onPaired: () => void; onHide: () => void }) {
  const { id, code, ends } = shown;
  const now = useNow(1000);
  const [cancelling, setCancelling] = useState(false);
  const done = useRef(false);
  const { data } = useQuery<PairingState>(() => fetchPairingState(id), [id], { every: 2000, enabled: !cancelling });

  const finish = (ending: Ending) => {
    if (done.current) return;
    done.current = true;
    if (ending.kind === "paired") {
      actions.notify(t("{device} signed in", { device: ending.device }), { brief: true });
      onPaired();
    } else if (ending.kind === "expired") {
      actions.notify(t("The pairing code expired"), { brief: true });
    } else if (ending.kind === "gone") {
      actions.notify(t("The pairing code no longer works"), { brief: true });
    }
    onHide();
  };

  useEffect(() => {
    if (cancelling || done.current) return;
    const ending = pairingOutcome(data);
    if (ending) finish(ending);
  });

  const cancel = () => {
    if (cancelling || done.current) return;
    setCancelling(true);
    cancelPairingCode(id).then(
      (answer) => finish(afterCancel(answer)),
      (e) => {
        actions.notify(errMsg(e), { error: true });
        setCancelling(false);
      },
    );
  };

  return (
    <div className="settings-row device-row viewer-link-row">
      <span className="device-head">{t("Pairing code")}</span>
      <small>
        {t("On the new device, open this remuda and type the code on its sign-in page. It works once; {time} left.", {
          time: countdown(ends - now),
        })}
      </small>
      <span className="viewer-link">
        <code>{code}</code>
        <button type="button" className="btn ghost sm" disabled={cancelling} onClick={cancel}>
          {t("Cancel")}
        </button>
      </span>
    </div>
  );
}
