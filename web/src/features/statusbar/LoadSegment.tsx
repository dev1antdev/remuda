// The machine's load in the status bar: "CPU 12 % · 3.8 GB", what the pane's machine's terminals weigh on it, read
// every 5 s while the page has the focus and every 30 s while it only shows; a click opens its workspaces by memory,
// each with its heaviest process and its terminals, a click on one opening it, and Sleep or Wake beside a workspace.

import { useState } from "react";
import type { Machine } from "@/features/roster/api";
import { useSharing } from "@/features/roster/useSharing";
import { t } from "@/lib/i18n";
import { useQuery } from "@/lib/query";
import { Icon, Popover, Tip } from "@/ui";
import { fetchLoad } from "@/features/fleet/loadApi";
import { LoadList } from "@/features/fleet/LoadList";
import { cpuBarWords, cpuLevel, graver, loadTip, memLevel, memWords } from "@/features/fleet/load";
import { useFocused } from "./useFocused";

export default function Load({ machine, windows }: { machine: Machine; windows: boolean }) {
  const focused = useFocused();
  const [open, setOpen] = useState(false);
  const { machineLabel } = useSharing();
  const name = machineLabel(machine);
  const away = machine.state !== "connected";
  const query = useQuery(() => fetchLoad(machine.id), [machine.id], { every: focused || open ? 5000 : 30000, enabled: !windows && !away });
  const usage = query.data;
  if (windows || away) {
    return (
      <Tip text={windows ? t("Not on Windows yet: Git Bash's ps says nothing of a process's CPU or memory") : t("{machine} is away: its load is read once it answers again", { machine: name })} side="top">
        <span className="status-item status-load is-off" tabIndex={0}>
          <Icon name="activity" size={12} />
          <span className="status-num">{windows ? t("not on Windows yet") : t("CPU {cpu}", { cpu: "—" })}</span>
        </span>
      </Tip>
    );
  }
  const cpu = usage?.cpu_known ? cpuLevel(usage.total.cpu) : "";
  const mem = usage ? memLevel(usage.total.rss_kb, usage.mem_kb) : "";
  const tone = graver(cpu, mem);
  return (
    <Popover
      open={open && !!usage}
      onOpenChange={setOpen}
      side="top"
      align="end"
      className="load-pop"
      label={t("What the machine's terminals weigh on {machine}", { machine: name })}
      tip={usage ? loadTip(usage, name) : query.error || t("Measuring…")}
      trigger={
        <button type="button" className={`btn ghost sm status-item status-load${tone ? ` is-${tone}` : ""}`} aria-label={t("The load on {machine}", { machine: name })}>
          <Icon name="activity" size={12} />
          <span className="status-num">
            <span className={cpu ? `is-${cpu}` : undefined}>{usage ? cpuBarWords(usage) : t("CPU {cpu}", { cpu: "…" })}</span>
            <span className="status-sep">·</span>
            <span className={mem ? `is-${mem}` : undefined}>{usage ? memWords(usage.total.rss_kb) : "…"}</span>
          </span>
        </button>
      }
    >
      {usage && <LoadList head usage={usage} machine={machine} onPick={() => setOpen(false)} />}
    </Popover>
  );
}
