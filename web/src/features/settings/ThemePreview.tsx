// A still sample of a chat in the theme being worn: an agent's finished turn with one command and how long it took.
// Its colours are all the page's tokens, so it dresses in every theme and accent the page does.

import { t } from "@/lib/i18n";
import { took } from "@/lib/time";
import { Icon, Logo } from "@/ui";
import { VENDOR_NAME } from "@/ui/brand";

export default function ThemePreview() {
  return (
    <div className="theme-preview" role="img" aria-label={t("A sample of the theme on screen")}>
      <div className="theme-preview-head">
        <Logo agent="claude" />
        <span className="theme-preview-agent">{VENDOR_NAME.claude}</span>
        <span className="theme-preview-when">{t("now")}</span>
      </div>
      <p className="theme-preview-text">{t("Done. All tests passed.")}</p>
      <div className="theme-preview-run">
        <Icon name="check" size={14} className="theme-preview-ok" />
        <code>go test ./...</code>
        <span className="theme-preview-took">{took(2.7)}</span>
        <Icon name="chevron-right" size={14} className="theme-preview-go" />
      </div>
    </div>
  );
}
