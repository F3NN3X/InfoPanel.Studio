/**
 * Theme engine — shadcn-style CSS variable tokens.
 *
 * Each token is stored as an HSL triplet string (e.g. "240 10% 3.9%") and is
 * written to the document root as a CSS custom property, exactly like
 * shadcn/ui. Components use the semantic Tailwind classes (bg-card,
 * text-foreground, border-border, ...) which map to hsl(var(--token)).
 */

// relative, with its extension: the Node tools (tools/looks/generate.mjs) load this file without the bundler's aliases
import { isLookId } from "../looks/ids.ts";
import { isUnreadLook } from "../looks/unread-looks.ts";
import { lookColours } from "../looks/look-colours.ts";

export interface ThemeTokens {
  background: string;
  foreground: string;
  card: string;
  "card-foreground": string;
  popover: string;
  "popover-foreground": string;
  primary: string;
  "primary-foreground": string;
  secondary: string;
  "secondary-foreground": string;
  muted: string;
  "muted-foreground": string;
  accent: string;
  "accent-foreground": string;
  destructive: string;
  "destructive-foreground": string;
  border: string;
  input: string;
  ring: string;
}

export type ThemePresetName =
  | "zinc"
  | "neutral"
  | "slate"
  | "ocean"
  | "forest"
  | "paper";

export interface ThemePreset {
  name: ThemePresetName;
  label: string;
  tokens: ThemeTokens;
}

export const DEFAULT_THEME: ThemeTokens = {
  background: "240 10% 3.9%",
  foreground: "0 0% 98%",
  card: "240 10% 3.9%",
  "card-foreground": "0 0% 98%",
  popover: "240 10% 3.9%",
  "popover-foreground": "0 0% 98%",
  primary: "0 0% 98%",
  "primary-foreground": "240 5.9% 10%",
  secondary: "240 3.7% 15.9%",
  "secondary-foreground": "0 0% 98%",
  muted: "240 3.7% 15.9%",
  "muted-foreground": "240 5% 64.9%",
  accent: "240 3.7% 15.9%",
  "accent-foreground": "0 0% 98%",
  destructive: "0 62.8% 30.6%",
  "destructive-foreground": "0 0% 98%",
  border: "240 3.7% 15.9%",
  input: "240 3.7% 15.9%",
  ring: "240 4.9% 83.9%",
};

export const THEME_PRESETS: ThemePreset[] = [
  { name: "zinc", label: "Zinc", tokens: DEFAULT_THEME },
  {
    name: "neutral",
    label: "Neutral",
    tokens: {
      background: "0 0% 4%",
      foreground: "0 0% 98%",
      card: "0 0% 5%",
      "card-foreground": "0 0% 98%",
      popover: "0 0% 4%",
      "popover-foreground": "0 0% 98%",
      primary: "0 0% 98%",
      "primary-foreground": "0 0% 9%",
      secondary: "0 0% 15%",
      "secondary-foreground": "0 0% 98%",
      muted: "0 0% 15%",
      "muted-foreground": "0 0% 64%",
      accent: "0 0% 15%",
      "accent-foreground": "0 0% 98%",
      destructive: "0 62% 31%",
      "destructive-foreground": "0 0% 98%",
      border: "0 0% 15%",
      input: "0 0% 15%",
      ring: "0 0% 84%",
    },
  },
  {
    name: "slate",
    label: "Slate",
    tokens: {
      background: "222.2 84% 5%",
      foreground: "210 40% 98%",
      card: "222.2 84% 5%",
      "card-foreground": "210 40% 98%",
      popover: "222.2 84% 5%",
      "popover-foreground": "210 40% 98%",
      primary: "210 40% 98%",
      "primary-foreground": "222.2 47% 11%",
      secondary: "217.2 32.8% 17.6%",
      "secondary-foreground": "210 40% 98%",
      muted: "217.2 32.8% 17.6%",
      "muted-foreground": "215 20% 65%",
      accent: "217.2 32.8% 17.6%",
      "accent-foreground": "210 40% 98%",
      destructive: "0 62.8% 30.6%",
      "destructive-foreground": "210 40% 98%",
      border: "217.2 32.8% 17.6%",
      input: "217.2 32.8% 17.6%",
      ring: "217.2 91.2% 59.8%",
    },
  },
  {
    name: "ocean",
    label: "Ocean",
    tokens: {
      background: "210 45% 7%",
      foreground: "200 30% 96%",
      card: "210 40% 10%",
      "card-foreground": "200 30% 96%",
      popover: "210 45% 7%",
      "popover-foreground": "200 30% 96%",
      primary: "199 89% 55%",
      "primary-foreground": "210 45% 8%",
      secondary: "210 35% 18%",
      "secondary-foreground": "200 30% 96%",
      muted: "210 35% 18%",
      "muted-foreground": "205 20% 65%",
      accent: "210 35% 18%",
      "accent-foreground": "200 30% 96%",
      destructive: "0 62.8% 30.6%",
      "destructive-foreground": "200 30% 96%",
      border: "210 35% 20%",
      input: "210 35% 20%",
      ring: "199 89% 55%",
    },
  },
  {
    name: "forest",
    label: "Forest",
    tokens: {
      background: "150 30% 7%",
      foreground: "140 25% 96%",
      card: "150 28% 10%",
      "card-foreground": "140 25% 96%",
      popover: "150 30% 7%",
      "popover-foreground": "140 25% 96%",
      primary: "142 70% 55%",
      "primary-foreground": "150 30% 8%",
      secondary: "150 25% 18%",
      "secondary-foreground": "140 25% 96%",
      muted: "150 25% 18%",
      "muted-foreground": "145 15% 65%",
      accent: "150 25% 18%",
      "accent-foreground": "140 25% 96%",
      destructive: "0 62.8% 30.6%",
      "destructive-foreground": "140 25% 96%",
      border: "150 25% 20%",
      input: "150 25% 20%",
      ring: "142 70% 55%",
    },
  },
  {
    name: "paper",
    label: "Paper (light)",
    tokens: {
      background: "0 0% 100%",
      foreground: "240 10% 3.9%",
      card: "0 0% 100%",
      "card-foreground": "240 10% 3.9%",
      popover: "0 0% 100%",
      "popover-foreground": "240 10% 3.9%",
      primary: "240 5.9% 10%",
      "primary-foreground": "0 0% 98%",
      secondary: "240 4.8% 95.9%",
      "secondary-foreground": "240 5.9% 10%",
      muted: "240 4.8% 95.9%",
      "muted-foreground": "240 3.8% 42%",
      accent: "240 4.8% 95.9%",
      "accent-foreground": "240 5.9% 10%",
      destructive: "0 72.2% 50.6%",
      "destructive-foreground": "0 0% 98%",
      border: "240 5.9% 90%",
      input: "240 5.9% 90%",
      ring: "240 5.9% 10%",
    },
  },
];

