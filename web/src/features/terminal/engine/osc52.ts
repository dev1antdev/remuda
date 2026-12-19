// OSC 52, a program's copy: the text reaches the browser's clipboard only after the person's own drag
// release in this pane and within two seconds of it. A mouse press prepares the write (the browser grants
// the clipboard at a gesture's start, not at its release), a drag release authorizes it, a click or a
// cancelled gesture drops it. Anything else is swallowed: a program in the pane can print OSC 52 whenever
// it likes, and the clipboard is the person's.

import type { Terminal } from "@xterm/xterm";
import { copyText } from "@/lib/host";

const MAX_BASE64 = 1_400_000; // a larger payload is no selection anyone copies by hand
export const WINDOW_MS = 2000; // how long after a drag release the program's OSC 52 is taken

// parseOsc52 reads the payload after `ESC ] 52 ;` — `Pc;Pd` — as the text it copies: null for no separator, a
// clear request, a read (`?`), an oversized or malformed payload, or bytes that are not UTF-8. Any Pc is taken:
// the browser has one clipboard.
export function parseOsc52(data: string): string | null {
  const at = data.indexOf(";");
  if (at < 0) return null;
  const payload = data.slice(at + 1);
  if (!payload || payload === "?" || payload.length > MAX_BASE64) return null;
  let raw: string;
  try {
    raw = atob(payload);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// PendingWrite is a browser write whose content settles later: settle answers whether the clipboard took it.
export type PendingWrite = { settle: (text: string) => Promise<boolean>; reject: () => void };

export type ClipboardGate = {
  prepare: () => void;
  authorize: () => void;
  cancel: () => void;
  offer: (text: string) => void; // an OSC 52 arrived: written only inside the window an authorized drag opened
};

// createGate is the clipboard's rule, apart from the browser: a press prepares, a drag release authorizes for
// WINDOW_MS, a click or a cancel drops; one write per authorization, and a refused write falls back to copyText,
// then says so. The clock, the timer, the pending write and the copy are given, so a test drives it without a DOM.
export function createGate({
  now,
  schedule,
  writePending,
  copyNow,
  onCopied,
  onFailed,
}: {
  now: () => number;
  schedule: (fn: () => void, ms: number) => () => void;
  writePending: () => PendingWrite | null;
  copyNow: (text: string) => Promise<boolean>;
  onCopied: (chars: number) => void;
  onFailed: () => void;
}): ClipboardGate {
  let pending: PendingWrite | null = null;
  let until = 0;
  let stop: (() => void) | null = null;

  const disarm = () => {
    if (stop) stop();
    stop = null;
    until = 0;
  };
  const drop = () => {
    if (pending) pending.reject();
    pending = null;
  };
  const fallback = (text: string) => {
    void copyNow(text).then((ok) => (ok ? onCopied(text.length) : onFailed()));
  };
  return {
    prepare() {
      disarm();
      drop();
      pending = writePending();
    },
    authorize() {
      disarm();
      until = now() + WINDOW_MS;
      stop = schedule(() => {
        stop = null;
        until = 0;
        drop();
      }, WINDOW_MS);
    },
    cancel() {
      disarm();
      drop();
    },
    offer(text) {
      if (!until || now() > until) return;
      disarm();
      const p = pending;
      pending = null;
      if (!p) {
        fallback(text);
        return;
      }
      void p.settle(text).then((ok) => (ok ? onCopied(text.length) : fallback(text)));
    },
  };
}

// prepareWrite starts a browser write with its text still to come, at a press, where the activation is granted.
// Null where the browser cannot take one; a refused write answers false at settle, which falls back to copyText.
function prepareWrite(): PendingWrite | null {
  if (!(window.isSecureContext && "ClipboardItem" in window && navigator.clipboard?.write)) return null;
  let handOver!: (blob: Blob) => void;
  let dropIt!: (reason: unknown) => void;
  const content = new Promise<Blob>((resolve, reject) => {
    handOver = resolve;
    dropIt = reject;
  });
  let alive = true;
  let handed = false;
  let done: ((ok: boolean) => void) | null = null;
  try {
    navigator.clipboard.write([new ClipboardItem({ "text/plain": content })]).then(
      () => {
        alive = false;
        if (handed) done?.(true);
      },
      () => {
        alive = false;
        if (handed) done?.(false);
      },
    );
  } catch {
    return null;
  }
  return {
    settle: (text) =>
      new Promise<boolean>((resolve) => {
        if (!alive) {
          resolve(false);
          return;
        }
        handed = true;
        done = resolve;
        handOver(new Blob([text], { type: "text/plain" }));
      }),
    reject: () => {
      if (alive) {
        alive = false;
        dropIt(new Error("dropped"));
      }
    },
  };
}

export function installOsc52(term: Terminal, { onCopied, onFailed }: { onCopied: (chars: number) => void; onFailed: () => void }): { prepare: () => void; authorize: () => void; cancel: () => void; dispose: () => void } {
  const gate = createGate({
    now: () => Date.now(),
    schedule: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
    writePending: prepareWrite,
    copyNow: copyText,
    onCopied,
    onFailed,
  });
  const handler = term.parser.registerOscHandler(52, (data) => {
    const text = parseOsc52(data);
    if (text !== null) gate.offer(text);
    return true;
  });
  return {
    prepare: () => gate.prepare(),
    authorize: () => gate.authorize(),
    cancel: () => gate.cancel(),
    dispose: () => {
      handler.dispose();
      gate.cancel();
    },
  };
}
