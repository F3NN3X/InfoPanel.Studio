// The card's token contract (docs/theming.md): the `--w-*` set every card root carries, so a widget or a plugin reads `var(--w-fg)`
// with no fallback, and the guard that keeps a card's ink readable on it. No React; the shell (`Widget.tsx`) sets these.
import type { CSSProperties } from "react";
import { flatOver } from "./colour";
import { STATUS, STATUS_LIGHT, contrastOf } from "./status";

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
    "--w-s2": "oklch(from var(--w-accent) l c calc(h + 60))",
    "--w-s3": "oklch(from var(--w-accent) l c calc(h + 120))",
    "--w-s4": "oklch(from var(--w-accent) l c calc(h + 180))",
    "--w-s5": "oklch(from var(--w-accent) l c calc(h + 240))",
    "--w-s6": "oklch(from var(--w-accent) l c calc(h + 300))",
    colorScheme: tone,
  } as CSSProperties;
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
  color: "var(--w-fg)",
  colorScheme: "dark",
} as CSSProperties;

/** `ON_ART` with a soft shadow under the text, for art with no scrim of its own. */
export const ON_ART_SHADOWED = { ...ON_ART, textShadow: "0 1px 3px rgba(0,0,0,0.55)" } as CSSProperties;
