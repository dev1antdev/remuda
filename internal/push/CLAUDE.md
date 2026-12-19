# internal/push

- `internal/push/` — Web Push (RFC 8291/8292 via webpush-go); `OnAlert` hands
  every alert to the activity feed as it fires. VAPID keys at
  `<config>/remuda/vapid.json` (a damaged file is an error, never a silent
  rotation — rotating orphans every device); subscriptions in
  `push-subscriptions.json`, 404/410 from the push service drops one. The
  scheduler is the point: `blocked` alerts after 10s, `done` (only from
  `working`) after 60s for turns ≥ 60s or 10s with `done:"always"`; **any
  status change on the pane cancels its pending alerts** — answered at the
  desk means no push — and a finish looked at through remuda before its
  push goes (`Service.Looked` = `radar.Tracker.Looked`: its chat, its
  terminal, a seen mark; the core's own focus does not count, nor a chat
  read from a page whose own document is hidden — `look=0` on `GET
  /api/chat`, `looksAtPane`, sent by `chatQuery` in
  `features/chat/api.ts`, tested on both sides: the Mac app polls on with
  its window closed, for its menu bar, and would have silenced every
  finish of the pane it last showed) is never pushed. Delays are vars so
  `push_test.go` can shrink them.
  **Notifications take themselves back** (`withdraw.go`, tested in
  `withdraw_test.go`, after Orca's desktop-notifications): an alert's tag
  names its episode — `machine|pane|kind|<moment it began>`, unix ms for
  a question or a finish (`episodeTag`), the watchdog's own episode key
  for its notes, so a reminder replaces its note and a later episode's
  never — while `Payload.Topic` stays the pane's, so a newer push still
  replaces an undelivered one at the push service. Every alert of a kind
  `standsWhile` knows (input and waiting while blocked, done while done,
  stuck and loop while working) is kept as standing with the devices it
  reached (`deliver`: never one inside its quiet hours), the newest
  `maxStanding` 500 for a day (`keepFor`); it is taken back
  (`withdrawals.take`) when the pane's status leaves the one it told of
  or the pane closes (`Service.moved`, first thing in `OnStatus`) and
  when its finish is looked at (`Service.Seen`, heard from
  `radar.Tracker.OnSeen`); an alert whose pane moved on, closed or was
  looked at while it still went out device by device is taken back as
  soon as it has (`withdrawals.stand` against the pane's `paneMark`,
  numbered in the order heard, newer than the `since` the alert was
  decided at; the marks kept a day). Then a socket device that takes withdrawals
  hears `{"type": "withdraw", "tags": [...]}` at once, else as it next
  connects (`OwedTo` / `Settle`); a browser is owed the tags for a day,
  the newest `maxOwed` 20 riding on every push it gets as
  `Payload.Withdraw` (Web Push carries nothing silent, so there is no
  withdraw push of its own); and the roster lists the day's withdrawals
  as `withdrawn` (`Service.Withdrawn`, the newest `maxWithdrawn` 50) for
  every page to close in its browser, `OnWithdraw` moving it. A tag
  raised again after it was taken back (a task's "asks first" note, no
  episode's) leaves the roster's list and the owed lists of the devices it
  reached (one inside its quiet hours still shows the old one, and is
  still owed it), whatever the new alert's kind — a task's finish or pull
  request shows under the tag its question was taken back by — and stands
  again when its kind does. Nothing is kept on disk: a
  restart forgets what stands.
  **Quiet hours** (`quiet.go`): a device's prefs may carry `quiet {from,
  to, tz}` — "HH:MM" by its own IANA zone, the zone database embedded so
  it loads on any host; `Normalize` drops a window that does not parse;
  every send goes through `deliver`, which skips a device whose window
  covers the moment of sending (`Quiet.Covers`: a window past midnight
  wraps, equal times are no window, an unknown zone reads as UTC) — the
  timers, the watchdog's `Notify` and the schedules' pushes alike, while `OnAlert` still records every one for the feed; a test
  push is sent regardless, since the person just pressed the button.
  The page re-reads the device's zone on every load (`readAlertPrefs`),
  so a window set at home fits the clock on a trip; the window last set
  is kept on the device (pref `alerts.quiet`) while the hours are off.
  `Notify` goes to the devices that want the watchdog's word — the
  review's "ready for another look" (`Kind: "review"`) rides on it too;
  one of kind `input` (a task's or an arena's agent asking first, a first
  prompt not delivered) to those that want the questions, as the page reads it —
  `Broadcast`
  to every device (the schedules' failures, a backup's); a `Payload` may
  name a `Panel` of the page (`usage`) for its tap to open instead of a
  pane.
  Routes: `GET /api/push` (public key), `POST/DELETE /api/push/subscribe`,
  `POST /api/push/test`, `POST /api/push/device {endpoint}` (whether this
  cockpit knows the browser's subscription, its prefs and its last
  delivery: `Service.Device`, the `Delivery` — when, what, the push
  service's answer — kept in memory by `sendNoted` for every send, a
  test's too, and forgotten with the device: its unsubscription, a
  rotation, a 404/410 on the way; `device_test.go`). A finish's `Payload.Worked` (and the
  feed entry's `Worked`) is the turn's seconds, so a page applies a
  device's "turns over a minute" itself. **Alerts on the page**
  (`features/alerts/onpage.ts`, tested: `wanted` — the device's switches
  as the server reads them: a question by `input`, a finish by `done` and
  the turn's length, what `push.Broadcast` sends every device (a
  schedule's word, a backup's failure) always, every other
  alert by `watchdog`, the person's own rows never — `newAlerts`,
  `alertOf`, `alertText`, `keepNewest`, at most `MAX_ON_PAGE` 3,
  `stillStanding`, `quietNow` as the server's `Quiet.Covers`;
  `useOnPageAlerts.ts` from Shell): the roster's `feed` id moves with
  every alert recorded (the live socket's `roster` event), and past the
  one the page saw, while it is in front, `/api/feed` is read and each new
  alert this device wants goes up as a toast in the corner (store field
  `alerts`, `addAlert` / `dismissAlert` / `setAlerts`; `toasts.tsx`: Open
  to the pane or, for a budget or a plan limit, the Usage panel; a question standing until opened, dismissed or no longer
  asked — the roster's radar no longer blocked, answered anywhere — the
  rest `LINGER_MS` 15 s, an `input` alert whose pane was never seen asking
  (a first prompt not delivered) among them; under the screen-sharing mode a hidden folder's
  alert says "hidden while sharing" for its words, as an Activity row;
  and a sound, the device's pick in the panel's Sound row — none, a
  chime for every alert, or, after Orchi's, a two-tone bell when an
  agent needs you (a question, the watchdog's three) and a short rising
  run when one finishes, the chime for the rest — at most one per
  `SOUND_GAP_MS` 1.5 s, the most pressing of a burst, silent inside the
  device's quiet hours: `features/alerts/sounds.ts` (tested on a
  stand-in context: `choiceOf` — pref `alerts.sounds`, the old switch
  `alerts.sound` read as the chime — `soundFor`, `due`, `notesOf` the
  scores, `play` each partial an oscillator through its own gain),
  `player.ts` (the audio context made or resumed inside a click or a
  key, `armSounds`, `ring`, `preview` for the
  row's play buttons, which are the gesture too), `SoundRow.tsx`,
  `useSoundChoice.ts`); the first roster only seeds, and neither the Mac app nor
  a viewer link shows them. **The notifications taken back come down here
  too** (`withdraw.ts`, tested: `staleOf`; `useWithdrawn.ts` from Shell):
  as the roster's `withdrawn` moves, and once as the page opens, the page
  closes every notification shown under those tags through the service
  worker's registration, so the morning's page clears the night's stale
  questions; not in the Mac app or for a viewer. A window on screen without the focus gets the
  toast and the system's notification, the latter quiet. **The alerts panel tells the truth about this device**
  (`DeviceStatus.tsx` over `device.ts`, tested: `browserOf`, `systemOf`,
  `blockedHelp` per browser, `systemHelp` per system — macOS's System
  Settings → Notifications, Windows' Settings → System → Notifications,
  Focus and Do not disturb — `deliveryWords`, `receivedWords`;
  `received.ts`: `readLastPush` from the service worker's IndexedDB,
  `onPushed`, `fetchDevice`, `chime`): the browser and system, the
  permission, whether this browser is subscribed to this cockpit (or holds
  a subscription it does not know), the last push sent with the push
  service's answer and the last received here; the finishes' choices read
  every finish / turns over a minute / never; Send a test puts a toast up
  on the page and, when subscribed, a system notification too.
  **Socket devices** (`socket.go`, tested): the
  Mac app is a device whose endpoint reads `socket:<32 hex>` and carries
  no keys; its prefs, label, quiet hours, test and listing are any
  device's, and `Send` hands its payloads to the `Sockets` hub instead of
  webpush — one live connection per endpoint (`Attach`, a second Attach
  replaces the first), `Deliver` without waiting into a buffer of 16, a
  device away or behind loses the alert (logged once an hour per
  endpoint; the activity feed is its catch-up, nothing is queued),
  `Close` on shutdown. `POST /api/push/socket {endpoint?, prefs?, label}`
  → `{endpoint}` mints one (default prefs input on, done long) or updates
  the one named (404 for an unknown), `GET /ws/alerts?endpoint=` streams
  its payloads as JSON text frames (`internal/server/alerts.go`: 404
  before the upgrade for an unknown device, 426 without one, pings every
  30 s, "remuda is stopping" on close, "another connection took this
  device" when replaced; with `withdraw=1` the hub's `Frame`s carry the
  withdrawals too, the ones owed while it was away first — a connection
  without it, an app from before them, never gets one, which it would
  show as a blank alert), `DELETE /api/push/subscribe` removes it.
  **A question is answered from the notification**
  (`asked.go`, tested): when the `input` push fires, `Service.Question`
  (wired in `internal/app`: the pane's screen through the machine's core
  client and `chat.ParseQuestion`) reads the dialog, and the payload goes
  out with the dialog's first line and its detail's first line as the
  body ("Bash command · rm -rf build"), the first two choices as
  `actions` `choice-0` / `choice-1` with their words cut to 24 runes as
  the titles, every choice in full as `choices` (`Question.Choices`) and
  the dialog's key as `dialog` (`chat.DialogKey`: a hash of its words with
  the spaces left out, so a resize that wraps them anew keeps it);
  one choice or none leaves the plain push, and so does a multi-select
  (`Question.Multi`: every row carries Claude Code's `[ ]` / `[✔]` box;
  Enter ticks the row under the cursor and a Submit row under the choices
  sends them, so no one tap answers it). A tap on a choice has the service worker post
  `POST /api/question/answer {machine, pane, index, label, dialog}` (the Mac
  app's Notifier the same) (`internal/server/answer.go`): the screen is read again and
  `chat.Answer` (answer.go, tested) refuses with a 409 when no dialog is
  there, when it is a multi-select, when its key is not `dialog` — a later
  permission prompt offers the same "Yes", and a notification left in the
  list must not approve it — or the choice at `index` no longer reads `label` — the worker
  then opens the page on the pane — else `chat.KeysTo` walks the cursor
  (`up` / `down` × n, `enter`) in one request, the pane's typing lock
  (`sessions.Input.Lock`) held from the screen read to the keys
  (`answerOnScreen`, tested), so two answers to one notification — two
  devices, a tap repeated — cannot both pass the check and the second's
  keys never land in the agent's next prompt; the card's own click path
  is unchanged. **Read aloud** (`features/alerts/voice.ts`,
  tested; `useVoice.ts`, called from Shell): with the switch in the
  alerts panel on (pref `alerts.voice` {on, voice}), this device speaks
  through the browser's own `speechSynthesis` — nothing passes through
  remuda — what an agent answered when it finishes (the roster's
  `said`), that one waits for the person, a watchdog note: only the
  changes seen while the page is open and in front, each once by a key
  per episode (`linesToSay`; the first roster only seeds), in the voice
  picked in the panel, else a Russian voice for Cyrillic text when the
  browser has one. **Webhooks** (`webhooks.go`, tested): the places the
  person named beside their devices — a Telegram bot (token and chat id,
  the Bot API's `sendMessage`), a Slack incoming webhook (`{text}`), an
  ntfy topic (the body, `Title` RFC 2047 encoded when not ASCII, `Click`
  the link, `Priority: high` for a question) or any address taking JSON
  (`Message`: kind, title, body, machine, pane, panel, link, at) — in
  `webhooks.json` (0600, with `base`, the page's address the links are
  built from: `Link` → `?machine=&pane=`, `?panel=` for a panel's). Every
  alert `record` hands to the feed goes to each enabled webhook whose
  `Kinds` include its `HookKind` (input → question, done → finish, the
  watchdog's three → watchdog, a collision (`internal/collisions`) → review, the rest by name: schedule, task,
  budget, limits, review, machine, backup, signin, tests (a pane's failed tests), trigger (one of
  the person's triggers, `internal/triggers`) — `HookKinds` is the one list, the page's
  picker must match it, `webhooks.test.ts` reads it off the Go file; a stored kind the list no longer has, the standup's
  `digest`, is dropped on the next save) outside its own quiet hours — a question 10 s after
  the block, called off when answered at the desk, every finish 10 s
  after, as the feed hears them — in a goroutine each, one try and one
  more on a network error or a 5xx, a 10 s timeout; the outcome
  (`last_ok`, `last_error`) is kept in memory for the panel and a
  failure logged once an hour per webhook, never with the address
  (`plainError` drops the URL a transport error names, since Telegram's
  holds the token). `Views` masks every secret (`has_token`, a URL cut
  to `scheme://host/…`) and `Replace` takes the list whole, keeping a
  stored token when none comes and the URL when the masked one comes
  back, so the page never holds a secret it did not type. Routes
  (`internal/server/webhooks.go`): `GET /api/webhooks`, `PUT
  /api/webhooks {base, hooks}`, `POST /api/webhooks/{id}/test` (sent
  whatever the kinds or the hours). The page: `features/alerts/
  WebhooksSection.tsx` at the foot of the alerts panel — the links'
  address with the tailnet's and this page's offered (`baseChoices`),
  the list with Test, Edit and Remove behind a confirm, the form (kind,
  name, token and chat or the address, the kinds as checkboxes with
  what each means, quiet hours by this device's zone, on/off);
  `webhooks.ts` the pure part, tested: `hookWords`, `outcomeWords`,
  `draftOf` / `hookOf` / `checkDraft`, `DEFAULT_KINDS` (everything but
  the finishes), `toggleKind`. **Muted workspaces** (`mutes.go`, tested):
  a folder on a machine silenced until a moment — `mutes.json` in the
  state dir, `Mutes.Mute` / `Unmute` / `Until` / `All`, an expired one
  dropped on read — and `Service.silenced(p)` asks `Service.Folder` (the
  app wires it to the watcher's snapshot: the pane's workspace folder)
  before a scheduled alert fires, before `Notify` and before `Broadcast`:
  a muted folder's panes send no push, no webhook and add no feed row,
  while the voice and the badge on the page go on reading the roster.
  Routes `GET/PUT/DELETE /api/mutes` (`internal/server/mutes.go`, tested:
  `{machine, dir, until}` RFC 3339, a past time or a machine the fleet
  does not know refused); the roster's `session.muted_until`; the page:
  `features/roster/mute.ts` (tested: `muteChoices` an hour and the next
  09:00 at least an hour away, `mutedUntil`, `leftWords`, `muteWords`),
  the workspace ⋯ menu's "Mute for an hour" / "Mute until tomorrow
  09:00" / "Unmute · 42 min left", and `MutedMark` (`rows.tsx`), the
  bell-off on the sidebar row with the time
  left in its tooltip.
