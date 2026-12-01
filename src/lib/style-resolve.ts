import type { ModuleSetting, ModuleSettings } from "@/modules/types";
import type { GeneralSettings } from "./general";
import {
  following,
  lookLayerOf,
  pageCustom,
  sectionOfKey,
  THEMED_KEYS,
  themeKeyOf,
  type SectionFlags,
  type SectionId,
  type ThemeLevels,
  type WidgetTheme,
} from "./theme-model";

/**
 * Where a widget's look comes from, on the theme model (`theme-model.ts`).
 * Only the themed keys are layered, lowest first:
 *
 *   module default → the app's clock (`general.clock`) → the Look's values
 *   (`lookLayerOf`, the Look the strongest layer names) → profile theme →
 *   page theme (only for a section the page made its own and the profile
 *   does not lock) → the widget's own
 *
 * A Look the page names of its own sits over the profile theme instead, so
 * the page draws the Look it picked; its own values still beat it.
 *
 * A clock a level sets, "auto" (the locale's) included, beats the app's,
 * as the dashboard's clock was beaten before v16.
 *
 * A card is one unit (docs/theming.md): a Look's ink — text, secondary
 * text and status colours — goes with the Look's card. On a card a stronger
 * layer chose, the card's tone inks it, so a light Look's navy text cannot
 * land on a dark card. Ink a level sets of its own stays (the card checks
 * its contrast). The `theme`
 * card is the active Look's own card where that Look has one (Classic and
 * the skins keep the token card), and so is `auto` (the skin's own card).
 *
 * A widget section that follows the theme (the default, and always while
 * the profile locks it) skips the widget's own values for its keys — they
 * stay stored, inactive. Other keys (sensor, layout, title, …) always come
 * from the widget. With the widget's schema (`defs`), a per-widget row
 * keeps its own value while its section follows, and a colour row with a
 * palette role reads the role's theme colour (SPEC §3.2 `themeKey`).
 */

/** The layer a resolved look value comes from ("app": the app settings' clock). */
export type StyleSource = "default" | "app" | "look" | "profile" | "page" | "own";

/** The app settings' layer under every screen: its 12 / 24 h clock, else none. */
export const appLayer = (general: GeneralSettings | undefined): ModuleSettings | undefined =>
  general?.clock ? { clock: general.clock } : undefined;

/** The theme a placement renders under, with the names its Follow bars show. */
export interface Appearance extends ThemeLevels {
  profileName?: string;
  pageName?: string;
}

export interface StyleInput {
  /** The lowest layer (a panel's legacy look). */
  moduleDefaults?: ModuleSettings;
  levels?: ThemeLevels;
  /** The widget's saved settings (content and look). */
  own?: ModuleSettings;
  /** The widget's follow flags (absent: every section follows). */
  follow?: SectionFlags;
  /** The widget's schema, for `perWidget` rows and palette `role`s (absent: neither applies). */
  defs?: readonly Pick<ModuleSetting, "key" | "role" | "perWidget">[];
}

/** The keys that ink a card (its text, secondary text and status colours, tuned for its tone): a Look's go with its card (see the module comment). */
export const CARD_INK: readonly string[] = ["textColor", "mutedColor", "ok", "warn", "crit"];

/** A row of the schema as the resolution reads it. */
type RowDef = Pick<ModuleSetting, "key" | "role" | "perWidget">;

export interface ResolvedStyle {
  /** Other keys from `own`, themed keys from the strongest layer that applies. */
  settings: ModuleSettings;
  /** The layer of each themed key that is set somewhere. */
  source: Record<string, StyleSource>;
}

/** A profile view's or a stored profile's page theme and names. */
interface ProfileLike {
  id?: string;
  name?: string;
  widgetTheme?: WidgetTheme;
  pageId?: string;
  pageTheme?: WidgetTheme;
}

/** The theme a profile (one page of it) renders under. */
export function appearanceOf(
  config: { general?: GeneralSettings; profiles?: { id: string; pages: { id: string; name: string }[] }[] },
  profile: ProfileLike | undefined
): Appearance {
  const pages = config.profiles?.find((p) => p.id === profile?.id)?.pages;
  const page = pages?.find((pg) => pg.id === profile?.pageId) ?? pages?.[0];
  return {
    base: appLayer(config.general),
    profile: profile?.widgetTheme,
    page: profile?.pageTheme,
    profileName: profile?.name,
    pageName: page?.name,
  };
}

/** Whether the profile locks a section (the colour lock forces a panel's widget colours too). */
export const lockedIn = (appearance: Appearance | undefined, sec: SectionId): boolean =>
  appearance?.profile?.locks?.[sec] === true;

