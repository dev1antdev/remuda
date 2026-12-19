// Settings, in two panes at a desk: the list of sections and the one picked beside it. On a phone (COMPACT_QUERY)
// the dialog fills the screen and shows one view at a time: the index (search over the five groups) or a section,
// whose head carries Back, Find and Close. This device keeps how the page looks, how the sidebar reads and the page's
// language; the cockpit keeps, for every device, the sleep and resume switches, the Jira site, the backups, the
// agents' timelapses and who is signed in. The dialog opens on the section it was asked for, else on the one this
// device showed last, never on the index.

import { useEffect, useReducer, useRef, useState } from "react";
import BackupSection from "./BackupSection";
import DevicesSection from "./DevicesSection";
import GeneralSection from "./GeneralSection";
import LookSection from "./LookSection";
import SettingsNav, { tabId } from "./SettingsNav";
import SettingsSearch from "./SettingsSearch";
import TimelapseSection from "./TimelapseSection";
import { revealSetting } from "./reveal";
import { FIRST_SECTION, SECTION_PREF, groupOf, scopeLabel, sectionGroups, shownSection, type SectionId, type SettingHit } from "./sections";
import JiraSection from "@/features/jira/JiraSection";
import { DEFAULT_RADAR, type RadarPrefs } from "@/features/roster/radar";
import { RadarFields } from "@/features/roster/RadarSettings";
import { useRoster } from "@/features/roster/useRoster";
import { actions } from "@/app/store";
import Usage from "@/features/usage/Usage";
import Schedules from "@/features/schedules/Schedules";
import ReposPanel from "@/features/repos/ReposPanel";
import ServerPanel from "@/features/roster/ServerPanel";
import SleepSection from "@/features/sleep/SleepSection";
import { t } from "@/lib/i18n";
import { COMPACT_QUERY, useMedia } from "@/lib/media";
import { usePref } from "@/lib/prefs";
import { Dialog, Icon, Tip, type IconName } from "@/ui";

export default function SettingsDialog({ section, onClose }: { section?: SectionId; onClose: () => void }) {
  const { viewOnly, machines, server } = useRoster();
  const [kept, keep] = usePref<string>(SECTION_PREF, FIRST_SECTION);
  const [asked, setAsked] = useState<string>(section ?? kept);
  const [view, setView] = useState<"section" | "index">("section");
  const [query, setQuery] = useState("");
  const [reveal, setReveal] = useState<{ label: string; nonce: number } | null>(null);
  const compact = useMedia(COMPACT_QUERY);
  const groups = sectionGroups(viewOnly, !!server);
  const shown = shownSection(groups, asked);
  const scope = groupOf(groups, shown)?.scope ?? "device";
  const paneRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  // the focus the next commit owes: the pane when a section opens, the list's row after Back, the field after Find
  const focusNext = useRef<"pane" | "tab" | "find" | null>(compact ? "pane" : null);
  const [, bumpFocus] = useReducer((n: number) => n + 1, 0);

  const select = (id: SectionId) => {
    setAsked(id);
    keep(id);
  };
  const open = (id: SectionId) => {
    select(id);
    setView("section");
    focusNext.current = "pane";
    bumpFocus();
  };
  const openHit = (hit: SettingHit) => {
    select(hit.section);
    setView("section");
    setQuery("");
    focusNext.current = "pane";
    bumpFocus();
    if (hit.label) setReveal((before) => ({ label: hit.label!, nonce: (before?.nonce ?? 0) + 1 }));
  };
  const back = () => {
    setView("index");
    focusNext.current = "tab";
    bumpFocus();
  };
  const search = () => {
    setView("index");
    focusNext.current = "find";
    bumpFocus();
  };

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const el =
      target === "pane"
        ? paneRef.current
        : target === "tab"
          ? document.getElementById(tabId(shown))
          : sideRef.current?.querySelector<HTMLElement>(".settings-find");
    el?.focus({ preventScroll: target === "pane" });
  });

  useEffect(() => {
    if (!reveal || !paneRef.current) return;
    return revealSetting(paneRef.current, reveal.label);
  }, [reveal, shown]);

  const head = compact && view === "section";
  return (
    <Dialog
      title={t("Settings")}
      icon="sliders"
      size="lg"
      onClose={onClose}
      className="settings-dialog"
      lead={head ? <HeadButton className="settings-back" icon="chevron-left" label={t("Back to the settings list")} onClick={back} /> : undefined}
      controls={head ? <HeadButton className="settings-find-btn" icon="search" label={t("Find a setting")} onClick={search} /> : undefined}
    >
      <div className="settings-body" data-view={view}>
        <div className="settings-side" ref={sideRef}>
          <SettingsSearch groups={groups} query={query} onQuery={setQuery} onOpen={openHit} />
          <SettingsNav groups={groups} shown={shown} onSelect={select} onOpen={open} hidden={!!query.trim()} focusOnOpen={!compact} />
        </div>
        <div key={shown} ref={paneRef} id="settings-pane" className="settings-pane" role="tabpanel" aria-labelledby={tabId(shown)} tabIndex={-1}>
          <p className="settings-scope">
            <Icon name={scope === "device" ? "monitor" : "layers"} size={14} /> {scopeLabel(scope)}
          </p>
          <Pane shown={shown} onClose={onClose} machines={machines} server={server} />
        </div>
      </div>
    </Dialog>
  );
}

function HeadButton({ className, icon, label, onClick }: { className: string; icon: IconName; label: string; onClick: () => void }) {
  return (
    <Tip text={label}>
      <button type="button" className={`icon-btn ${className}`} aria-label={label} onClick={onClick}>
        <Icon name={icon} size={16} />
      </button>
    </Tip>
  );
}

function Pane({ shown, onClose, machines, server }: { shown: SectionId; onClose: () => void; machines: import("@/features/roster/api").Machine[]; server?: import("@/features/roster/api").Machine }) {
  switch (shown) {
    case "look":
      return <LookSection />;
    case "sidebar":
      return <SidebarSection />;
    case "general":
      return <GeneralSection onClose={onClose} />;
    case "usage":
      return (
        <Usage
          machines={machines}
          embedded
          onClose={onClose}
          onOpenSession={(machine, _project, session, dir) => actions.openViewer({ machine, dir, session })}
        />
      );
    case "automations":
      return <Schedules machines={machines} embedded onClose={onClose} ask={actions.ask} />;
    case "repos":
      return <ReposPanel embedded onClose={onClose} />;
    case "server":
      return server ? <ServerPanel server={server} embedded onClose={onClose} /> : null;
    case "sleep":
      return <SleepSection />;
    case "jira":
      return <JiraSection />;
    case "backups":
      return <BackupSection />;
    case "timelapse":
      return <TimelapseSection />;
    case "devices":
      return <DevicesSection />;
  }
}

function SidebarSection() {
  const [radar, setRadar] = usePref<RadarPrefs>("radar", DEFAULT_RADAR);
  return (
    <section className="settings-section sidebar-settings">
      <h3>{t("Sidebar")}</h3>
      <RadarFields prefs={radar} onPrefs={setRadar} />
    </section>
  );
}
