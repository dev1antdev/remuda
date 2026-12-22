// useKeys sends keys into a pane through the chat lens's route, one request, and says why when they did not reach it.

import { useState } from "react";
import { sendKeys } from "@/features/roster/api";
import { errMsg } from "@/lib/text";

export function useKeys(machineId: string, paneId: string): { keys: (keys: string[]) => Promise<boolean>; error: string | null; clear: () => void } {
  const [error, setError] = useState<string | null>(null);
  const keys = (list: string[]) =>
    sendKeys(machineId, paneId, list).then(
      () => {
        setError(null);
        return true;
      },
      (e) => {
        setError(errMsg(e));
        return false;
      },
    );
  return { keys, error, clear: () => setError(null) };
}
