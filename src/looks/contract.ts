// The card's token contract (docs/theming.md): the `--w-*` set every card root carries, so a widget or a plugin reads `var(--w-fg)`
// with no fallback, and the guard that keeps a card's ink readable on it. No React; the shell (`Widget.tsx`) sets these.
import type { CSSProperties } from "react";
import { flatOver } from "./colour";
import { STATUS, STATUS_LIGHT, contrastOf, lightHex, oklabMix, overHex, statusInk } from "./status";

/** The contract's names, in the order docs/theming.md lists them: a card root sets every one. */
export const CONTRACT_TOKENS = [
  "--w-card", "--w-fg", "--w-muted", "--w-faint", "--w-accent", "--w-accent-on", "--w-track", "--w-border", "--w-fill",
  "--w-ok", "--w-warn", "--w-crit", "--w-s1", "--w-s2", "--w-s3", "--w-s4", "--w-s5", "--w-s6",
] as const;

/**
 * The contrast under which a card's text (3:1) and secondary text (2:1) are unreadable, and the card's tone inks it instead: a floor
 * for colours a level picked, not the bar a Look's own ink is held to (4.5:1 and 3:1, `READABLE`, the render check's).
 */
export const INK_CONTRAST = { fg: 3, muted: 2 } as const;

/** The contrast a Look's own ink keeps on its cards (WCAG AA body text, and secondary text). */
export const READABLE = { fg: 4.5, muted: 3 } as const;

/** The card's flat colour as `#rrggbb`, when the material says (its export colour, an alpha laid over black), else undefined. */
export function cardHex(exportColour: string | null | undefined): string | undefined {
  if (!exportColour) return undefined;
  const flat = flatOver(exportColour, "#000000");
  return /^#[\da-f]{6}$/i.test(flat) ? flat : undefined;
}

/**
 * The colours a card is inked with, its own text and secondary text dropped where they would not read on the card (`card`, a flat
 * colour): the card's tone inks it then. A colour the check cannot read (a `var()`, a mix) is kept.
 */
export function readableInk<T extends { textColor?: string; mutedColor?: string }>(colors: T | undefined, card: string | undefined): T | undefined {
  if (!colors || !card) return colors;
  const fails = (value: string | undefined, min: number) => {
    const flat = value ? cardHex(value) : undefined;
    const ratio = flat ? contrastOf(flat, card) : undefined;
    return ratio !== undefined && ratio < min;
  };
  const dropFg = fails(colors.textColor, INK_CONTRAST.fg);
  const dropMuted = fails(colors.mutedColor, INK_CONTRAST.muted);
  if (!dropFg && !dropMuted) return colors;
  const out = { ...colors };
  if (dropFg) delete out.textColor;
  if (dropMuted) delete out.mutedColor;
  return out;
}

/** The text on an accent fill: white or near-black, whichever reads better on the accent (white for an accent the check cannot read). */
export function accentOn(accent: string | undefined): string {
  const flat = accent ? cardHex(accent) : undefined;
  if (!flat) return "#ffffff";
  return (contrastOf(flat, "#ffffff") ?? 21) >= (contrastOf(flat, "#18181b") ?? 0) ? "#ffffff" : "#18181b";
}

/**
 * The series past the first: the accent's hue turned by sixths. On a light card no lighter than OKLab L 0.48, where every hue reads
 * on a light card as text (4.5:1): at the accent's own lightness Field Kit's turned hues held 4.3:1 on its cream as a legend's figures.
 */
const turned = (cap: string) => Object.fromEntries([2, 3, 4, 5, 6].map((n) => [`--w-s${n}`, `oklch(from var(--w-accent) ${cap} c calc(h + ${(n - 1) * 60}))`]));
const SERIES = { dark: turned("l"), light: turned("min(l, 0.48)") } as const;

/**
 * The rest of the contract on a card root, under what the tone, the Look and the look keys set: the card colour, its lines, the text
 * on the accent, the status colours of the tone (the dark set too), the series and `color-scheme`. `card` undefined: a see-through card,
 * which keeps the `--w-card` it inherits.
 */
export function contractVars(tone: "dark" | "light", card: string | undefined, accent: string | undefined): CSSProperties {
  const status = tone === "light" ? STATUS_LIGHT : STATUS;
  return {
    // a see-through card (no colour of its own) inherits the one under it: its parent card's, else the page's (`:root` in index.css)
    ...(card === undefined ? null : { "--w-card": card }),
    "--w-border": "color-mix(in oklab, var(--w-fg) 14%, transparent)",
    "--w-accent-on": accentOn(accent),
    "--w-ok": status.ok,
    "--w-warn": status.warn,
    "--w-crit": status.crit,
    "--w-s1": "var(--w-accent)",
    ...SERIES[tone],
    colorScheme: tone,
  } as CSSProperties;
}


