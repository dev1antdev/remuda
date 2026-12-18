// Settings › Look: the theme's mode as a System / Light / Dark switch, a sample of the chat in the theme being worn,
// then the dark theme, the light theme and the accent as rows that open their gallery on demand; the text size and
// code font, the density, the panels' widths and the status bar, and whether all of that follows the person to their
// other devices.

import { useRef, useState, type KeyboardEvent } from "react";
import { setAccentPref, setDarkFlavorPref, setDensityPref, setLightFlavorPref, setMonoPref, setTextSizePref, setThemePref, useAccent, useDarkFlavorPref, useDensity, useFlavor, useLightFlavorPref, useMono, useTextSize, useThemePref } from "@/app/theme";
import { actions } from "@/app/store";
import { useStatusBarPrefs } from "@/features/statusbar/prefs";
import { t } from "@/lib/i18n";
import { DENSITY_NAMES, MONO_FONTS, monoName, monoStack, TEXT_SIZE_NAMES, TEXT_SIZES, type Density, type MonoFont } from "@/lib/look";
import { usePref } from "@/lib/prefs";
import { ACCENTS, accentName, DARK_FLAVORS, FLAVOR_NAMES, LIGHT_FLAVORS, swatches, type Accent, type Swatches, type ThemePref } from "@/lib/theme";
import { Icon, resetPanels, Select, Tip, type IconName } from "@/ui";
import ThemePreview from "./ThemePreview";
import { ThemePicker } from "./ThemePicker";
import { previewHues, stepChoice } from "./themeCards";
import { SYNC_PREF } from "./useSyncPrefs";

const DENSITIES: Density[] = ["comfortable", "compact"];
const MONO_CHOICES: MonoFont[] = ["", ...MONO_FONTS];
const MODES = ["system", "light", "dark"] as const;
const MODE_WORDS: Record<ThemePref, string> = { system: "System", light: "Light", dark: "Dark" };
const MODE_ICONS: Record<ThemePref, IconName> = { system: "monitor", light: "sun", dark: "moon" };

type Open = "dark" | "light" | "accent" | null;

