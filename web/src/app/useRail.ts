// Whether the desk's inspector is open: the person's saved choice, else open on an agent pane at a wide desk (inspector.ts's rule).

import { useMedia } from "@/lib/media";
import { railOpen } from "./inspector";
import { app } from "./store";

// WIDE_DESK_QUERY is the desk wide enough for the inspector to open by itself beside the lenses
export const WIDE_DESK_QUERY = "(min-width: 981px)";

// useRailOpen says whether the inspector stands open beside the lenses; hasAgent is whether the pane on screen runs an agent
export function useRailOpen(hasAgent: boolean): boolean {
  const saved = app.use((s) => s.footprint);
  const mode = app.use((s) => s.mode);
  const viewer = app.use((s) => s.viewer);
  const wide = useMedia(WIDE_DESK_QUERY);
  return railOpen(saved, wide && hasAgent && mode === "herdr" && viewer === null);
}