/**
 * The grounds a card paints under its own text, as shares of an ink over the card: the OSD panel (`--color-w-osd` in index.css: the
 * card mixed toward `--w-fg` in OKLab), the stronger wash (`--color-w-wash-2`: `--w-fg` at 11 %, a well or a panel), and a status
 * chip's own tint (the status ink at up to 18 %, a badge's or a notice's wash). The text inks are held to them as well as to the card;
 * on a dark card not to the wash (Classic's faint ink, the reference, is a label's on the card, not on a well).
 */
export const OSD_TINT = 0.08;
export const WASH_TINT = 0.11;
export const CHIP_TINT = 0.18;

const STATUS_KEYS = new Set<string>(["--w-ok", "--w-warn", "--w-crit"]);
const READ_AT = 4.55;

/** The inks a card draws text in: each is held to body text's 4.5:1 on the card and on the OSD panel it paints (`readableInks`). */
export const TEXT_INKS = ["--w-fg", "--w-muted", "--w-faint", "--w-ok", "--w-warn", "--w-crit"] as const;

/**
 * The text inks (`TEXT_INKS`) a card's final style carries, each moved only as far as it must be to read (4.5:1, `statusInk`) on that
 * card and on the grounds it paints under its text (`OSD_TINT`, `WASH_TINT`, `CHIP_TINT`): darker on a light card (the light set is tuned for white: Field Kit's cream card held its warning
 * at 4.25:1), lighter on a dark one (macOS's raised panel held the crit red at 3.6:1, iOS's card the faint ink at 4.1:1). An ink that
 * reads stays; a card colour or an ink that is not a plain hex is left as it is.
 */
export function readableInks(vars: Readonly<Record<string, unknown>>, card: string | undefined): Record<string, string> {
  const flat = card ? cardHex(card) : undefined;
  if (!flat) return {};
  const fg = vars["--w-fg"];
  // a light card's wash and chips darken the ground under inks tuned for white; a dark card's inks are held to the card and its OSD
  // panel (Classic's set reads on both, and is the reference: v8 parity)
  const light = lightHex(flat);
  const panels = typeof fg === "string" ? [oklabMix(flat, fg, OSD_TINT), light ? overHex(flat, fg, WASH_TINT) : undefined] : [];
  const grounds = [flat, ...panels.filter((g): g is string => g !== undefined)];
  const out: Record<string, string> = {};
  for (const k of TEXT_INKS) {
    const v = vars[k];
    if (typeof v !== "string" || !/^#[\da-f]{6}$/i.test(v)) continue;
    // a status ink also sits on its own tint (a chip, a notice)
    const chip = STATUS_KEYS.has(k) ? overHex(flat, v, CHIP_TINT) : undefined;
    // one that has to move goes a little over 4.5:1: a browser's reading of the drawn colour rounds a hair under this one
    const ink = statusInk(v, chip ? [...grounds, chip] : grounds, 4.5, READ_AT);
    if (ink.toLowerCase() !== v.toLowerCase()) out[k] = ink;
  }
  return out;
}

/**
 * Ink for text drawn over cover or game art (a backdrop, a banner, a scrim), the one place a card's text does not follow its card: the
 * art under it is dark or scrimmed dark whatever the Look. Defined here once; a widget sets it on the part that sits on the art.
 */
export const ON_ART = {
  // what the text sits on: the art, dimmed or scrimmed dark (the checks read the ink's contrast against it)
  "--w-card": "#18181b",
  "--w-fg": "#f4f4f5",
  "--w-muted": "#d4d4d8",
  "--w-faint": "#a1a1aa",
  "--w-track": "rgba(255,255,255,0.15)",
  "--w-border": "rgba(255,255,255,0.18)",
  // the accent and the status inks for a dark ground: the card's accent lifted (index.css), the dark status set
  "--w-accent": "var(--w-accent-art)",
  "--w-ok": STATUS.ok,
  "--w-warn": STATUS.warn,
  "--w-crit": STATUS.crit,
  color: "var(--w-fg)",
  colorScheme: "dark",
} as CSSProperties;

/** `ON_ART` with a soft shadow under the text, for art with no scrim of its own. */
export const ON_ART_SHADOWED = { ...ON_ART, textShadow: "0 1px 3px rgba(0,0,0,0.55)" } as CSSProperties;
