// The activity panel's header menu: "Clear read…" acts on what the filters show. Clear asks first, naming the count;
// the server keeps a request its core says an agent still waits on. "Mark all as read" stands visibly beside it.

import { actions } from "@/app/store";
import { t, tn } from "@/lib/i18n";
import { Icon, Menu, type MenuItem } from "@/ui";
import type { Entry } from "./api";
import { toClear } from "./inbox";

export default function InboxMenu({ shown, onClear }: { shown: Entry[]; onClear: (targets: Entry[]) => void }) {
  const toDrop = toClear(shown);
  const items: MenuItem[] = [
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
