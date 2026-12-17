// The composer's notices of sends that lost their answer: one Notice per attempt still followed — checking, never
// reaching the agent (with Send again), pasted but not submitted, or unconfirmed — and the fading confirmation once a
// later delivery is confirmed.

import { t } from "@/lib/i18n";
import { Notice } from "@/ui";
import { excerpt, type Tracked } from "./delivery";

export default function DeliveryNotices({ tracked, delivered, onRetry, onDismiss }: {
  tracked: Tracked[];
  delivered: string; // the timed confirmation's words already in the page's language
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
}) {
  return (
    <>
      {tracked.map((record) => {
        const text = excerpt(record.text);
        const why = record.error ?? "";
        if (record.shown === "refused") {
          return (
            <Notice
              key={record.id}
              tone="error"
              className="chat-notice"
              onDismiss={() => onDismiss(record.id)}
              action={
                <button type="button" className="btn sm" onClick={() => onRetry(record.id)}>
                  {t("Send again")}
                </button>
              }
            >
              {t("«{text}» did not reach the agent: {why}", { text, why })}
            </Notice>
          );
        }
        if (record.shown === "pasted") {
          return (
            <Notice key={record.id} tone="warn" className="chat-notice" onDismiss={() => onDismiss(record.id)}>
              {t("«{text}»: {why}", { text, why })}
            </Notice>
          );
        }
        if (record.shown === "unconfirmed") {
          const words = t("Could not confirm that the agent got «{text}». Look at the conversation or the terminal before sending it again.", { text });
          return (
            <Notice key={record.id} tone="warn" className="chat-notice" onDismiss={() => onDismiss(record.id)}>
              {why ? `${words} ${why}` : words}
            </Notice>
          );
        }
        return (
          <Notice key={record.id} tone="info" className="chat-notice" onDismiss={() => onDismiss(record.id)}>
            {t("The connection dropped while «{text}» was on its way. Checking whether the agent got it…", { text })}
          </Notice>
        );
      })}
      {delivered && (
        <Notice tone="success" icon="check" className="chat-notice">
          {delivered}
        </Notice>
      )}
    </>
  );
}
