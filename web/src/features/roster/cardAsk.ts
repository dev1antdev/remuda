// The workspace whose card details were asked for by hand — its ⋯ menu's Details on every device, a tap on its pull
// request on a touch screen — by "machine|workspace": the card opens them as a popover beside itself when it has no hover.

import { createStore } from "@/lib/store";

const asked = createStore<{ key: string | null }>({ key: null });

const detailsKey = (machineId: string, sessionId: string) => `${machineId}|${sessionId}`;

export const askDetails = (machineId: string, sessionId: string): void => asked.set({ key: detailsKey(machineId, sessionId) });

export const dropDetails = (): void => asked.set({ key: null });

export const useDetailsAsked = (machineId: string, sessionId: string): boolean => asked.use((s) => s.key === detailsKey(machineId, sessionId));
