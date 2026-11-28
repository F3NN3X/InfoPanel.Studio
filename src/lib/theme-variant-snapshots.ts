import type { ModuleSettings } from "@/modules/types";
import type { ResolvedVariant } from "@/looks/look";
import type { AppliedTheme, ZoneWrite } from "./applied-theme";
import type { DashboardConfig, MonitorProfile, Placement, ProfilePage } from "./layout";

/**
 * A config saved before the Variant knob recorded its pick in the level's snapshot (`withVariantAt`): a level that
 * shows every value of one variant of the Look it wears gets those values added to its snapshot, so the next Look
 * picked replaces them rather than keeping them as the level's own. A widget has no snapshot: its variant goes into
 * the `zones` of the level whose Look it wears (its page's, when the page wears one of its own, else its screen's), as a
 * template variant's writes do; one with a Look of its own is left alone. Nothing a level shows changes, nothing is
 * dropped, and a level without a snapshot, a variant matched in part and a value changed since stay as they are.
 * Pure: `variantsOf` gives a Look's variants as the knob resolves them.
 */

export type VariantsOf = (lookId: string) => readonly ResolvedVariant[] | undefined;

const CLASSIC = "classic";

const lookOf = (values: ModuleSettings | undefined): string | undefined => (typeof values?.lookId === "string" && values.lookId !== "" ? values.lookId : undefined);

/** The Look a page wears: its own where it sets its skin (and its screen does not lock it), else its screen's. */
function pageLook(p: MonitorProfile, pg: ProfilePage): { look: string; own: boolean } {
  const own = pg.widgetTheme?.follow?.skin === false && p.widgetTheme?.locks?.skin !== true ? lookOf(pg.widgetTheme?.values) : undefined;
  return own ? { look: own, own: true } : { look: lookOf(p.widgetTheme?.values) ?? CLASSIC, own: false };
}

/** The values of the first variant every key of which the values show (as the knob reads them), else none. */
function shown(values: ModuleSettings | undefined, variants: readonly ResolvedVariant[] | undefined): ModuleSettings | undefined {
  const hit = variants?.find((v) => {
    const keys = Object.keys(v.values);
    return keys.length > 0 && keys.every((key) => values?.[key] !== undefined && String(values[key]).toLowerCase() === v.values[key].toLowerCase());
  });
  return hit && Object.fromEntries(Object.keys(hit.values).map((key) => [key, values![key]]));
}

/** A snapshot with a level's variant values added (the same snapshot when it holds them already). */
function recorded(applied: AppliedTheme, values: ModuleSettings | undefined, variants: readonly ResolvedVariant[] | undefined): AppliedTheme {
  const add = shown(values, variants);
  if (!add || Object.entries(add).every(([key, value]) => applied.values[key] === value)) return applied;
  return { ...applied, values: { ...applied.values, ...add } };
}

/** A snapshot with the variants its widgets show added to its writes into them. */
function recordedZones(applied: AppliedTheme, zones: readonly Placement[], variants: readonly ResolvedVariant[] | undefined): AppliedTheme {
  let out = applied;
  for (const z of zones) {
    const add = shown(z.settings, variants);
    const write: ZoneWrite | undefined = out.zones?.[z.id];
    if (!add || Object.entries(add).every(([key, value]) => write?.now[key] === value)) continue;
    // A key the snapshot did not write was unset before the variant, as far as it knows: taking it back clears it.
    out = { ...out, zones: { ...out.zones, [z.id]: { was: write?.was ?? {}, now: { ...write?.now, ...add } } } };
  }
  return out;
}

function profileWith(p: MonitorProfile, variantsOf: VariantsOf): MonitorProfile {
  const screenLook = lookOf(p.widgetTheme?.values) ?? CLASSIC;
  // the screen's widgets: those on pages that wear its Look, with no Look of their own
  const screenZones = p.pages.flatMap((pg) => (pageLook(p, pg).own ? [] : pg.placements.filter((z) => !lookOf(z.settings))));
  const applied = p.appliedTheme && recordedZones(recorded(p.appliedTheme, p.widgetTheme?.values, variantsOf(screenLook)), screenZones, variantsOf(screenLook));
  const pages = p.pages.map((pg) => {
    if (!pg.appliedTheme) return pg;
    const { look, own } = pageLook(p, pg);
    const variants = variantsOf(look);
    const page = recorded(pg.appliedTheme, pg.widgetTheme?.values, variants);
    const next = own ? recordedZones(page, pg.placements.filter((z) => !lookOf(z.settings)), variants) : page;
    return next === pg.appliedTheme ? pg : { ...pg, appliedTheme: next };
  });
  const samePages = pages.every((pg, i) => pg === p.pages[i]);
  if (applied === p.appliedTheme && samePages) return p;
  return { ...p, ...(applied ? { appliedTheme: applied } : {}), pages: samePages ? p.pages : pages };
}

/** The config with each level's variant in its snapshot (see the module comment); the same config when none needs it. */
export function withVariantSnapshots(config: DashboardConfig, variantsOf: VariantsOf): DashboardConfig {
  const profiles = config.profiles.map((p) => profileWith(p, variantsOf));
  return profiles.every((p, i) => p === config.profiles[i]) ? config : { ...config, profiles };
}

/** The Looks a config's levels with a snapshot wear (their widgets' among them), but Classic: the ones whose variants it needs. */
export function snapshotLooks(config: DashboardConfig): string[] {
  const ids = new Set<string>();
  for (const p of config.profiles) {
    if (p.appliedTheme) ids.add(lookOf(p.widgetTheme?.values) ?? CLASSIC);
    for (const pg of p.pages) if (pg.appliedTheme) ids.add(pageLook(p, pg).look);
  }
  ids.delete(CLASSIC);
  return [...ids];
}
