// Which files of the Changes lens the person marked viewed on this device: a mark counts only while the file's blob
// is the one seen then, a file unchanged since the last look counts already, and no mark ever moves the saved
// baseline — that moves only on Mark reviewed or a verdict.

import type { ReviewFile } from "./api";

// ViewedMarks is the device's marks: a path and the blob it was viewed at
export type ViewedMarks = Record<string, string>;

// ViewedState is where one file stands: counted as unchanged since the last look, marked at its current content, not
// marked yet, or a file that cannot be marked (no blob recorded for it)
export type ViewedState = "baseline" | "marked" | "open" | "none";

export function viewedState(file: ReviewFile, marks: ViewedMarks, blobs: Record<string, string> | undefined): ViewedState {
  if (!file.fresh) return "baseline";
  const blob = blobs?.[file.path];
  if (!blob) return "none";
  return marks[file.path] === blob ? "marked" : "open";
}

export function viewedCount(files: readonly ReviewFile[], marks: ViewedMarks, blobs: Record<string, string> | undefined): { viewed: number; total: number } {
  let viewed = 0;
  for (const file of files) {
    const state = viewedState(file, marks, blobs);
    if (state === "baseline" || state === "marked") viewed += 1;
  }
  return { viewed, total: files.length };
}

// toggleViewed sets or clears the mark of one path at its blob, and drops the marks of files no longer listed
export function toggleViewed(marks: ViewedMarks, path: string, blob: string, listed: readonly string[]): ViewedMarks {
  const next: ViewedMarks = {};
  for (const [key, value] of Object.entries(marks)) if (listed.includes(key)) next[key] = value;
  if (next[path] === blob) delete next[path];
  else next[path] = blob;
  return next;
}
