import { TEMPLATE_MODULES } from "@/widgets/registry";
import type { DashboardModule } from "./types";

/**
 * Dashboard module registry: the template widgets (`src/widgets/registry.ts`). The App renders
 * everything registered and feeds unclaimed keys to the generic fallback ("Other sensors").
 */
export const modules: DashboardModule[] = TEMPLATE_MODULES;

/**
 * The plugins a built-in widget covers (the keys the retired legacy modules claimed): their keys stay
 * out of the "Other sensors" catch-all whether or not such a widget is placed.
 */
const claimedPrefixes = [
  "system.cpu.",
  "system.ram.",
  "spotify.",
  "plugins.spotify-plugin.",
  "plugins.media-plugin.",
  "plugins.InfoPanel.SteamAPI.",
  "libre.",
  "hwinfo.",
  "plugins.yr-weather-plugin.",
  "plugins.RustPanel.RTSS.",
  "plugins.InfoPanel.RTSS.",
  "plugins.RustPanel.FPS.",
  "plugins.fps-plugin.",
  "plugins.audio-level-meter.",
  "plugins.RustPanel.AudioMeter.",
  "plugins.InfoPanel.VBZ.",
  "plugins.bluetooth-battery-plugin.",
  "plugins.InfoPanel.Notifications.",
  "plugins.InfoPanel.TextFile.",
  // The dashboard server's own Device batteries source (sidegrid-server devices.rs), as weather's is.
  "battery.",
  // And Ping's (sidegrid-server ping.rs).
  "ping.",
  // And Steam's (sidegrid-server steam/), the SteamAPI plugin's readings under the server's own namespace.
  "steam.",
];

/** True when a built-in widget covers the key. */
export function isClaimed(key: string): boolean {
  return claimedPrefixes.some((p) => key.startsWith(p));
}

/** Every prefix a module renders from (owned and read). */
export function moduleReads(mod: DashboardModule): string[] {
  return [...mod.prefixes, ...(mod.reads ?? [])];
}

export type { DashboardModule, SensorMap } from "./types";