/** Convert an "h s% l%" triplet to "#rrggbb" for native color inputs. */
export function hslToHex(hsl: string): string {
  const [h, sRaw, lRaw] = hsl.split(" ").map((p) => p.replace("%", ""));
  const hNum = parseFloat(h);
  const s = parseFloat(sRaw) / 100;
  const l = parseFloat(lRaw) / 100;
  const k = (n: number) => (n + hNum / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    Math.round(
      255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))
    );
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

/** Convert a "#rrggbb" value back to an "h s% l%" triplet. */
export function hexToHsl(hex: string): string {
  const m = hex.replace("#", "");
  const r = parseInt(m.slice(0, 2), 16) / 255;
  const g = parseInt(m.slice(2, 4), 16) / 255;
  const b = parseInt(m.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h =
      max === r
        ? (g - b) / d + (g < b ? 6 : 0)
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
    h /= 6;
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(
    l * 100
  )}%`;
}

const TOKEN_KEYS = Object.keys(DEFAULT_THEME) as (keyof ThemeTokens)[];

/** A stored partial theme (a profile's own colours): token strings only; undefined when empty. */
export function normalizeThemePatch(input: unknown): Partial<ThemeTokens> | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
  const v = input as Record<string, unknown>;
  const out = Object.fromEntries(
    TOKEN_KEYS.filter((k) => typeof v[k] === "string").map((k) => [k, v[k] as string])
  ) as Partial<ThemeTokens>;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The built-in corner radius in rem (shadcn --radius). */
export const DEFAULT_RADIUS = 0.5;

/** A screen (or the page of it that is shown) as `resolveTheme` reads it. */
export interface ThemeHolder {
  theme?: Partial<ThemeTokens>;
  radius?: number;
  /** The screen's widget theme: its Look (`values.lookId`) and locks. */
  widgetTheme?: { values?: Record<string, unknown>; locks?: Partial<Record<string, boolean>> };
  /** What the last theme picked at the screen wrote: colours that still equal its `tokens` are the theme's, not the screen's own. */
  appliedTheme?: { tokens?: Partial<ThemeTokens> };
}

/** The Look a screen shows on a page: the page's own where its Look section is its own (and not locked), else the screen's. */
export function shownLookId(screen: Pick<ThemeHolder, "widgetTheme"> | undefined, page?: { widgetTheme?: { values?: Record<string, unknown>; follow?: Partial<Record<string, boolean>> } }): string | undefined {
  const own = page?.widgetTheme?.follow?.skin === false && screen?.widgetTheme?.locks?.skin !== true ? page.widgetTheme.values?.lookId : undefined;
  const id = own ?? screen?.widgetTheme?.values?.lookId;
  return typeof id === "string" ? id : undefined;
}

/**
 * The colour tokens a Look sets (docs/theming.md, "The Look owns the colour tokens"): its T1 colours as the shadcn tokens, so the theme card,
 * panels, the island and Tailwind's `bg-card` / `text-foreground` follow the Look. Undefined for a Look with no T1 colours (Classic, the skins).
 */
export function lookThemeTokens(lookId: string | undefined): ThemeTokens | undefined {
  const c = lookId === undefined ? undefined : lookColours[lookId];
  if (!c?.bg || !c.surface || !c.fg) return undefined;
  const h = (name: string, fallback: string) => (c[name] ? hexToHsl(c[name]) : fallback);
  const fg = hexToHsl(c.fg);
  const surface2 = h("surface-2", hexToHsl(c.surface));
  return {
    background: hexToHsl(c.bg),
    foreground: fg,
    card: hexToHsl(c.surface),
    "card-foreground": fg,
    popover: hexToHsl(c.surface),
    "popover-foreground": fg,
    primary: h("accent", fg),
    "primary-foreground": h("accent-on", hexToHsl(c.surface)),
    secondary: surface2,
    "secondary-foreground": fg,
    muted: surface2,
    "muted-foreground": h("muted", fg),
    accent: surface2,
    "accent-foreground": fg,
    destructive: h("crit", DEFAULT_THEME.destructive),
    "destructive-foreground": h("accent-on", DEFAULT_THEME["destructive-foreground"]),
    border: h("border", surface2),
    input: h("border", surface2),
    ring: h("focus-ring", h("accent", fg)),
  };
}

const sameTokens = (a: Partial<ThemeTokens> | undefined, b: Partial<ThemeTokens> | undefined): boolean => {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<keyof ThemeTokens>;
  return [...keys].every((k) => a?.[k] === b?.[k]);
};

/** Whether a screen's colours are its own: changed since the last theme picked there wrote them. */
const ownColours = (profile: ThemeHolder | undefined): boolean => profile?.theme !== undefined && (profile.appliedTheme?.tokens === undefined || !sameTokens(profile.theme, profile.appliedTheme.tokens));

/**
 * Whether a screen's colours come from its Look and the Look isn't known now (its pack or package can't be read): `resolveTheme` then gives
 * the built-in ones, to draw with. They are not the screen's, so nothing is saved from them.
 */
export function coloursUnknown(profile: ThemeHolder | undefined): boolean {
  const id = shownLookId(profile);
  return isUnreadLook(id) && !isLookId(id) && !ownColours(profile);
}

/**
 * The theme a screen shows (on `page`, when given): its own colours / radius over the built-in ones (each screen owns its look since
 * config v16). A Look with colours (a pack's) sets them instead, unless the screen's colours are its own: changed since the last theme
 * picked there wrote them. A page that wears a Look of its own shows that Look's colours.
 */
export function resolveTheme(profile?: ThemeHolder, page?: Parameters<typeof shownLookId>[1]): { tokens: ThemeTokens; radius: number } {
  const radius = profile?.radius ?? DEFAULT_RADIUS;
  const pageLook = page && shownLookId(profile, page) !== shownLookId(profile);
  const fromLook = pageLook || !ownColours(profile) ? lookThemeTokens(shownLookId(profile, page)) : undefined;
  if (fromLook) return { tokens: fromLook, radius };
  return { tokens: profile?.theme ? { ...DEFAULT_THEME, ...profile.theme } : DEFAULT_THEME, radius };
}

/** A theme (+ corner radius) as CSS variables (`--background`, ..., `--radius`). */
export function themeVars(tokens: ThemeTokens, radius = 0.5): Record<string, string> {
  return {
    ...Object.fromEntries(Object.entries(tokens).map(([key, value]) => [`--${key}`, value])),
    "--radius": `${radius}rem`,
  };
}

/** The mode a card colour (an HSL triplet, "240 10% 96%") draws in (`data-mode`, D3): light when its lightness is over 50. */
export const cardMode = (card: string): "dark" | "light" => (Number.parseFloat(card.split(/\s+/)[2]) > 50 ? "light" : "dark");

/** The mode a theme draws in: light when its card is light. */
export const themeMode = (tokens: ThemeTokens): "dark" | "light" => cardMode(tokens.card);

/** The mode the page itself draws in (`data-page-mode`): light when its background is light. A see-through card is inked for it. */
export const pageMode = (tokens: ThemeTokens): "dark" | "light" => cardMode(tokens.background);

/** Write a theme (+ corner radius) to the document root as CSS variables, its mode as `data-mode` and its page's as `data-page-mode`. */
export function applyTheme(tokens: ThemeTokens, radius = 0.5): void {
  const root = document.documentElement;
  root.dataset.mode = themeMode(tokens);
  root.dataset.pageMode = pageMode(tokens);
  for (const [key, value] of Object.entries(themeVars(tokens, radius))) {
    root.style.setProperty(key, value);
  }
}
