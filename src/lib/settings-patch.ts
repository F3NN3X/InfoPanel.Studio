/**
 * A change made in the Settings window (PLAN decisions 21 and 22): only the dashboard-wide keys it touches. The
 * server merges it into the saved config (PATCH /api/config/settings, sidegrid-server's config_settings.rs, which checks every
 * value); the Settings window and the Studio window apply the same patch to their own copy with `withSettingsPatch`.
 * null puts a key back to its default, a screen's performance back to the defaults, and the startup screen to "auto".
 */

import type { GeneralSettings } from "@/lib/general";
import type { DashboardConfig } from "@/lib/layout";
import type { ScreenPerformance } from "@/lib/performance";

/** The `general` keys Settings › Dashboard writes (the app-wide ones; a screen's look and performance are its own). */
export type DashboardGeneralKey = "clock" | "showSeconds" | "locale" | "hideCursor" | "kioskPageNav" | "kioskRefresh";

export interface SettingsPatch {
  general?: { [K in DashboardGeneralKey]?: GeneralSettings[K] | null };
  /** A screen's performance (Max FPS, motion, the rendering switches), by screen id. */
  profiles?: Record<string, { performance: ScreenPerformance | null }>;
  /** What the app opens on: "auto" (the screen that fits the window) or a screen id; null is "auto". */
  activeProfile?: string | null;
}

/** `target` with each key of `patch` set, or removed when null; undefined when nothing is left. */
function mergeKeys<T extends object>(target: T | undefined, patch: object): T | undefined {
  const out: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else if (value !== undefined) out[key] = value;
  }
  return Object.keys(out).length > 0 ? (out as T) : undefined;
}

/** A config's content as text with its keys sorted, so two copies compare equal whatever their key order. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v
  );
}

/**
 * What a saved config says apart from all a Settings change can touch, as text: the same for a copy sent and for the file
 * the server made of it by applying a change to it.
 */
export function editsText(config: Partial<DashboardConfig>): string {
  const { general: _general, activeProfile: _launch, profiles, ...rest } = config;
  return canonical({ ...rest, profiles: profiles?.map(({ performance: _performance, ...screen }) => screen) });
}

/** The config with a Settings patch applied, the way the server applies it to the saved one. */
export function withSettingsPatch(config: DashboardConfig, patch: SettingsPatch): DashboardConfig {
  const general = patch.general ? { general: mergeKeys(config.general, patch.general) } : {};
  const screens = patch.profiles;
  const profiles = screens
    ? {
        profiles: config.profiles.map((p) => {
          if (!Object.hasOwn(screens, p.id)) return p;
          const { performance: _old, ...rest } = p;
          const performance = mergeKeys<ScreenPerformance>(undefined, screens[p.id].performance ?? {});
          return performance ? { ...rest, performance } : rest;
        }),
      }
    : {};
  const id = patch.activeProfile ?? "auto";
  const launch = patch.activeProfile !== undefined && (id === "auto" || config.profiles.some((p) => p.id === id)) ? { activeProfile: id } : {};
  return { ...config, ...general, ...profiles, ...launch };
}
