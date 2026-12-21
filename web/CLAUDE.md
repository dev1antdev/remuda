# web

- The build's version is injected into the bundle (`__REMUDA_VERSION__`,
  from `REMUDA_VERSION` set by `make web`) and the roster answer carries
  the server's in `X-Remuda-Version`; a page older than its server shows
  a "new version — reload" pill. After a deploy, a stale tab is told.

- `web/public/sw.js` shows every push (Safari, Firefox and Chrome take a
  push that shows none for a silent one), after closing the notifications
  the push names in `withdraw` (the ones that no longer stand, see
  `internal/push/CLAUDE.md`; never its own tag), quietly beside a visible window
  and taken down again at once (`getNotifications({tag})`) when a window
  of ours has the focus, which shows the alert itself as a toast — never a
  test push, which stays; a window of ours is one on the page itself
  (`isPage`: never the editor's own tab under `/code/` or a file under
  `/api/`, which show no toast, nor a tap's target); every push is noted in IndexedDB (`remuda` /
  `kv` / `lastPush`: when, what, shown by the system or the page) and told
  to the open windows (`{type: "pushed"}`), for the alerts panel; tested
  in `app/serviceWorker.test.ts`; click → `select-pane` message to an open
  window or `openWindow(/?machine=&pane=)` — either way the pane opens in
  the lens the pref `open.lens` names (`app/openLens.ts`, tested:
  terminal by default, chat, or the lens the page was on; the choice in
  the alerts panel and the palette, synced between devices), through
  `actions.openPane`, which the Mac app's `select`, an Activity row and
  Alt+N use too; the sidebar and the tabs keep their own ways — a push naming a `panel` (a
  budget's, a limit's) → `open-panel` or `openWindow(/?panel=usage)` instead, which
  `Shell.tsx` and `url.ts` answer; a plan limit's offer (`offer` on the
  notification's data) has its `offer-run` button post `POST
  /api/limits/offers/{id}/run` — refused or unreachable, the Usage panel
  opens, where the offers stand; `pushsubscriptionchange`
  re-subscribes. `web/src/features/alerts/push.ts` is single-flight and re-registers on every
  load with permission granted — subscribing anew, the old endpoint named as
  `old_endpoint`, when the browser's subscription was made under another key
  than the server's (`resyncPush`, tested), since the push service refuses
  every push to it. Push needs a secure context: localhost or
  `tailscale serve` HTTPS; iPhone needs the home-screen app.

- `web/` — React + Vite + xterm.js SPA, embedded via `web/embed.go`
  (`go:embed all:dist`; `mermaid` for the agents' diagrams, pinned exact
  and split into chunks only a drawn diagram loads). Build with `make web` before `go build` (`vite.config.ts` keeps react, xterm and radix in chunks of their own,
  which a release leaves as they were, and `app/Overlays.tsx` fetches its dialogs and panels on first use); `npm
  test` runs Vitest on the pure modules (`*.test.ts` beside each; node,
  no DOM). **An effect never returns a promise**: React calls whatever an
  effect returns as its cleanup, and Chrome's `scrollIntoView`, `scrollTo`
  and `scrollBy` answer a promise where WebKit's answer nothing — an
  effect written as one expression around one crashed the page in Chrome
  alone (`lib/effects.test.ts` reads every source for it). Laid out by feature: `lib/` → `ui/` → `features/<name>/` (one
  folder per lens or panel, its server calls in its own `api.ts`) →
  `app/`; a dependency points down that list, and a feature never imports
  another feature's screens (its `api.ts` and pure modules, and the few
  shared pieces `agents/SendToAgent`, `files/target`, `usage/RetiredNotice`, `repos/PushHeldDialog`, are fine; from
  `app/` a feature takes only `store`, `current`, `act`, `pip`, `theme`).
  `features/terminal/engine/` is the terminal outside React (`engine.ts`
  wires `transport`, `modes`, `mouse`, `pointer`, `selection`, `layer`,
  `copy`, `osc52`, `links`, `paste`, `geometry`, `keys`, `search`); `Terminal.tsx` is the
  mount that owns one engine per pane (its `flavor`, `fontFamily` — the
  page's `--mono` stack from the pref `font.mono`, `monoStack` in
  `lib/look.ts` — and `fontSize` props re-apply live, the grid fitted
  again). **Paste**: xterm brackets a paste only once it has seen the app's
  DECSET 2004 — and a viewer that attaches later gets no replay, so it
  never sees Claude Code's "bracketed paste on" from startup and would
  paste a multi-line text raw (every newline an Enter: the prompt goes
  off line by line). `engine/modes.ts` notes whether 2004 ever passed
  and `engine/paste.ts`, when nobody knows, wraps a text with line breaks
  in `ESC[200~ … ESC[201~` itself (CRLF/LF → CR, as xterm does); a single line stays raw. the core's
  attach forwards the markers only to a pane that enabled the mode, so a
  plain `cat` sees none.