export default function LookSection() {
  const themePref = useThemePref();
  const darkFlavor = useDarkFlavorPref();
  const lightFlavor = useLightFlavorPref();
  const accent = useAccent();
  const palette = swatches(useFlavor());
  const textSize = useTextSize();
  const density = useDensity();
  const mono = useMono();
  const [statusBar, setStatusBar] = useStatusBarPrefs();
  const [sync, setSync] = usePref<boolean>(SYNC_PREF, false);
  const [open, setOpen] = useState<Open>(null);
  const toggle = (kind: Exclude<Open, null>) => setOpen(open === kind ? null : kind);
  const hues = previewHues(accent);
  const dark = swatches(darkFlavor);
  const light = swatches(lightFlavor);
  return (
    <section className="settings-section look-settings">
      <h3>{t("Look")}</h3>
      <h4 className="settings-sub">{t("Colours")}</h4>
      <div className="settings-row look-mode">
        <span>
          {t("Theme")}
          <small>{t("Following the system, the page wears your dark theme when it is dark and your light theme when it is light")}</small>
        </span>
        <ModeSwitch value={themePref} onPick={setThemePref} />
      </div>
      <ThemePreview />
      <div className="look-group">
        <button type="button" className="btn ghost look-pick" aria-expanded={open === "dark"} aria-controls="look-dark" onClick={() => toggle("dark")}>
          <ThemeFace swatch={dark} hues={hues} />
          <span className="look-pick-name">{t("Dark theme")}</span>
          <span className="look-pick-value">{FLAVOR_NAMES[darkFlavor]}</span>
          <Icon name={open === "dark" ? "chevron-down" : "chevron-right"} size={14} />
        </button>
        {open === "dark" && (
          <div id="look-dark" className="look-gallery">
            <ThemePicker label={t("Dark theme")} flavors={DARK_FLAVORS} value={darkFlavor} accent={accent} onPick={setDarkFlavorPref} />
          </div>
        )}
      </div>
      <div className="look-group">
        <button type="button" className="btn ghost look-pick" aria-expanded={open === "light"} aria-controls="look-light" onClick={() => toggle("light")}>
          <ThemeFace swatch={light} hues={hues} />
          <span className="look-pick-name">{t("Light theme")}</span>
          <span className="look-pick-value">{FLAVOR_NAMES[lightFlavor]}</span>
          <Icon name={open === "light" ? "chevron-down" : "chevron-right"} size={14} />
        </button>
        {open === "light" && (
          <div id="look-light" className="look-gallery">
            <ThemePicker label={t("Light theme")} flavors={LIGHT_FLAVORS} value={lightFlavor} accent={accent} onPick={setLightFlavorPref} />
          </div>
        )}
      </div>
      <div className="look-group">
        <button type="button" className="btn ghost look-pick" aria-expanded={open === "accent"} aria-controls="look-accent" onClick={() => toggle("accent")}>
          <span className="swatch look-pick-swatch" style={{ background: palette[accent] }} aria-hidden="true" />
          <span className="look-pick-name">{t("Accent")}</span>
          <span className="look-pick-value">{accentName(accent)}</span>
          <Icon name={open === "accent" ? "chevron-down" : "chevron-right"} size={14} />
        </button>
        {open === "accent" && (
          <div id="look-accent" className="look-gallery">
            <div className="accent-swatches" role="radiogroup" aria-label={t("Accent")}>
              {ACCENTS.map((a) => (
                <Tip key={a} text={accentName(a)}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={a === accent}
                    className={`icon-btn sm accent-swatch${a === accent ? " on" : ""}`}
                    aria-label={accentName(a)}
                    onClick={() => setAccentPref(a)}
                  >
                    <span className="swatch" style={{ background: palette[a] }} />
                  </button>
                </Tip>
              ))}
            </div>
          </div>
        )}
      </div>
      <h4 className="settings-sub">{t("Text")}</h4>
      <label className="settings-row">
        <span>
          {t("Text size")}
          <small>{t("The page's type scale; the terminal keeps its own size in its View menu")}</small>
        </span>
        <Select
          value={textSize}
          onChange={setTextSizePref}
          options={TEXT_SIZES.map((s) => ({ value: s, label: TEXT_SIZE_NAMES[s], icon: <Icon name={s === "small" ? "text-smaller" : "text-larger"} size={14} /> }))}
        />
      </label>
      <label className="settings-row">
        <span>
          {t("Code & terminal font")}
          <small>{t("The ones installed on this device show in their own face; the rest fall back to the system's monospace")}</small>
        </span>
        <Select value={mono} onChange={setMonoPref} options={MONO_CHOICES.map((f) => ({ value: f, label: monoName(f), style: { fontFamily: monoStack(f) } }))} />
      </label>
      <h4 className="settings-sub">{t("Layout")}</h4>
      <label className="settings-row">
        <span>
          {t("Density")}
          <small>{t("Compact tightens the rows, the tabs and the gaps on a wide screen with a mouse")}</small>
        </span>
        <Select value={density} onChange={setDensityPref} options={DENSITIES.map((d) => ({ value: d, label: DENSITY_NAMES[d] }))} />
      </label>
      <div className="settings-row">
        <span>
          {t("Panels")}
          <small>{t("The sidebar, the files rail, the review queue and a task's detail keep the width you drag them to")}</small>
        </span>
        <button
          type="button"
          className="btn sm"
          onClick={() => {
            resetPanels();
            actions.notify(t("The panels are back to their usual widths"), { brief: true });
          }}
        >
          {t("Reset widths")}
        </button>
      </div>
      <label className="settings-row">
        <span>
          {t("Status bar")}
          <small>{t("The plan limits, the pane's branch, its machine's load and ports along the foot of the page, on a desk with a mouse")}</small>
        </span>
        <input type="checkbox" checked={statusBar.on} onChange={(e) => setStatusBar({ on: e.target.checked })} />
      </label>
      <label className="settings-row">
        <span>
          {t("Plan limits: what remains")}
          <small>{t("The status bar says what is left of each window instead of what is used; the colours still follow what is used")}</small>
        </span>
        <input type="checkbox" checked={statusBar.remaining} onChange={(e) => setStatusBar({ remaining: e.target.checked })} />
      </label>
      <h4 className="settings-sub">{t("Between devices")}</h4>
      <label className="settings-row">
        <span>
          {t("Sync these settings between devices")}
          <small>{t("The theme, the density, the code font, the sidebar, the status bar, the review and the panels travel through this remuda; alerts, the text sizes and the prompt history stay on the device")}</small>
        </span>
        <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} />
      </label>
    </section>
  );
}

// ModeSwitch picks the theme's mode: the system's, or always light, or always dark; a radio group whose arrows, Home
// and End move the pick.
function ModeSwitch({ value, onPick }: { value: ThemePref; onPick: (mode: ThemePref) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const step = (e: KeyboardEvent) => {
    const next = stepChoice(MODES, value, e.key);
    if (!next) return;
    e.preventDefault();
    if (next === value) return;
    onPick(next);
    group.current?.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)?.focus();
  };
  return (
    <div ref={group} className="fv-tabs look-mode-switch" role="radiogroup" aria-label={t("Theme")} onKeyDown={step}>
      {MODES.map((mode) => {
        const on = mode === value;
        return (
          <button key={mode} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-mode={mode} className={on ? "on" : ""} onClick={() => onPick(mode)}>
            <Icon name={MODE_ICONS[mode]} size={14} />
            {t(MODE_WORDS[mode])}
          </button>
        );
      })}
    </div>
  );
}

// ThemeFace is a theme's little window in its own base, with the three accents on it
function ThemeFace({ swatch, hues }: { swatch: Swatches; hues: readonly Accent[] }) {
  return (
    <span className="look-pick-face" style={{ background: swatch.base, borderColor: swatch.surface1 }} aria-hidden="true">
      {hues.map((hue) => (
        <span key={hue} style={{ background: swatch[hue] }} />
      ))}
    </span>
  );
}
