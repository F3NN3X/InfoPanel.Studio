import type { DashboardConfig } from "@/lib/layout";
import { zoneName } from "./inspector/zone-meta";

/**
 * Where `config` uses any of the files (by hash), to find them in the Studio: "Desk › Page 1 › Status bar" for a widget,
 * "Desk" for the screen's own (a background, something pinned), or "a saved preset".
 */
export function placesOfFiles(config: DashboardConfig, hashes: readonly string[]): string[] {
  const uses = (value: unknown) => {
    const text = JSON.stringify(value) ?? "";
    return hashes.some((h) => text.includes(h));
  };
  const { profiles, ...rest } = config;
  const found = profiles.flatMap((profile) => {
    const { pages, ...own } = profile;
    const widgets = pages.flatMap((page) => page.placements.filter(uses).map((p) => `${profile.name} › ${page.name} › ${zoneName(p)}`));
    const bare = pages.map(({ placements: _placements, ...page }) => page);
    return uses([own, bare]) ? [profile.name, ...widgets] : widgets;
  });
  return uses(rest) ? [...found, "a saved preset"] : found;
}
