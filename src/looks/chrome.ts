// The colours a worn pack gives the page's chrome, the island's pill and the alerts' cards (L25): the pack's own surface, text and edge,
// so a light pack does not carry a black pill. No blur: the page's 8 backdrop layers reserve one each for the island and an alert layer.
import type { CSSProperties } from "react";
import type { PanelDef } from "@/lib/panel-model";
import { hexToHsl } from "@/lib/theme";
import { contrastOf } from "@/looks/status";
import { cssColour, flatOver, over, parseColour } from "./colour";
import { resolveT1, type Look } from "./look";

/** A stack or grid panel on a pack Look (L67): the card's theme tokens and the check on an item's own colour. Built here so the entry carries none of it. */
export interface PackPanel {
  /** The theme tokens the card and its widgets read, re-scoped to the pack's surface, text, muted text and edge. */
  vars: CSSProperties;
  /** The overlay layout's title badge (the black tint without a pack). */
  badge: CSSProperties;
  /** A light pack's overlay layout: its dark text cannot sit on the black scrim, so the panel takes the card's tokens as a stack does and `overlayCss` plates it. Unset, a dark pack keeps the theme's tokens and the black scrim. */
  overlay?: Pick<PackPanel, "vars" | "legible">;
  /** The panel without the item colours that vanish on the pack's card (a white item on Paper). */
  legible: (panel: PanelDef) => PanelDef;
}

export interface PackChrome {
  fill: string;
  ink: string;
  edge: string;
  /** The Look's muted text (the panels' secondary text, L67). */
  muted: string;
  /** The Look's accent (the screen's, through `at`): the colour of the stage's glow (L81) and the island slab's edge. */
  accent: string;
  panel: PackPanel;
  /** The page header (title, muted text) in the pack's text; unset when that text does not hold on the pack's page (a light card on a dark page), and the theme's stays. */
  page?: CSSProperties;
  /** Per severity, the alert and island `slab` layouts' colours (look.json `layouts`). */
  tones: Record<Severity, SlabTone>;
  /** The Look's body font as a stack (look.json `fonts.body`): what the alerts, the island and the toasts are set in, unless the island has a font of its own. */
  font: string;
  /** The Look's display font over its body font (`fonts.display`; unset, the body font). */
  display: string;
  /** The warning banner's tone for the screen's warn (`bannerTone`), here so the kiosk entry carries none of it. */
  banner: (warn?: string) => SlabTone | undefined;
  /** An alert card's tone that is not a slab nor the banner (a toast, an overlay, the island's notice): the severity's tone as the banner's, on a lighter tint; unset, the app's colour. */
  card: (severity: Severity) => SlabTone | undefined;
  /** The chrome as a screen wears it: its accent and tones from the screen's own colours over the Look's (`ChromeScreen`); the same chrome when it sets none. */
  at: (screen: ChromeScreen) => PackChrome;
}

/**
 * The screen's own accent and status colours, as its theme level resolves them (a Look variant's, the user's; `pageSkinOf`): they
 * replace the Look's before its aliases are read, so a tone the Look aliases to its accent (Cyberspec's info) follows the screen's.
 */
export interface ChromeScreen {
  accent?: string;
  warn?: string;
  crit?: string;
}

const SCREEN_KEYS = ["accent", "warn", "crit"] as const;

type Severity = "info" | "warning" | "critical";

/** A severity as the `slab` layouts draw it: the Look's info, warn or crit as the slab, the card tinted with it, the title in it where it holds 4.5:1 on that tint (else the pack's text). */
export interface SlabTone {
  tone: string;
  fill: string;
  title: string;
}

