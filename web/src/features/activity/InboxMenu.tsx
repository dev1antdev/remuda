// The activity panel's header menu: "Mark all as read" and "Clear read…" act on what the filters show. Clear asks
// first, naming the count; the server keeps a request its core says an agent still waits on.

import { actions } from "@/app/store";
import { t, tn } from "@/lib/i18n";
import { Icon, Menu, type MenuItem } from "@/ui";
import type { Entry } from "./api";
import { toClear, toMarkRead } from "./inbox";

export default function InboxMenu({ shown, onMark, onClear }: { shown: Entry[]; onMark: (targets: Entry[], read: boolean) => void; onClear: (targets: Entry[]) => void }) {
  const toMark = toMarkRead(shown);
  const toDrop = toClear(shown);
  const items: MenuItem[] = [
    { label: t("Mark all as read"), icon: "check", disabled: toMark.length === 0, onSelect: () => onMark(toMark, true) },
    {
      label: t("Clear read…"),
      icon: "trash",
      danger: true,
      disabled: toDrop.length === 0,
      onSelect: () =>
        actions.ask(
          tn(
            toDrop.length,
            "Clear {n} read event? It is deleted on every device; a question an agent still waits on stays.",
            "Clear {n} read events? They are deleted on every device; questions an agent still waits on stay.",
          ),
          t("Clear"),
          () => onClear(toDrop),
        ),
    },
  ];
  return (
    <Menu
      label={t("Inbox actions")}
      tip={t("Inbox actions")}
      items={items}
      trigger={
        <button type="button" className="icon-btn sm" aria-label={t("Inbox actions")}>
          <Icon name="more" />
        </button>
      }
    />
  );
}
