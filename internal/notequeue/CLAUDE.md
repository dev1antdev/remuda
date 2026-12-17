# internal/notequeue

- `internal/notequeue/` — **the notes queued for a pane's agent, one queue for
  every device** (tested): by machine, folder (cleaned in its own spelling,
  `rpath`) and pane id, kept in `notequeue.json` in the state dir (0600, a
  damaged file logged once and read as none) as `{"seq", "queues": [...]}`.
  `MaxNotes` 50 per pane (the 51st is refused with `ErrFull`, never silently
  dropping the oldest), `MaxText` 64 KB a note after trimming, ids of
  `[A-Za-z0-9_-]` up to 64.
  - **Revision** (`Queue.Version`, decimal): a store-wide counter that only
    grows, saved with the queues, seeded on `Open` with the later of the saved
    counter and the clock so it never repeats — even for a queue emptied and
    refilled, or a lost file. Bumped on every content change (add, edit,
    order, drop, removal after a send), never on a no-op or a state-only change.
    `Order` and `Send` carry it; a mismatch is `ErrStale`.
  - **Base text**: `Edit` and `Drop` carry the note's text as the device saw it
    (`base`, trimmed); another device's edit since is `ErrEdited`. An add
    elsewhere does not refuse them.
  - **Idempotent adds**: `Add` skips an id already queued, in the tombstones
    (sent or dropped ids, newest `MaxGone` 200) or in the move receipts (ids
    ever added with `moved`, kept for good), so a replay adds nothing.
  - **The one send**: `Send(k, version, ids, deliver, untouched)` composes
    `Numbered` in queue order (one note as it is, several as `1. …` with later
    lines indented; also used for a send-all), marks the notes `sending` and
    **saves before `deliver` runs** (a failed save refuses the send with
    nothing delivered); `deliver` runs once, never under the lock; then `nil`
    removes the notes and tombstones them, an error `untouched` accepts clears
    the mark, anything else marks them `uncertain`. `Open` reads a saved
    `sending` as `uncertain` (remuda stopped mid-send). An uncertain note can
    never be sent or edited from the queue again (`ErrUncertain`) — only moved,
    dropped or put back in the box; the person re-sends from the box.
  - `OnChange(machine, pane)` fires after the lock is released on every
    change, the reservation and its outcome included; `internal/app` wires it to
    `live.Hub.QueueChanged` (topic `queue`).
  - Routes (`internal/server/notequeue.go`, the person's alone — not a viewer
    link, not an agent key, and `GET /api/queue` is in neither allow list):
    `GET /api/queue?machine&dir&pane` → `Queue {version, notes}`;
    `POST /api/queue/add {machine, dir, pane, notes, moved?}`,
    `/edit {…, id, base, text}`, `/order {…, version, ids}`,
    `/drop {…, id, base}` → `{queue}`; `/send {…, version, ids}` →
    `{sent, queue}`, delivering through `sessions.Input.Submit` (the core's
    rules: `sessions.Untouched` says a refusal typed nothing) and noting the
    send in the activity. 400 the caller's mistake (`ErrNoPane`, `ErrBadID`,
    `ErrEmpty`, `ErrTooLong`), 409 with `{error, queue}` the queue's
    (`ErrStale`, `ErrEdited`, `ErrSending`, `ErrUncertain`, `ErrFull`), 404 an
    unknown machine, 500 a failed save, 400/502 a delivery the core refused.
  - The page (`web/src/features/chat/useQueue.ts`) reads with `useQuery`,
    reloads on the `queue` event, and moves a device's old localStorage queue
    (`remuda.queue:<m>|<d>|<p>`) into it one note at a time, shrinking the
    legacy key as each id is acknowledged; notes over 64 KB stay there until
    the person presses *Put them in the box*.
