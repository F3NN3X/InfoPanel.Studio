import { loadWidgetPresets } from "@/components/studio/widget-presets";
import { modules } from "@/modules";
import type { QaRailWidget } from "@/qa/look/surfaces-plan";

let railList: Promise<readonly QaRailWidget[]> | undefined;

/**
 * The widgets with a rail preset (as the rail editor lists them), each with the preset's view and settings. Read once. A presets chunk
 * that fails to load gives none, so the rail frames are still drawn and checked (without those slots) and Check all never waits on them.
 */
export const loadRailWidgets = (): Promise<readonly QaRailWidget[]> =>
  (railList ??= loadWidgetPresets()
    .then((map) =>
      Object.entries(map).flatMap(([module, presets]) =>
        presets.filter((p) => p.size === "rail").map((p) => {
          const mod = modules.find((m) => m.id === module);
          return { module, name: `${mod?.title ?? module} · ${p.name}`, settings: { ...(p.view ? { [mod?.viewKey ?? "view"]: p.view } : {}), ...p.settings } };
        })
      )
    )
    .catch((): readonly QaRailWidget[] => []));

/** Forgets what was loaded (tests). */
export const forgetRailWidgets = (): void => {
  railList = undefined;
};