/** Layer the themed keys (see the module comment). */
export function resolveStyle(input: StyleInput): ResolvedStyle {
  const levels = input.levels ?? {};
  const settings: ModuleSettings = {};
  const source: Record<string, StyleSource> = {};
  const perWidget = new Set((input.defs ?? []).filter((d) => d.perWidget).map((d) => d.key));
  /** The strongest layer of a themed key, the widget's own value only where `ownApplies`. */
  let look: ModuleSettings | undefined;
  /** Whether the Look is the page's own: it then draws over the screen's values, as the screen's Look under them. */
  let pageLook = false;
  const layerOf = (key: string, ownValue: unknown, ownApplies: boolean): [StyleSource, unknown] | undefined => {
    const sec = sectionOfKey(key)!;
    const pageOwn = pageCustom(levels, sec);
    const layers: [StyleSource, unknown][] = [
      ["own", ownApplies ? ownValue : undefined],
      ["page", pageOwn ? levels.page?.values?.[key] : undefined],
      ["look", pageLook ? look?.[key] : undefined],
      ["profile", levels.profile?.values?.[key]],
      ["look", pageLook ? undefined : look?.[key]],
      ["app", levels.base?.[key]],
      ["default", input.moduleDefaults?.[key]],
    ];
    return layers.find(([, value]) => value !== undefined);
  };
  // The Look the widget shows (its own where its Look section is custom) sets the values under the levels' own.
  const lookHit = layerOf("lookId", input.own?.lookId, perWidget.has("lookId") || !following(levels, input.follow, "skin"));
  look = lookHit && lookLayerOf(lookHit[1]);
  pageLook = lookHit?.[0] === "page";
  for (const [key, value] of Object.entries(input.own ?? {})) {
    if (!THEMED_KEYS.has(key)) settings[key] = value;
  }
  const keys = new Set([
    ...Object.keys(input.moduleDefaults ?? {}),
    ...Object.keys(levels.base ?? {}),
    ...Object.keys(levels.profile?.values ?? {}),
    ...Object.keys(levels.page?.values ?? {}),
    ...Object.keys(look ?? {}),
    ...Object.keys(input.own ?? {}),
  ]);
  for (const key of keys) {
    const sec = sectionOfKey(key);
    if (!sec) continue;
    const hit = layerOf(key, input.own?.[key], perWidget.has(key) || !following(levels, input.follow, sec));
    if (!hit) continue;
    settings[key] = hit[1] as ModuleSettings[string];
    source[key] = hit[0];
  }
  // `theme` and `auto` (the skin's own card) are the active Look's card where it has one.
  const lookId = lookHit?.[1];
  if ((settings.surface === "theme" || settings.surface === "auto") && typeof look?.surface === "string") {
    settings.surface = look.surface;
    source.surface = "look";
  }
  // A Look's ink goes with the Look's cards: on a card that is not one of them, the card's tone inks it instead.
  const card = settings.surface;
  if (typeof look?.surface === "string" && typeof card === "string" && card !== `look-${lookId}` && !card.startsWith(`look-${lookId}--`)) {
    for (const key of CARD_INK) {
      if (source[key] !== "look") continue;
      delete settings[key];
      delete source[key];
    }
  }
  for (const def of input.defs ?? []) withRole(def);
  return { settings, source };

  /** A colour row with a palette role: the role's theme colour, its own value only while its section is custom. */
  function withRole(def: RowDef) {
    const role = themeKeyOf(def);
    const sec = sectionOfKey(role);
    if (role === def.key || !sec || def.perWidget) return;
    const hit = layerOf(role, input.own?.[def.key], !following(levels, input.follow, sec));
    if (hit) {
      settings[def.key] = hit[1] as ModuleSettings[string];
      source[def.key] = hit[0];
    } else delete settings[def.key];
  }
}

/**
 * Each zone of a profile resolved under the theme of the page that holds
 * it (the island reads zones from every page); a zone of no page: its own.
 */
export function zoneResolver(
  config: { general?: GeneralSettings },
  profile: {
    widgetTheme?: WidgetTheme;
    pages: { widgetTheme?: WidgetTheme; placements: { id: string }[] }[];
  },
  /** A zone's schema (its module's settings), for per-widget rows and palette roles. */
  defsOf?: (p: { id: string; module?: string }) => readonly RowDef[] | undefined
): (p: { id: string; module?: string; settings?: ModuleSettings; follow?: SectionFlags }) => ModuleSettings | undefined {
  const pageOf = new Map(profile.pages.flatMap((pg) => pg.placements.map((z) => [z.id, pg] as const)));
  return (p) => {
    const page = pageOf.get(p.id);
    if (!page) return p.settings;
    return resolveWith({ base: appLayer(config.general), profile: profile.widgetTheme, page: page.widgetTheme }, p.settings, p.follow, undefined, defsOf?.(p));
  };
}

/** A widget's settings under a theme (`own` with its follow flags; `defs` its schema, see `StyleInput`). */
export function resolveWith(
  appearance: ThemeLevels | undefined,
  own: ModuleSettings | undefined,
  follow: SectionFlags | undefined,
  moduleDefaults?: ModuleSettings,
  defs?: readonly RowDef[]
): ModuleSettings | undefined {
  if (!appearance) return own;
  const { settings } = resolveStyle({ moduleDefaults, levels: appearance, own, follow, defs });
  return Object.keys(settings).length > 0 ? settings : undefined;
}
