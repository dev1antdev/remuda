// QueueList is the notes queued for the pane's agent, above the composer, one queue for every device: each sent on
// its own or all as one numbered message, only on a press; a note is edited in its own row (its place and id kept),
// moved up or down, put back into the box or dropped from its ⋯ menu. A note still being sent waits, and one whose
// send may have gone is marked and cannot be sent from the queue again.

import { useEffect, useRef, useState } from "react";
import { Icon, Menu, Tip } from "@/ui";
import { lostEdit, noteLine } from "./queue";
import type { QueuedNote } from "./api";
import { t, tn } from "@/lib/i18n";

type Editing = { id: string; original: string; text: string; stale: boolean };

export function QueueList({ notes, busy, onSend, onSave, onMove, onToBox, onDrop, onLost }: {
  notes: QueuedNote[];
  busy: boolean;
  onSend: (notes: QueuedNote[]) => void;
  onSave: (id: string, base: string, text: string) => Promise<"saved" | "edited" | "refused">;
  onMove: (id: string, by: -1 | 1) => void;
  onToBox: (note: QueuedNote) => void;
  onDrop: (note: QueuedNote) => void;
  onLost: (text: string) => void;
}) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const current = editing ? notes.find((n) => n.id === editing.id) : undefined;
  // after an edit was refused as changed elsewhere, the base of the next save is the newer text the queue now holds
  const base = editing ? (editing.stale && current && !current.state ? current.text : editing.original) : "";

  useEffect(() => {
    if (!editing) return;
    const el = field.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // the note being edited can leave the queue meanwhile (sent or dropped on another device)
  useEffect(() => {
    if (!editing) return;
    const how = lostEdit(notes, { id: editing.id, original: base, text: editing.text });
    if (how === "keep") return;
    const text = editing.text;
    setEditing(null);
    if (how === "to-box") onLost(text);
  }, [notes]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!editing || saving) return;
    if (!editing.text.trim() || editing.text.trim() === base.trim()) return;
    const { id, text, original } = editing;
    setSaving(true);
    try {
      const out = await onSave(id, base, text);
      if (out === "saved") setEditing(null);
      else if (out === "edited")
        setEditing((open) => (open && open.id === id ? { ...open, original, stale: true } : open));
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (note: QueuedNote) => setEditing({ id: note.id, original: note.text, text: note.text, stale: false });

  return (
    <div className="chat-queue" aria-label={t("Notes queued for the agent")}>
      <div className="chat-queue-head">
        <Icon name="inbox" size={12} />
        <span className="chat-queue-count">{tn(notes.length, "{n} note queued for the agent — nothing goes until you send it", "{n} notes queued for the agent — nothing goes until you send them")}</span>
        {notes.length > 1 && (
          <button type="button" className="btn sm" disabled={busy || notes.some((n) => !!n.state)} onClick={() => onSend(notes)}>
            {t("Send all as one message")}
          </button>
        )}
      </div>
      {notes.map((note, index) => {
        if (editing && editing.id === note.id) {
          return (
            <div key={note.id} className="chat-queue-row chat-queue-edit">
              <textarea
                ref={field}
                className="chat-queue-field"
                aria-label={t("Edit the note")}
                value={editing.text}
                rows={Math.min(6, Math.max(1, editing.text.split("\n").length))}
                spellCheck={false}
                onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setEditing(null);
                    return;
                  }
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void save();
                  }
                }}
              />
              {editing.stale && current && (
                <div className="chat-queue-conflict">
                  {t("Changed on another device to:")} {noteLine(current)}
                </div>
              )}
              <div className="chat-queue-actions">
                <button type="button" className="btn sm" onClick={() => setEditing(null)}>
                  {t("Cancel")}
                </button>
                <button type="button" className="btn sm primary" disabled={saving || !editing.text.trim() || editing.text.trim() === base.trim()} onClick={() => void save()}>
                  {t("Save")}
                </button>
              </div>
            </div>
          );
        }
        const line = noteLine(note);
        const more = note.text.length > line.length;
        const sending = note.state === "sending";
        const uncertain = note.state === "uncertain";
        return (
          <div key={note.id} className="chat-queue-row">
            <button
              type="button"
              className="linkish chat-queue-text"
              title={`${note.text}\n\n${t("Click to edit it here")}`}
              disabled={!!editing || busy || sending || uncertain}
              onClick={() => startEdit(note)}
            >
              {line}
              {more && <span className="chat-queue-more"> …</span>}
            </button>
            {uncertain ? (
              <Tip text={t("It may already have reached the agent: check the chat, then drop it or put it back in the box")}>
                <span className="chat-queue-uncertain">{t("May have gone")}</span>
              </Tip>
            ) : (
              <button type="button" className="btn sm" disabled={busy || sending} onClick={() => onSend([note])}>
                {sending ? t("Sending…") : t("Send")}
              </button>
            )}
            <Menu
              label={t("Edit, move or drop this note")}
              items={[
                { label: t("Edit"), icon: "edit", disabled: !!editing || busy || sending || uncertain, onSelect: () => startEdit(note) },
                { label: t("Move up"), icon: "chevron-up", disabled: busy || sending || index === 0, onSelect: () => onMove(note.id, -1) },
                { label: t("Move down"), icon: "chevron-down", disabled: busy || sending || index === notes.length - 1, onSelect: () => onMove(note.id, 1) },
                { label: t("Put back in the box"), icon: "inbox", disabled: busy || sending, onSelect: () => onToBox(note) },
                { sep: true },
                { label: t("Drop"), icon: "trash", danger: true, disabled: busy || sending, onSelect: () => onDrop(note) },
              ]}
              tip={t("Edit, move or drop this note")}
              trigger={
                <button type="button" className="icon-btn sm" aria-label={t("Edit, move or drop this note")} disabled={busy}>
                  <Icon name="more" size={12} />
                </button>
              }
            />
          </div>
        );
      })}
    </div>
  );
}
