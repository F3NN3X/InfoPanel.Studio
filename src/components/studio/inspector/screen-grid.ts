import type { HistorySetter } from "@/hooks/use-config-history";
import type { ShowToast } from "@/components/ui/toast";
import type { MonitorProfile } from "@/lib/layout";
import { zoneName } from "./zone-meta";

/**
 * Screen settings' Columns × rows: the page inspector's `regrid`, so the same widgets refuse a smaller grid (pins and every
 * page included, named in the toast) and the same parts reflow. The change is one undo step through the history setter.
 * Loaded on use, as Edit's: the page model stays out of the studio's first download.
 */
export async function changeScreenGrid(stored: MonitorProfile, cols: number, rows: number, setConfig: HistorySetter, toast: ShowToast): Promise<void> {
  const { regrid } = await import("@/lib/page-model/regrid");
  const decided = regrid(stored, cols, rows, zoneName);
  if ("refused" in decided) {
    toast(decided.refused);
    return;
  }
  setConfig((c) => {
    const profiles = c.profiles.map((p) => {
      if (p.id !== stored.id) return p;
      const next = regrid(p, cols, rows, zoneName);
      return "profile" in next ? next.profile : p;
    });
    return profiles.every((p, i) => p === c.profiles[i]) ? c : { ...c, profiles };
  });
}
