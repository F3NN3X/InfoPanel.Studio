import type { DashboardModule } from "@/modules/types";

/** The filter box: a case-insensitive match on id or title. */
export function filterModules(mods: DashboardModule[], q: string): DashboardModule[] {
  const needle = q.trim().toLowerCase();
  return needle ? mods.filter((m) => m.id.toLowerCase().includes(needle) || m.title.toLowerCase().includes(needle)) : mods;
}

export const categoryId = (category: string) => category.toLowerCase().replace(/[^a-z0-9]+/g, "-");

export interface Section {
  category: string;
  /** Anchor id, `cat-<x>`. */
  id: string;
  mods: DashboardModule[];
}

/** Sections in `order` (empty ones dropped; an unknown or missing category counts as Generic), each sorted by title. */
export function groupByCategory(mods: DashboardModule[], order: readonly string[]): Section[] {
  const known = (c?: string) => (c && order.includes(c) ? c : "Generic");
  return order
    .map((category) => ({
      category,
      id: `cat-${categoryId(category)}`,
      mods: mods.filter((m) => known(m.category) === category).sort((a, b) => a.title.localeCompare(b.title)),
    }))
    .filter((s) => s.mods.length > 0);
}
