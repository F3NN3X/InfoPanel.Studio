// The pack Looks' cards by name (`look-<id>`), and their widget-style values. Empty until a user pack or a theme package is
// registered (user-packs.ts puts its card and values here), so the kiosk entry carries none of their paint. No pack ships with
// the app: a card name this build does not hold (a removed pack's) draws the default card (`resolveSurface`).
import type { ModuleSettings } from "@/modules/types";
import type { Material } from "./materials";
import { LOOK_IDS } from "./ids";
import { USER_PACKS_MAX } from "./user-pack-config";

export const sampleCards: Record<string, Material> = {};

/** The widget-style values each loaded Look sets under its level's own values (the Look layer, L40); Classic and the skins set none. */
export const lookLayers: Record<string, ModuleSettings> = {};

/**
 * Each registered pack Look's T1 colours as flat `#rrggbb` (its first mode): the screen and page colour tokens a Look sets
 * (`lookThemeTokens`, src/lib/theme.ts), so the theme card, panels and the app's own chrome on the screen follow the Look.
 */
export const lookColours: Record<string, Record<string, string>> = {};

/** Each registered pack Look's name (its look.json `name`), for the parts that name a Look without loading it (`lookName`). */
export const lookNames: Record<string, string> = {};

/**
 * The Look ids a stored config names that this build does not have: the user packs (P12b) and theme packages
 * (`theme.<publisher>.<name>`, Phase 3) it may wear, for `registerUserPacks` and `registerPackageThemes` to look for.
 */
export const userLookIds = (config: unknown): string[] =>
  [...new Set([...JSON.stringify(config).matchAll(/"lookId":"([a-z0-9][a-z0-9-]{0,47}|theme\.[a-z0-9][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9-]{0,47})"/g)].map((m) => m[1]))]
    .filter((id) => !LOOK_IDS.includes(id))
    .slice(0, USER_PACKS_MAX);