/** How much of the tone the card takes: a critical alert reads as a red card, the others as a tinted one. */
const SLAB_TINT = { info: 0.08, warning: 0.08, critical: 0.22 } as const;
/** How much of the warn tone the warning banner's strip takes: a band across the page reads as a warning before its text is read. */
const BANNER_TINT = 0.22;
/** A card in a severity's tone (a toast, an overlay): tinted as the slab's info and warning cards are, not banded as the banner. */
const CARD_TINT = SLAB_TINT.warning;

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX8 = /^(#[0-9a-f]{6})[0-9a-f]{2}$/i;
/** The smallest contrast an item's own colour keeps against the pack's card before the pack's text replaces it. */
const OWN_COLOR_MIN = 3;
/** Text the page header draws holds this on the pack's page. */
const TEXT_MIN = 4.5;

/** The panel's tokens are HSL triplets, so only the colours that are `#rrggbb` are taken; on a dark pack the overlay layout keeps the theme's (its text sits on a black scrim). */
function panelOf(fill: string, ink: string, edge: string, muted: string): PackPanel {
  const tokens: [string, string][] = [["--card", fill], ["--foreground", ink], ["--card-foreground", ink], ["--muted-foreground", muted], ["--border", edge]];
  // An item's own colour with an alpha is read as opaque, the case that vanishes; rgb(), hsl() and names are not read, and keep their colour.
  const lost = (color: string | undefined) => !!color && (contrastOf(color.replace(HEX8, "$1"), fill) ?? OWN_COLOR_MIN) < OWN_COLOR_MIN;
  const vars = Object.fromEntries(tokens.filter(([, hex]) => HEX6.test(hex)).map(([name, hex]) => [name, hexToHsl(hex)])) as CSSProperties;
  const legible: PackPanel["legible"] = (panel) => (panel.widgets.some((w) => lost(w.color)) ? { ...panel, widgets: panel.widgets.map((w) => (lost(w.color) ? { ...w, color: undefined } : w)) } : panel);
  const light = HEX6.test(fill) && (contrastOf(fill, "#000000") ?? 0) > (contrastOf(ink, "#000000") ?? 0);
  return { badge: { backgroundColor: fill, color: ink }, vars, legible, overlay: light ? { vars, legible } : undefined };
}

/**
 * The rules of a light pack's overlay panel (`PackPanel.overlay`), mounted with the pack's CSS so the entry carries none of them: the
 * scrim takes the card's colour, as decoration, and each band of widgets sits on a plate of the card, on which the validator holds the
 * pack's text at 4.5:1, so the art shows between the plates and the text never sits on it. Ours, unlayered to beat the scrim's utilities.
 */
export const overlayCss = (id: string): string => {
  const panel = `.wp-panel[data-look="${id}"][data-panel-layout="overlay"]`;
  return `${panel} .wp-panel-scrim{background:hsl(var(--card)/.5)}${panel} .wp-band{background:hsl(var(--card));border-radius:calc(var(--radius)/2);padding:2px 6px}`;
};

/** The Look's T1 values in `mode` with the screen's own colours (those that can be read) in place of its accent, warn and crit. */
function screenT1(look: Look, mode: Look["modes"]["supported"][number], screen: ChromeScreen) {
  const own = SCREEN_KEYS.flatMap((k) => (screen[k] && parseColour(screen[k]) ? [[k, { value: screen[k] }] as const] : []));
  const block = look.t1[mode] ?? Object.values(look.t1)[0];
  return resolveT1(own.length > 0 && block ? { ...look, t1: { [mode]: { ...block, ...Object.fromEntries(own) } } } : look, mode);
}

/**
 * A pack's chrome from its Look's first supported mode, under the screen's own colours (`screen`; unset, the Look's). The loader sets
 * the Look's (`Pack.chrome`) and a screen takes its own through `at`, so the kiosk entry never loads `resolveT1` for it; without a pack
 * (Classic, a skin or a sample) the app keeps its own.
 */
export function chromeOf(look: Look, screen: ChromeScreen = {}): PackChrome {
  const t1 = screenT1(look, look.modes.supported[0], screen);
  // The text and edge as drawn (L-8): an rgb() or hsl() is a hex, an alpha is laid over the card, so the panels and the contrast read the colour on screen.
  const [ink, muted, edge] = [t1.fg, t1.muted, t1.border].map((c) => flatOver(c, t1.surface));
  const panel = panelOf(t1.surface, ink, edge, muted);
  // the page header sits on the page, so its text is laid over the page's colour
  const bg = parseColour(t1.bg)?.hex ?? t1.bg;
  const [pageInk, pageMuted] = [t1.fg, t1.muted].map((c) => flatOver(c, bg));
  const holds = (color: string) => (contrastOf(color, bg) ?? 0) >= TEXT_MIN;
  const tone = (value: string, tint: number): SlabTone => {
    const hex = flatOver(value, t1.surface);
    const [own, card] = [parseColour(hex)?.hex, parseColour(t1.surface)?.hex];
    const fill = own && card ? over(own, tint, card) : t1.surface;
    return { tone: hex, fill, title: (contrastOf(hex, fill) ?? 0) >= TEXT_MIN ? hex : ink };
  };
  const tones = { info: tone(t1.info, SLAB_TINT.info), warning: tone(t1.warn, SLAB_TINT.warning), critical: tone(t1.crit, SLAB_TINT.critical) };
  const body = `${look.fonts.body}, system-ui, sans-serif`;
  const display = look.fonts.display && look.fonts.display !== "{body}" ? `${look.fonts.display}, ${body}` : body;
  const fill = t1.surface;
  const same = (s: ChromeScreen) => SCREEN_KEYS.every((k) => (s[k] || undefined) === (screen[k] || undefined));
  const chrome: PackChrome = {
    fill,
    ink,
    edge,
    muted,
    accent: cssColour(t1.accent),
    panel,
    page: holds(pageInk) && holds(pageMuted) ? { ...panel.vars, color: pageInk } : undefined,
    tones,
    font: body,
    display,
    banner: (warn) => bannerTone({ fill, ink, tones }, warn),
    card: (severity) => bannerTone({ fill, ink, tones }, tones[severity].tone, CARD_TINT),
    at: (s) => (same(s) ? chrome : chromeOf(look, s)),
  };
  return chrome;
}

/**
 * The warning banner under a pack: the strip tinted with the Look's warn (`warn`: the screen's variant's, else the Look's) and edged
 * and marked in it, its text the pack's where that holds 4.5:1 on the tint, its muted text too (index.css mixes it 78 % text over the
 * fill). Unset where the warn or the text cannot be read or does not hold, and the banner keeps the app's amber on the pack's card.
 * `tint`: how much of the tone the card takes (a toast's is lighter); `warn` may be any severity's tone (`PackChrome.card`).
 */
export function bannerTone(chrome: Pick<PackChrome, "fill" | "ink" | "tones">, warn: string = chrome.tones.warning.tone, tint: number = BANNER_TINT): SlabTone | undefined {
  const [own, card, ink] = [parseColour(flatOver(warn, chrome.fill))?.hex, parseColour(chrome.fill)?.hex, parseColour(chrome.ink)?.hex];
  if (!own || !card || !ink) return undefined;
  const fill = over(own, tint, card);
  const holds = [ink, over(ink, 0.78, fill)].every((text) => (contrastOf(text, fill) ?? 0) >= TEXT_MIN);
  return holds ? { tone: own, fill, title: ink } : undefined;
}
