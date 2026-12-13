# internal/quick

- `internal/quick/` — saved prompts (`quick.json`, `GET/PUT /api/quick`,
  the list replaced whole), each for every folder or one `dir`; the chat
  composer offers them under ⚡ and edits them in a dialog; a text may
  carry `{dir}`, `{branch}` and `{file}` (`chat/quickvars.ts`, tested:
  `needs` / `expand`), filled on the pick by `expandPrompt` in
  QuickPrompts.tsx — the pane's folder, its branch through one
  `GET /api/review` only when the text wants it, and the file last opened
  in the viewer (store field `lastFile`, set by `openFile`); one the page
  cannot fill stays as written. The composer
  also dictates through the browser's own `SpeechRecognition` (nothing
  passes through remuda) and every assistant turn has **forward** — the
  turn's text, headed "From <workspace on machine>:", to another agent
  through `features/agents/SendToAgent.tsx`, the one dialog Tasks, Chat, the review and the project tree share (the tree's with `ask`, `about` and `compose`: a question in place of the message, the file under it, the answer put into what goes)
  (`send.targets` pref remembers the last target per key). **Message several agents** (`features/agents/BroadcastDialog.tsx`, the
  palette and the ✉ in the sidebar head, dialog kind `broadcast`): tick the
  agents — All / Working / Resting pick by status, an agent asking a question
  is never picked — one text goes to each in turn through `/api/submit`, and
  the dialog says how each went; a refusal is shown, never retried or queued
  (`broadcast.ts` the pure part, tested).
