// ComposerMore is the narrow composer's ⋯: quick prompts, the queue and dictation behind one menu (≤ 600 px), so the
// tools row keeps attach, the permission mode and Stop and Send. While dictating, the trigger wears the mic's look.

import { t } from "@/lib/i18n";
import { Icon, Menu, type MenuItem } from "@/ui";
import { useQuickPromptRows } from "./QuickPrompts";

export function ComposerMore({ dir, canQueue, onQueue, dictation, onPrompt, onManage }: {
  dir: string;
  canQueue: boolean; // the queue button's own predicate: something typed, nothing uploading or transferring
  onQueue: () => void;
  dictation: { supported: boolean; listening: boolean; toggle: () => void };
  onPrompt: (text: string) => void;
  onManage: () => void;
}) {
  // the hook runs every render: the menu calls the rows factory only while it is open
  const prompts = useQuickPromptRows(dir, onPrompt);
  const items = (): MenuItem[] => [
    { label: t("Add to the queue"), icon: "inbox", hint: t("sent only when you press Send on it"), disabled: !canQueue, onSelect: onQueue },
    ...(dictation.supported ? [{ label: dictation.listening ? t("Stop dictating") : t("Dictate"), icon: "mic" as const, onSelect: dictation.toggle }] : []),
    { sep: true },
    { heading: t("Quick prompts") },
    ...prompts,
    { label: t("Manage quick prompts…"), icon: "sliders", onSelect: onManage },
  ];
  return (
    <Menu
      label={t("More tools")}
      tip={dictation.supported ? t("Quick prompts, the queue and dictation") : t("Quick prompts and the queue")}
      side="top"
      align="start"
      keepFieldFocus
      items={items}
      trigger={
        <button type="button" className={`icon-btn lg composer-attach composer-more${dictation.listening ? " composer-mic listening" : ""}`} aria-label={dictation.listening ? t("More tools — dictating") : t("More tools")}>
          <Icon name="more" size={16} />
        </button>
      }
    />
  );
}
