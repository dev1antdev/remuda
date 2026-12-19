// CollisionNotice is the Changes lens's word on the collision radar: under the risk strip's collisions toggle, a
// notice per other checkout of the repository changing the same files — which files and where, and which of the two
// should land first. useCollisions is what the strip, the panel and the selected file's notes read.

import { collisionWords } from "@/features/roster/collide";
import { usePeerName } from "@/features/roster/CollisionMark";
import { useRoster } from "@/features/roster/useRoster";
import type { Collision } from "@/features/roster/api";
import { Notice } from "@/ui";

const NO_COLLISIONS: Collision[] = [];

// useCollisions is the collisions the roster has for the workspace standing on this folder
export function useCollisions(machineId: string, dir: string): Collision[] {
  const { machines } = useRoster();
  const session = machines.find((machine) => machine.id === machineId)?.sessions.find((candidate) => candidate.dir === dir && candidate.collisions?.length);
  return session?.collisions ?? NO_COLLISIONS;
}

export function CollisionNotice({ machineId, collisions }: { machineId: string; collisions: Collision[] }) {
  const peerName = usePeerName();
  if (collisions.length === 0) return null;
  const notes = collisions.map((collision) => ({ collision, lines: collisionWords(collision, peerName(collision, machineId).full) }));
  return (
    <div className="review-collisions">
      {notes.map(({ collision, lines }) => (
        <Notice key={`${collision.with.machine}|${collision.with.workspace}`} tone={collision.lines ? "warn" : "info"} icon="zap" className="review-collision">
          <span className="review-collision-head">{lines[0]}</span>
          <ul className="review-collision-files">
            {lines.slice(1, -1).map((line) => (
              <li key={line}>{line.replace(/^· /, "")}</li>
            ))}
          </ul>
          <span className="review-collision-order">{lines[lines.length - 1]}</span>
        </Notice>
      ))}
    </div>
  );
}
