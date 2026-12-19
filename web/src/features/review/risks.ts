// A selected file's collisions in words for the note above its diff: which lines of the base branch touch, with which
// workspace; which of the two should land first is the order sentence, read on demand. The pure part, tested; the
// peer's name is the caller's.

import type { Collision, Overlap } from "@/features/roster/api";
import { t } from "@/lib/i18n";

// FileCollision is one collision as this file sees it: the other checkout and the file's overlap
export type FileCollision = { collision: Collision; overlap: Overlap };

// fileCollisions lists every collision that changes this file, the same-lines ones first — this file's own overlap
// says whether the lines touch, not the collision's other files
export function fileCollisions(collisions: Collision[] | undefined, path: string): FileCollision[] {
  const items: FileCollision[] = [];
  for (const collision of collisions ?? []) {
    for (const overlap of collision.files) if (overlap.path === path) items.push({ collision, overlap });
  }
  return [...items.filter((item) => item.overlap.lines), ...items.filter((item) => !item.overlap.lines)];
}

// fileCollisionLine is the note's one line: where in the base branch the lines touch — the whole file, a line, a
// range — or that only the file or other lines are shared
export function fileCollisionLine({ collision, overlap }: FileCollision, peer: string): string {
  if (overlap.bases) return t("{peer} changes this file too; their bases differ.", { peer });
  if (overlap.lines && !overlap.from) return t("{peer} changes the same lines of this file.", { peer });
  if (overlap.lines) {
    const to = overlap.to ?? overlap.from;
    return overlap.from === to
      ? t("Line {line} of {main} also changes in {peer}.", { line: overlap.from, main: collision.main, peer })
      : t("Lines {from}–{to} of {main} also change in {peer}.", { from: overlap.from, to, main: collision.main, peer });
  }
  return t("{peer} changes this file too, on other lines.", { peer });
}
