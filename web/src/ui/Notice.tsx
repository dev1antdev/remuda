// The notice: one block, five tones; and the state dot.

import type { ReactNode } from "react";
import Icon, { type IconName } from "@/ui/icons";
import Tip from "@/ui/Tip";
import { t } from "@/lib/i18n";

export type Tone = "info" | "success" | "warn" | "error" | "hint";

export function Notice({ tone = "info", icon, children, action, onDismiss, className }: {
  tone?: Tone;
  icon?: IconName;
  children: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const text = <span className="notice-text">{children}</span>;
  return (
    <div className={`notice ${tone}${className ? ` ${className}` : ""}`} role={tone === "error" ? "alert" : undefined}>
      {icon && <Icon name={icon} size={14} className="notice-icon" />}
      {action ? (
        <div className="notice-body">
          {text}
          {action}
        </div>
      ) : (
        text
      )}
      {onDismiss && (
        <Tip text={t("Dismiss")}>
          <button type="button" className="icon-btn sm" onClick={onDismiss} aria-label={t("Dismiss")}>
            <Icon name="x" size={12} />
          </button>
        </Tip>
      )}
    </div>
  );
}

export function StatusDot({ status, title }: { status: string; title?: string }) {
  return <span className={`dot dot-${status}`} title={title} />;
}
