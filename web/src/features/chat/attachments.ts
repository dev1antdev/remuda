import { useCallback, useEffect, useRef, useState } from "react";
import { fsStat, fileUrl, uploadFiles, type Upload } from "@/features/files/api";
import { t } from "@/lib/i18n";
import { errMsg } from "@/lib/text";
import { MAX_ATTACHMENTS, type SavedFile } from "./draft";

// Attachments: files from the phone's picker, the clipboard (a pasted
// screenshot) or a drop. Each is uploaded into the pane's folder at once; the
// agent only hears about it when the user sends the message that mentions it.

export { MAX_ATTACHMENTS };

export type Attachment = {
  id: string;
  name: string;
  file?: File;
  thumb: string | null; // object URL for images, or a file URL once restored
  upload: Upload | null;
  error: string | null;
};

const IMAGE = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;

export function useAttachments(machineId: string, paneId: string) {
  const [items, setItems] = useState<Attachment[]>([]);
  const seq = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const revoke = (list: Attachment[]) => list.forEach((a) => a.thumb && a.thumb.startsWith("blob:") && URL.revokeObjectURL(a.thumb));
  useEffect(() => () => revoke(itemsRef.current), []);

  const add = useCallback(
    async (files: File[]): Promise<Upload[]> => {
      if (files.length === 0) return [];
      // itemsRef, not a setItems updater: updaters run at render time and would see a stale count
      const batch = files.slice(0, Math.max(0, MAX_ATTACHMENTS - itemsRef.current.length));
      if (batch.length === 0) return [];
      const fresh: Attachment[] = batch.map((file) => ({
        id: `a${++seq.current}`,
        name: file.name,
        file,
        thumb: IMAGE.test(file.type) ? URL.createObjectURL(file) : null,
        upload: null,
        error: null,
      }));
      itemsRef.current = [...itemsRef.current, ...fresh]; // a second drop in the same tick sees these
      setItems((cur) => [...cur, ...fresh]);
      try {
        const ups = await uploadFiles(machineId, paneId, batch);
        setItems((cur) =>
          cur.map((a) => {
            const i = fresh.findIndex((f) => f.id === a.id);
            return i >= 0 ? { ...a, upload: ups[i] ?? null } : a;
          }),
        );
        // only the ones still wanted: a chip removed mid-upload must not come back as a mention in the draft
        const kept = new Set(itemsRef.current.map((a) => a.id));
        return ups.filter((_, i) => kept.has(fresh[i]!.id));
      } catch (e) {
        const msg = errMsg(e);
        setItems((cur) => cur.map((a) => (fresh.some((f) => f.id === a.id) ? { ...a, error: msg } : a)));
        return [];
      }
    },
    [machineId, paneId],
  );

  // restore brings back the uploaded files a kept draft mentions, every one, and flags any whose file is gone
  const restore = useCallback(
    (files: SavedFile[]) => {
      if (files.length === 0) return;
      const fresh = files.map((f) => ({
        source: f,
        item: {
          id: `a${++seq.current}`,
          name: f.name,
          thumb: f.upload.kind === "image" ? fileUrl(machineId, f.upload.path) : null,
          upload: f.upload,
          error: null,
        } as Attachment,
      }));
      itemsRef.current = [...itemsRef.current, ...fresh.map((f) => f.item)];
      setItems((cur) => [...cur, ...fresh.map((f) => f.item)]);
      for (const { source, item } of fresh) {
        void fsStat(machineId, paneId, source.upload.path).then(
          (info) => {
            if (info.kind !== "missing") return;
            // functional: the latest array may already hold an upload that completed meanwhile
            setItems((cur) => cur.map((a) => (a.id === item.id ? { ...a, error: t("The file is no longer there"), thumb: null } : a)));
          },
          () => {},
        );
      }
    },
    [machineId, paneId],
  );

  // remove and clear update the ref at once: an upload finishing a moment later checks it
  const remove = useCallback((id: string) => {
    revoke(itemsRef.current.filter((a) => a.id === id));
    itemsRef.current = itemsRef.current.filter((a) => a.id !== id);
    setItems(itemsRef.current);
  }, []);
  const clear = useCallback(() => {
    revoke(itemsRef.current);
    itemsRef.current = [];
    setItems([]);
  }, []);

  return { items, add, remove, clear, restore, uploading: items.some((a) => !a.upload && !a.error) };
}
