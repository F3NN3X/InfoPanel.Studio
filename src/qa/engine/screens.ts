import myDefaultFile from "@/widgets/__fixtures__/screens/my-default.json?raw";
import { parseProfileFile } from "@/components/studio/profile-file";
import { zoneName } from "@/components/studio/inspector/zone-meta";
import type { AppliedTheme } from "@/lib/applied-theme";
import type { MonitorProfile, Placement, ProfileView } from "@/lib/layout";
import { regrid } from "@/lib/page-model/regrid";
import { profileWithPage } from "@/lib/pages";
import { SCREEN_TEMPLATES, screenTemplateById } from "@/lib/screen-templates/catalog";
import { instantiate, type TemplateInput } from "@/lib/screen-templates/instantiate";
import { isPackageId } from "@/widgets/recipe/resolve";
import type { Panel } from "./panel";

export interface ScreenLayout {
  id: string;
  name: string;
}

/** The layouts a screen view offers: the owner's MyDefault, then every shipped screen template. */
export const SCREEN_LAYOUTS: readonly ScreenLayout[] = [{ id: "my-default", name: "MyDefault" }, ...SCREEN_TEMPLATES.map((t) => ({ id: t.id, name: t.name }))];

/** A screen built, with its layout's own grid (`grid`, before the ask's cells), or why it could not be. */
export type ScreenBuild = { profile: MonitorProfile; applied?: AppliedTheme; note?: string; grid: { cols: number; rows: number } } | { refused: string };

let myDefault: Promise<MonitorProfile> | undefined;
/** The owner's MyDefault, read as a profile import reads a file (so it is migrated and normalised the same way). */
function loadMyDefault(): Promise<MonitorProfile> {
  myDefault ??= parseProfileFile(myDefaultFile).then((r) => {
    if ("error" in r) throw new Error(`my-default.json: ${r.error}`);
    return r.profile;
  });
  return myDefault;
}

/** A template's placements and pages under ids that are the same on every build (check results are keyed by placement id). */
function withStableIds(profile: MonitorProfile, applied: AppliedTheme): { profile: MonitorProfile; applied: AppliedTheme } {
  const ids = new Map<string, string>();
  const pages = profile.pages.map((page, p) => ({
    ...page,
    id: p === 0 ? page.id : `page-${p + 1}`,
    placements: page.placements.map((z: Placement, i) => {
      const id = `${z.module}-${p + 1}-${i + 1}`;
      ids.set(z.id, id);
      return { ...z, id };
    }),
  }));
  const zones = applied.zones && Object.fromEntries(Object.entries(applied.zones).map(([id, w]) => [ids.get(id) ?? id, w]));
  return { profile: { ...profile, pages }, applied: zones ? { ...applied, zones } : applied };
}

/** What a screen is drawn at: each unset part is the layout's own. */
export interface ScreenAsk {
  /** `my-default` or a screen template id. */
  layout: string;
  size?: { width: number; height: number };
  cells?: { cols: number; rows: number };
  spacing?: { gap: number; padding: number };
}

/** A Panel as a screen ask: the layout at the panel's size, grid and spacing. */
export const askOf = (layout: string, panel: Panel): ScreenAsk => ({
  layout,
  size: { width: panel.width, height: panel.height },
  cells: { cols: panel.cols, rows: panel.rows },
  spacing: { gap: panel.gap, padding: panel.padding },
});

/**
 * The screen a layout draws at the size, grid and spacing asked for. A template is made at the size (its own layout for that shape);
 * a saved profile like MyDefault keeps its cells and takes the new width and height. A grid too small for the widgets, or an unknown
 * layout, is a `refused` with the reason.
 */
export async function buildScreen(ask: ScreenAsk, sensors?: TemplateInput["sensors"]): Promise<ScreenBuild> {
  const { size } = ask;
  let built: { profile: MonitorProfile; applied?: AppliedTheme; note?: string };
  if (ask.layout === "my-default") {
    const profile = await loadMyDefault();
    built = { profile: size ? { ...profile, ...size } : profile, applied: profile.appliedTheme };
  } else {
    const t = screenTemplateById(ask.layout);
    if (!t) return { refused: `Unknown screen ${ask.layout}` };
    const made = instantiate(t, { name: t.name, width: size?.width ?? t.size.width, height: size?.height ?? t.size.height, sensors });
    const stable = withStableIds(made.profile, made.applied);
    built = { ...stable, ...(made.unbound.length ? { note: `No sensor here for: ${made.unbound.join(", ")}` } : {}) };
  }
  let { profile } = built;
  const grid = { cols: profile.cols, rows: profile.rows };
  if (ask.cells) {
    const r = regrid(profile, ask.cells.cols, ask.cells.rows, zoneName);
    if ("refused" in r) return { refused: r.refused };
    profile = r.profile;
  }
  if (ask.spacing) profile = { ...profile, gap: ask.spacing.gap, padding: ask.spacing.padding };
  return { ...built, profile, grid };
}

/** A page number from the URL, 1-based; anything but a whole number from 1: 1. */
export const pageNumber = (page: string): number => (/^\d+$/.test(page) && Number(page) >= 1 ? Number(page) : 1);

/** The page a screen draws (1-based; under 1, the first; past the last page, the last) and that page as the kiosk's grid sees it. */
export function screenPage(profile: MonitorProfile, page: number): { n: number; view: ProfileView } {
  const n = Math.max(1, Math.min(Math.floor(page) || 1, profile.pages.length));
  return { n, view: profileWithPage(profile, profile.pages[n - 1].id) };
}

/** A zone of the screen view: a widget drawn as the kiosk draws it, or a widget package's labelled placeholder. */
export interface ScreenZone {
  placement: Placement;
  /** A widget package (`plugin.<dev>.<id>`) on fixture data: not in the repo, so a placeholder takes its zone. */
  placeholder: boolean;
}

/** A page's zones as the screen view draws them: its visible placements, each widget package a placeholder unless the data is live. */
export const screenZones = (view: ProfileView, live: boolean): ScreenZone[] => view.placements.filter((p) => p.visible).map((placement) => ({ placement, placeholder: !live && isPackageId(placement.module) }));
