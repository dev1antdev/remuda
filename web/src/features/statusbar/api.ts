// The status bar's server call: the machine's load as its terminals make it.

import { getJSON, withMachine } from "@/lib/http";
import type { Usage } from "./load";

export const fetchLoad = (machineId: string): Promise<Usage> => getJSON(withMachine("/api/resources", machineId));
