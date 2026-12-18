import { useEffect, useRef } from "react";
import { actions } from "@/app/store";
import Icon from "@/ui/icons";
import type { Modifier, TermApi } from "@/features/terminal/engine/types";
import { edgeCue, KEY_ROWS, type Key, type KeyGroup } from "./keyRows";
import { t } from "@/lib/i18n";

// KeyBar is the terminal lens's key bar: every key goes through the live terminal's own input path, like
// a keystroke; pointer events are prevented so the terminal keeps focus and the soft keyboard stays up.
export default function KeyBar({
  term,
  modifier,
  setModifier,
}: {
  term: TermApi | null;
  modifier: Modifier;
  setModifier: (m: Modifier) => void;
}) {
  const press = (k: Key) => {
    if (!term) return;
    if ("mod" in k) {
      setModifier(modifier === k.mod ? null : k.mod);
      return;
    }
    if ("find" in k) {
      actions.openFind();
      return;
    }
    term.input("arrow" in k || "cur" in k ? (term.appCursor() ? "\x1bO" : "\x1b[") + ("arrow" in k ? k.arrow : k.cur) : k.seq);
  };

  return (
    <div className="keybar" role="group" aria-label={t("Terminal keys")}>
      <KeyRow groups={KEY_ROWS[0]!} term={term} modifier={modifier} setModifier={setModifier} press={press} />
      <KeyRow second groups={KEY_ROWS[1]!} term={term} modifier={modifier} setModifier={setModifier} press={press} />
    </div>
  );
}

function KeyRow({ groups, second = false, term, modifier, setModifier, press }: { groups: KeyGroup[]; second?: boolean; term: TermApi | null; modifier: Modifier; setModifier: (m: Modifier) => void; press: (k: Key) => void }) {
  const ref = useEdgeCue<HTMLDivElement>();
  return (
    <div ref={ref} className={"keybar-row" + (second ? " keybar-row2" : "")}>
      {groups.map((group) => (
        <div key={group.name} className="keybar-group" role="group" aria-label={group.name}>
          {group.keys.map((k) => (
            <button
              key={k.id}
              type="button"
              tabIndex={-1}
              title={k.title ?? (typeof k.label === "string" ? undefined : k.id)}
              aria-label={typeof k.label === "string" ? undefined : k.id}
              aria-pressed={"mod" in k ? modifier === k.mod : undefined}
              className={"key" + ("mod" in k && modifier === k.mod ? " kb-on" : "") + (k.wide ? " kb-wide" : "")}
              disabled={!term}
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => press(k)}
            >
              {typeof k.label === "string" ? k.label : <Icon name={k.label.icon} size={14} />}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

// useEdgeCue keeps a row's data-more at the ends that still hold keys off screen, without a re-render.
function useEdgeCue<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    let last = "";
    const update = () => {
      const more = edgeCue(row.scrollLeft, row.scrollWidth, row.clientWidth);
      if (more === last) return;
      last = more;
      row.dataset.more = more;
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
  return ref;
}
