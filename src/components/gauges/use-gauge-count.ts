/** The Gauges tab's count while the Widgets tab shows: the presets and the library's gauges (older versions are not counted). */
import { useEffect, useState } from "react";
import { listLibrary } from "@/lib/library";
import { backupOf } from "@/lib/my-library/item-format";
import { presetGauges } from "@/lib/gauge-studio/model";

const PRESETS = presetGauges().length;

/** Read again each time `active` turns on (the tab was left, and gauges may have been saved since). */
export function useGaugeCount(active: boolean): number {
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    listLibrary().then(
      (items) => live && setSaved(items.filter((i) => i.kind === "gauge" && backupOf(i) === undefined).length),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [active]);
  return PRESETS + saved;
}
