// The status colours: one source for the widgets' STATE and TONES, their light and theme text variants, the gauge
// export, the audiocn fallbacks and the other places that paint a good, warning or critical reading.
export const STATUS = {
  ok: "#3CC97F",
  warn: "#EDB232",
  crit: "#F2665E",
  /** The track behind a status colour. */
  none: "rgba(255,255,255,0.07)",
} as const;

/** Ok, warn and crit text on a light surface, darkened to keep contrast (4.5:1 on `LIGHT_FILL`). */
export const STATUS_LIGHT = { ok: "#15803d", warn: "#a15c07", crit: "#c4261d" } as const;

/** The status colours per mode (D3, D27): what a Look's T1 `ok`, `warn` and `crit` hold for each mode it supports. */
export const STATUS_MODE = { dark: STATUS, light: STATUS_LIGHT } as const;

/** The colour light cards draw on (`--w-fill`), the ground `accentInk` darkens against. */
export const LIGHT_FILL = "#f4f4f5";
const INK = [24, 24, 27] as const;

const rgbOf = (hex: string): number[] | undefined => {
  const m = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const s = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
};
const lum = (c: readonly number[]): number => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast of two `#rgb` / `#rrggbb` colours (undefined for any other CSS colour). */
export function contrastOf(a: string, b: string): number | undefined {
  const x = rgbOf(a);
  const y = rgbOf(b);
  if (!x || !y) return undefined;
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The accent as text or a thin line on a light card (D27 `accent-ink`): the accent itself when it holds `min` against
 * `fill`, else mixed toward the ink in 4 % steps until it does. A colour that is not a hex is returned as it is.
 */
export function accentInk(accent: string, fill: string = LIGHT_FILL, min = 4.5): string {
  const c = rgbOf(accent);
  if (!c || (contrastOf(accent, fill) ?? min) >= min) return accent;
  for (let t = 0.04; t <= 1; t += 0.04) {
    const hex = `#${c.map((v, i) => Math.round(v + (INK[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
    if ((contrastOf(hex, fill) ?? 0) >= min) return hex;
  }
  return "#18181b";
}

const hexOf = (c: readonly number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
const toLinear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055);
const oklabOf = (c: readonly number[]) => {
  const [r, g, b] = c.map(toLinear);
  const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const srgbOf = ([L, A, B]: readonly number[]) => {
  const [l, m, s] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((v) => v ** 3);
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(fromLinear);
};

/** CSS's `color-mix(in oklab, a, b t)` of two hex colours (`t`: b's share, 0 to 1); undefined for any other colour. */
export function oklabMix(a: string, b: string, t: number): string | undefined {
  const x = rgbOf(a);
  const y = rgbOf(b);
  if (!x || !y) return undefined;
  const [p, q] = [oklabOf(x), oklabOf(y)];
  return hexOf(srgbOf(p.map((v, i) => v + (q[i] - v) * t)));
}

/** `b` at `t` alpha painted over `a` (two hex colours; sRGB, as a translucent fill composites), undefined for any other colour. */
export function overHex(a: string, b: string, t: number): string | undefined {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return x && y ? hexOf(x.map((v, i) => v + (y[i] - v) * t)) : undefined;
}

/** A light colour: one dark ink reads better on than white (relative luminance over 0.18). Undefined for a colour that is not a hex. */
export const lightHex = (hex: string): boolean | undefined => {
  const c = rgbOf(hex);
  return c ? lum(c) > 0.18 : undefined;
};

/**
 * A status ink that reads (`min`) on every ground given, the first one the card: the ink itself when it does, else mixed in 4 % steps
 * toward the dark ink on a light card or toward white on a dark one, until it holds `aim`. A colour that is not a hex is returned as it is.
 */
export function statusInk(ink: string, grounds: readonly string[], min = 4.5, aim = min): string {
  const c = rgbOf(ink);
  const card = rgbOf(grounds[0] ?? "");
  if (!c || !card || grounds.every((g) => (contrastOf(ink, g) ?? min) >= min)) return ink;
  const to = lum(card) > 0.18 ? INK : [255, 255, 255];
  // an ink that has to move goes to `aim` (a hair past `min`: a browser's reading of the drawn colour rounds under it)
  for (let t = 0.04; t <= 1.0001; t += 0.04) {
    const hex = hexOf(c.map((v, i) => v + (to[i] - v) * t));
    if (grounds.every((g) => (contrastOf(hex, g) ?? aim) >= aim)) return hex;
  }
  return hexOf(to);
}

