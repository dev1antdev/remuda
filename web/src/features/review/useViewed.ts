// The lens's per-file Viewed marks, kept on this device per folder and never sent anywhere: a mark follows the blob
// it was set at, so an edit by the agent clears it, and the saved baseline is left alone.

import { useMemo } from "react";
import { usePref } from "@/lib/prefs";
import type { Review, ReviewFile } from "./api";
import { toggleViewed, viewedCount, viewedState, type ViewedMarks, type ViewedState } from "./viewed";

export function useViewed(machineId: string, dir: string, review: Review | null) {
  const [marks, setMarks] = usePref<ViewedMarks>(`review.viewed:${machineId}|${dir}`, {});
  const files = review?.files;
  const blobs = review?.blobs;
  const listed = useMemo(() => (files ?? []).map((file) => file.path), [files]);
  const stateOf = (file: ReviewFile): ViewedState => viewedState(file, marks, blobs);
  const toggle = (file: ReviewFile) => {
    const blob = blobs?.[file.path];
    const state = viewedState(file, marks, blobs);
    if (!blob || state === "baseline" || state === "none") return;
    setMarks((before) => toggleViewed(before, file.path, blob, listed));
  };
  const progress = useMemo(() => viewedCount(files ?? [], marks, blobs), [files, marks, blobs]);
  return { stateOf, toggle, viewed: progress.viewed, total: progress.total };
}
