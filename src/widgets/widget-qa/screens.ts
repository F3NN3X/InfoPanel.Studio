import myDefaultFile from "@/widgets/__fixtures__/screens/my-default.json?raw";
import { parseProfileFile } from "@/components/studio/profile-file";
import { zoneName } from "@/components/studio/inspector/zone-meta";
import { hintOf, SIZE_PRESETS } from "@/components/templates/size-presets";
import type { AppliedTheme } from "@/lib/applied-theme";
import { shapeClassOf, type ShapeClass } from "@/lib/infopanel/templates/layout";
import type { MonitorProfile, Placement, ProfileView } from "@/lib/layout";
import { regrid } from "@/lib/page-model/regrid";
import { profileWithPage } from "@/lib/pages";
import { profileGap, profilePadding, trackSize } from "@/lib/profile-grid";
import { SCREEN_TEMPLATES, screenTemplateById } from "@/lib/screen-templates/catalog";
import { instantiate, type TemplateInput } from "@/lib/screen-templates/instantiate";
import { isPackageId } from "@/widgets/recipe/resolve";
import { pageNumber, parseCells, parseSize, parseSpacing, type QaState } from "./params";

export interface ScreenLayout {
  id: string;
  name: string;
}

/** The layouts a screen view offers: the owner's MyDefault, then every shipped screen template. */
export const SCREEN_LAYOUTS: readonly ScreenLayout[] = [{ id: "my-default", name: "MyDefault" }, ...SCREEN_TEMPLATES.map((t) => ({ id: t.id, name: t.name }))];

export interface ScreenSize {
  width: number;
  height: number;
  /** The panel it is ("7″ panel"), where it is a known one. */
  hint?: string;
  /** The shape class a picker groups it under. */
  shape: ShapeClass;
}

/** The app's own panel sizes, with the label and shape class the New screen dialog sorts them by. */
export const SCREEN_SIZES: readonly ScreenSize[] = SIZE_PRESETS.map((s) => ({ ...s, hint: hintOf(s), shape: shapeClassOf(s.width, s.height) }));

export type ScreenBuild = { profile: MonitorProfile; applied?: AppliedTheme; note?: string } | { refused: string };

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

/**
 * The screen a `screen=` view draws, with the size, grid and spacing the URL asks for. A template is made at the size (its own layout
 * for that shape); a saved profile like MyDefault keeps its cells and takes the new width and height. A grid too small for the
 * widgets, or an unknown layout, is a `refused` with the reason.
 */
export async function buildScreen(state: Pick<QaState, "screen" | "size" | "cells" | "spacing">, sensors?: TemplateInput["sensors"]): Promise<ScreenBuild> {
  const size = parseSize(state.size);
  let built: { profile: MonitorProfile; applied?: AppliedTheme; note?: string };
  if (state.screen === "my-default") {
    const profile = await loadMyDefault();
    built = { profile: size ? { ...profile, ...size } : profile, applied: profile.appliedTheme };
  } else {
    const t = screenTemplateById(state.screen);
    if (!t) return { refused: `Unknown screen ${state.screen}` };
    const made = instantiate(t, { name: t.name, width: size?.width ?? t.size.width, height: size?.height ?? t.size.height, sensors });
    const stable = withStableIds(made.profile, made.applied);
    built = { ...stable, ...(made.unbound.length ? { note: `No sensor here for: ${made.unbound.join(", ")}` } : {}) };
  }
  let { profile } = built;
  const cells = parseCells(state.cells);
  if (cells) {
    const r = regrid(profile, cells.cols, cells.rows, zoneName);
    if ("refused" in r) return { refused: r.refused };
    profile = r.profile;
  }
  const spacing = parseSpacing(state.spacing);
  if (spacing) profile = { ...profile, gap: spacing.gap, padding: spacing.padding };
  return { ...built, profile };
}

/** The real size of one cell of a profile at its width and height, and the gap between cells (MyDefault: about 156x42). */
export function cellPx(profile: MonitorProfile): { w: number; h: number; gap: number } {
  const gap = profileGap(profile);
  const pad = profilePadding(profile, true);
  return { w: trackSize(profile.width - 2 * pad, profile.cols, gap), h: trackSize(profile.height - 2 * pad, profile.rows, gap), gap };
}

/** The page a screen view draws (`page=`, 1-based; past the last page, the last) and that page as the kiosk's grid sees it. */
export function screenPage(profile: MonitorProfile, page: string): { n: number; view: ProfileView } {
  const n = Math.min(pageNumber(page), profile.pages.length);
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
