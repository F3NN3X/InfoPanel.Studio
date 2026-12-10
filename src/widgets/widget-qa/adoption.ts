/**
 * The theme-adoption check (`?widget-qa&look=<id>`, `window.__qaAdoption()`): for a widget drawn under a worn Look, the elements
 * whose computed colours are not the Look's (a written-out colour in the widget's markup or CSS: a channel bar in its own green, an
 * LCD in its own ink), the text outside the pack's fonts, and pack decoration on a surface that must stay chrome (the page rail's
 * items). What counts as the Look's: the card's tokens (`--w-*`, `--wp-*`, read where the card sets them), the Look's own colours
 * (look.json t1 / t3 and pack.css, `lookColours`) and any tint or shade of one of them (the same hue, or a neutral of a neutral's
 * lightness), and text that does not read on the ground it is painted on (`contrast`: 4.5:1, large text 3:1). It reads computed
 * styles only, so it finds what reaches the screen whichever file wrote it.
 */

/** A colour in OKLCH with its alpha (l 0-1, c, h in degrees). */
export interface Lch {
  l: number;
  c: number;
  h: number;
  a: number;
}

export interface Flag {
  kind: "colour" | "font" | "frame" | "contrast";
  /** Where: the element by its part, slot or tag. */
  at: string;
  /** The property (`background-color`, `font-family`, `data-pack-decor`). */
  prop: string;
  value: string;
}

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** sRGB (0-1) to OKLCH. */
export function rgbToLch(r: number, g: number, b: number, a = 1): Lch {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return labToLch(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, a);
}

const labToLch = (l: number, A: number, B: number, a: number): Lch => ({ l, c: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360, a });

const num = (t: string, scale = 1): number => (t.endsWith("%") ? (Number.parseFloat(t) / 100) * scale : Number.parseFloat(t));

/** One colour function as the browser computes it (`rgb()`, `rgba()`, `oklch()`, `oklab()`, `color(srgb …)`), or a hex. */
export function parseColour(text: string): Lch | undefined {
  const t = text.trim().toLowerCase();
  if (t === "transparent" || t === "none" || t === "") return undefined;
  const hex = /^#([0-9a-f]{3,8})$/.exec(t)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((x) => x + x).join("") : hex;
    const n = (i: number) => Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return rgbToLch(n(0), n(2), n(4), full.length === 8 ? n(6) : 1);
  }
  const fn = /^(rgba?|oklch|oklab|color)\((.*)\)$/.exec(t);
  if (!fn) return undefined;
  const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
  if (fn[1] === "color") {
    const [space, r, g, b, a] = parts;
    const v = [r, g, b].map((x) => num(x));
    const rgb = space === "srgb-linear" ? v.map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)) : v;
    return rgbToLch(rgb[0], rgb[1], rgb[2], a === undefined ? 1 : num(a));
  }
  const alpha = parts[3] === undefined ? 1 : num(parts[3]);
  if (fn[1] === "oklch") return { l: num(parts[0]), c: num(parts[1], 0.4), h: Number.parseFloat(parts[2]) || 0, a: alpha };
  if (fn[1] === "oklab") return labToLch(num(parts[0]), num(parts[1], 0.4), num(parts[2], 0.4), alpha);
  return rgbToLch(num(parts[0], 255) / 255, num(parts[1], 255) / 255, num(parts[2], 255) / 255, alpha);
}

/** Every colour written in a value (a gradient's stops, a shadow's colour). */
export function coloursIn(value: string): string[] {
  return value.match(/(?:rgba?|oklch|oklab|color)\([^()]*\)|#[0-9a-f]{3,8}\b/gi) ?? [];
}

/** Below this alpha a colour is a wash, too faint to read as its own. */
const FAINT = 0.12;
/** Chroma under which a colour reads as a neutral (grey, white, black). */
const NEUTRAL = 0.035;
/** How far round the wheel a tint may sit from its source, degrees. */
const HUE_SPAN = 18;

const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const gap = (x: Lch, y: Lch) => {
  const ax = x.c * Math.cos((x.h * Math.PI) / 180), bx = x.c * Math.sin((x.h * Math.PI) / 180);
  const ay = y.c * Math.cos((y.h * Math.PI) / 180), by = y.c * Math.sin((y.h * Math.PI) / 180);
  return Math.hypot(x.l - y.l, ax - ay, bx - by);
};

const lab = (x: Lch) => [x.l, x.c * Math.cos((x.h * Math.PI) / 180), x.c * Math.sin((x.h * Math.PI) / 180)];
/** A mix of two of the palette's chromatic colours (`color-mix(in oklab, …)`: a ramp from the card's OK through its warning): on the line between them in OKLab. */
function mixOf(c: Lch, palette: readonly Lch[]): boolean {
  // two colours of the Look's own, both chromatic (every grey lies between its black and its white: a neutral is held to its neutrals)
  if (c.c < NEUTRAL) return false;
  const hues = palette.filter((p) => p.c >= NEUTRAL);
  const x = lab(c);
  for (let i = 0; i < hues.length; i++)
    for (let j = i + 1; j < hues.length; j++) {
      const p = lab(hues[i]), q = lab(hues[j]);
      const d = q.map((v, k) => v - p[k]);
      const len = d.reduce((n, v) => n + v * v, 0);
      if (len < 1e-6) continue;
      const t = Math.min(1, Math.max(0, x.reduce((n, v, k) => n + (v - p[k]) * d[k], 0) / len));
      if (Math.hypot(...x.map((v, k) => v - (p[k] + d[k] * t))) < 0.02) return true;
    }
  return false;
}

/**
 * Whether a colour is the Look's: faint enough not to count, close to one of the palette's, a tint or shade of a chromatic one (its
 * hue), or a neutral where the palette has a neutral of about its lightness (a near black is the card's shade on any dark Look).
 */
export function adopted(c: Lch, palette: readonly Lch[]): boolean {
  if (c.a < FAINT) return true;
  if (palette.some((p) => gap(c, p) < 0.06)) return true;
  if (mixOf(c, palette)) return true;
  if (c.c >= NEUTRAL) return palette.some((p) => p.c >= NEUTRAL && hueGap(c.h, p.h) <= HUE_SPAN);
  if (c.l < 0.25) return true;
  return palette.some((p) => p.c < NEUTRAL * 2 && Math.abs(p.l - c.l) < 0.2);
}

/** The card variables a widget's colours come from (the shell, the T3 tokens, the slab treatment). */
export const PALETTE_VARS = [
  "--w-card", "--w-border", "--w-accent-on", "--w-fg", "--w-muted", "--w-faint", "--w-accent", "--w-ok", "--w-warn", "--w-crit", "--w-track", "--w-master", "--w-hero", "--w-fill",
  "--w-s1", "--w-s2", "--w-s3", "--w-s4", "--w-s5", "--w-s6",
  "--wp-slab-ink", "--wp-slab-accent", "--wp-slab-ok", "--wp-slab-warn", "--wp-slab-crit", "--wp-slab-info", "--wp-tone-warn", "--wp-tone-crit",
] as const;

/** Every string anywhere in a value (a material's fields, nested). */
const stringsIn = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(stringsIn) : []);

/**
 * The colours a Look writes out itself: its T1 and T3 values, its T2 materials (a card's own gradient and shadow: Gaming's RGB rig), its
 * pack CSS, and the worn variant's values (a `{ref}` is a token the card already carries).
 */
export function lookColours(look: { t1?: Record<string, Record<string, { value?: string }>>; t2?: unknown; t3?: Record<string, unknown> } | undefined, css = "", variant?: { values?: unknown }): string[] {
  const t1 = Object.values(look?.t1 ?? {}).flatMap((mode) => Object.values(mode).map((e) => e.value ?? ""));
  const t3 = Object.values(look?.t3 ?? {}).filter((v): v is string => typeof v === "string");
  return [...t1, ...stringsIn(look?.t2), ...t3, css, ...stringsIn(variant?.values)].flatMap(coloursIn);
}

/** A frame that is not a card (an alert, the island) has no `--w-warn` / `--w-crit`: it draws the screen's status set (index.css). */
const SCREEN_STATUS: Partial<Record<string, string>> = { "--w-warn": "var(--alert-warning, transparent)", "--w-crit": "var(--alert-critical, transparent)" };

/** The screen palette's tokens (index.css), which page chrome draws in. */
const SCREEN_TOKENS = ["--background", "--foreground", "--card", "--card-foreground", "--muted", "--muted-foreground", "--border", "--primary", "--primary-foreground"] as const;

/** Where a part sets its own tokens (the ink over cover art, an OSD's panel), so the colours in it are held to its palette. */
const CARD = '[style*="--w-fg"], [data-wp-tier]';

/** The probes that read a card's palette: one hidden span per value, held in one hidden span, not yet in the page. */
function paletteProbes(card: Element): HTMLElement {
  // a frame with no card contract (an alert, the island) is page chrome: it draws in the screen's own palette, which a skin leaves as
  // it is (an alert's age and text in the screen's muted ink under Ink); a card is held to its own
  // (`:root` carries the contract's fallbacks, so a frame is chrome by where it sits: neither a card nor inside one)
  const chrome = card.closest(`[data-part="card"], ${CARD}`) === null;
  const values = [...PALETTE_VARS.map((v) => `var(${v}, ${SCREEN_STATUS[v] ?? "transparent"})`), ...(chrome ? SCREEN_TOKENS.map((t) => `hsl(var(${t}))`) : [])];
  // hidden and boxed in, not `display: none`: the browser works out a hidden subtree's style on demand, one read at a time, and these
  // are styled with the page's restyle, so a thousand reads after it cost nothing
  const probes = document.createElement("span");
  probes.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict;pointer-events:none";
  for (const value of values) {
    const probe = document.createElement("span");
    probe.style.color = value;
    probes.append(probe);
  }
  return probes;
}

/** The colours a card's probes read, then its own background and text: read once the probes are in the card. */
function paletteRead(card: Element, probes: HTMLElement): string[] {
  const own = getComputedStyle(card);
  return [...[...probes.children].map((probe) => getComputedStyle(probe).color), own.backgroundColor, own.color];
}

// What `primePalettes` read, by card, until the checks it was read for have run.
let primed: WeakMap<Element, string[]> | undefined;

/**
 * Reads the palette of every card in `roots` (each root and each part in it that sets its own tokens) in one pass, for the theme checks
 * about to run on them; the returned function forgets them. A probe put in the page makes the browser restyle it before the next read,
 * so a card read on its own costs a restyle of the whole page: checked frame by frame, that was most of a full page's check. Primed,
 * every probe goes in first, the page is restyled once, and every read comes after.
 */
export function primePalettes(roots: readonly Element[]): () => void {
  const cards = roots.flatMap((root) => [root, ...root.querySelectorAll(CARD)]);
  const probes = cards.map((card) => paletteProbes(card));
  cards.forEach((card, i) => card.append(probes[i]));
  const read = new WeakMap<Element, string[]>();
  cards.forEach((card, i) => read.set(card, paletteRead(card, probes[i])));
  for (const p of probes) p.remove();
  primed = read;
  return () => {
    if (primed === read) primed = undefined;
  };
}

/** The palette a card draws from: each variable resolved on the card (a probe's colour), its own background and text, and `extra`. */
export function cardPalette(card: Element, extra: readonly string[]): Lch[] {
  let read = primed?.get(card);
  if (!read) {
    const probes = paletteProbes(card);
    card.append(probes);
    read = paletteRead(card, probes);
    probes.remove();
  }
  const out: Lch[] = [];
  for (const v of [...read, ...extra]) {
    const c = parseColour(v);
    if (c && c.a > 0) out.push({ ...c, a: 1 });
  }
  return out;
}

/** An element by its part or slot, else its tag and first class: enough to find it by eye in the frame. */
function nameOf(el: Element): string {
  const part = el.getAttribute("data-part") ?? el.getAttribute("data-slot");
  if (part) return `${el.tagName.toLowerCase()}[${part}]`;
  const cls = typeof el.className === "string" ? el.className.split(/\s+/).find(Boolean) : undefined;
  const parent = el.parentElement?.closest("[data-part], [data-slot]");
  const where = parent ? `${parent.getAttribute("data-part") ?? parent.getAttribute("data-slot")} > ` : "";
  return `${where}${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`;
}

const ownText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
const firstFamily = (family: string) => family.split(",")[0].trim().replace(/^["']|["']$/g, "");

/**
 * Icon fonts and an element that keeps its own colours on purpose: a user image, art, a colour the user picked (`data-qa-own-colour`),
 * or one the code marks as an exception of the token contract (`data-theme-ok`, docs/theming.md: a scrim, a plate over art).
 */
const SKIP = "img, video, canvas, iframe, [data-qa-own-colour], [data-qa-own-colour] *, [data-theme-ok], [data-theme-ok] *";

/* ───────── contrast (docs/theming.md: ink must read on its card) ───────── */

/** The least contrast text keeps on what it sits on: WCAG AA, body text and large text (24 px, or 18.66 px bold). */
export const TEXT_CONTRAST = { body: 4.5, large: 3 } as const;

let pixel: CanvasRenderingContext2D | null | undefined;
/** A CSS colour as painted: `[r, g, b, a]` (0-255, a 0-1), read off a 1 px canvas, so `oklch()`, `color-mix()` and `color()` resolve as drawn. */
export function paintedRgba(value: string): [number, number, number, number] | undefined {
  pixel ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pixel) return undefined;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = "#000";
  pixel.fillStyle = value;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}

const over = (top: readonly number[], under: readonly number[]): number[] => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
const luminance = (rgb: readonly number[]) => {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Below this opacity text is not drawn: not read for contrast. */
const INVISIBLE = 0.05;

/** WCAG contrast of two opaque colours. */
export const contrastRatio = (a: readonly number[], b: readonly number[]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** A painted colour per CSS value: the canvas read once per distinct value. */
const paintedCache = new Map<string, [number, number, number, number] | undefined>();
const painted = (value: string) => {
  if (!paintedCache.has(value)) paintedCache.set(value, paintedRgba(value));
  return paintedCache.get(value);
};

/** A pseudo-element as big as its box (nine tenths each way, its inset aside): a slab under the text, not a line or a mark beside it. */
const covers = (el: Element, b: CSSStyleDeclaration): boolean => {
  const w = Number.parseFloat(b.width), h = Number.parseFloat(b.height);
  const box = el.getBoundingClientRect();
  return Number.isFinite(w) && Number.isFinite(h) && box.width > 0 && box.height > 0 && w >= box.width * 0.9 && h >= box.height * 0.9;
};

/**
 * The ground and opacity readers of one check, memoised per element (each box read once, its children reuse it). The ground text sits
 * on: the nearest box above it with an opaque enough flat background (its own, or a positioned `::before` that paints one behind its
 * text: a tone slab), laid over the boxes under it down to what the frame sits on (the page's background above it, else the card colour,
 * `--w-card`); a gradient or an image on the way: undefined (not read). The opacity: its own and every box's above it.
 */
/**
 * A card colour by the `--w-card` value an element inherits, as the browser computed it (its variables already resolved): painted once
 * per value for the page's life. A probe put in the page makes the browser restyle it before the next read, so one probe per element
 * read, for every frame, was most of a worn pack's check (27 s of a full page's); the value itself is read without touching the page.
 */
const CARD_COLOURS = new Map<string, number[]>();

function paintedCard(el: Element): number[] {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;background:var(--w-card, transparent)";
  el.append(probe);
  const c = painted(getComputedStyle(probe).backgroundColor);
  probe.remove();
  return c && c[3] > 0 ? c.slice(0, 3) : [0, 0, 0];
}

function groundReader(root: Element) {
  const grounds = new Map<Element, number[] | undefined>();
  const opacities = new Map<Element, number>();
  // what the frame sits on: the nearest opaque flat background above it (the page's, as a zone sits on its screen's), else the card colour
  const behind = (el: Element): number[] => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== "none") break;
      const bg = painted(s.backgroundColor);
      if (bg && bg[3] >= 0.95) return bg.slice(0, 3);
    }
    return cardColour(el);
  };
  const cardColour = (el: Element): number[] => {
    const key = getComputedStyle(el).getPropertyValue("--w-card");
    let c = CARD_COLOURS.get(key);
    if (!c) CARD_COLOURS.set(key, (c = paintedCard(el)));
    return c;
  };
  const ground = (el: Element): number[] | undefined => {
    if (grounds.has(el)) return grounds.get(el);
    const s = getComputedStyle(el);
    let out: number[] | undefined;
    if (s.backgroundImage !== "none") out = undefined;
    else {
      const bg = painted(s.backgroundColor);
      // a part that names its own card (`ON_ART`: the ink over cover art, an OSD's panel) sits on that card, not on the boxes under it
      const ownCard = el !== root && el instanceof HTMLElement && el.style.getPropertyValue("--w-card") !== "";
      const under = ownCard ? cardColour(el) : el === root || !el.parentElement ? behind(el) : ground(el.parentElement);
      out = !bg || bg[3] <= 0.02 ? under : bg[3] >= 0.95 ? bg.slice(0, 3) : under && over(bg, under);
      // a ground painted on a pseudo-element behind the text (a tone slab's `::before`, treatments.css), over the box's own; its texture
      // (scan lines) is left out: the validator holds the slab's ink to it already
      const b = getComputedStyle(el, "::before");
      if (b.content !== "none" && b.content !== "normal" && b.position === "absolute" && covers(el, b)) {
        const pb = painted(b.backgroundColor);
        if (pb && pb[3] > 0.02) out = pb[3] >= 0.95 ? pb.slice(0, 3) : out && over(pb, out);
      }
    }
    grounds.set(el, out);
    return out;
  };
  const opacity = (el: Element): number => {
    if (opacities.has(el)) return opacities.get(el)!;
    const own = Number.parseFloat(getComputedStyle(el).opacity);
    const o = (Number.isFinite(own) ? own : 1) * (el === root || !el.parentElement ? 1 : opacity(el.parentElement));
    opacities.set(el, o);
    return o;
  };
  return { ground, opacity };
}

export interface CheckOptions {
  /** Colours the Look writes out (`lookColours`). */
  colours: readonly string[];
  /** The pack's font families; none: the fonts are not checked (a Look without fonts of its own draws the app's). */
  fonts: readonly string[];
  /** The root is chrome (the page rail): pack decoration on any of its items (`data-rail-slot`) is flagged. */
  chrome?: boolean;
  /** Read contrast only (Classic: its colours are the reference the others are held to). */
  contrastOnly?: boolean;
}

/** What one frame (a zone box or a surface) draws that is not the Look's. */
export function checkAdoption(root: Element, o: CheckOptions): Flag[] {
  const flags = new Map<string, Flag>();
  const add = (f: Flag) => flags.set(`${f.kind}|${f.at}|${f.prop}|${f.value}`, f);
  const palettes = new Map<Element, Lch[]>();
  // the tokens where they are set: the card, or a part of it that sets its own (the ink over cover art, an OSD's panel)
  const paletteOf = (el: Element): Lch[] => {
    const card = el.closest(CARD) ?? root;
    let p = palettes.get(card);
    if (!p) palettes.set(card, (p = cardPalette(card, o.colours)));
    return p;
  };
  const fonts = new Set(o.fonts.map((f) => f.toLowerCase()));
  const reader = groundReader(root);
  // a widget in a rail slot draws on the rail: a card edge (the material's line or a border) frames it as a card on the page
  if (o.chrome)
    for (const card of root.querySelectorAll("[data-rail-slot] [data-wp-tier]")) {
      const s = getComputedStyle(card);
      if (s.boxShadow !== "none") add({ kind: "frame", at: nameOf(card), prop: "box-shadow", value: s.boxShadow });
      if (Number.parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none") add({ kind: "frame", at: nameOf(card), prop: "border", value: `${s.borderTopWidth} ${s.borderTopColor}` });
    }
  for (const el of root.querySelectorAll("*")) {
    if (o.chrome && el.hasAttribute("data-pack-decor") && el.closest("[data-rail-slot]")) add({ kind: "frame", at: nameOf(el.parentElement ?? el), prop: "data-pack-decor", value: el.getAttribute("data-pack-decor") ?? "" });
    if (el.closest(SKIP) || el.closest("[data-pack-decor]")) continue;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") continue;
    // a data colour (`data-theme-data`: a chatter's own colour, a temperature scale) is not the Look's and need not be; its text must still read
    const data = el.closest("[data-theme-data]") !== null;
    const check = (prop: string, value: string) => {
      if (o.contrastOnly || data) return;
      // read only when a colour is held to it: reading it restyles the page (`cardPalette`), and the contrast check needs none
      const palette = paletteOf(el);
      for (const text of coloursIn(value)) {
        const c = parseColour(text);
        if (c && !adopted(c, palette)) add({ kind: "colour", at: nameOf(el), prop, value: text });
      }
    };
    const text = ownText(el);
    if (text) check("color", s.color);
    check("background-color", s.backgroundColor);
    if (s.backgroundImage !== "none") check("background-image", s.backgroundImage);
    for (const side of ["Top", "Right", "Bottom", "Left"] as const) if (Number.parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none") check("border-color", s[`border${side}Color`]);
    if (el instanceof SVGElement) {
      if (s.fill !== "none") check("fill", s.fill);
      if (s.stroke !== "none") check("stroke", s.stroke);
    }
    if (text) {
      const ink = painted(s.color);
      // text at no opacity is not drawn (a ring's label cut to keep its box: primitives' Ring), so it has no contrast to keep; nor has
      // an inactive control's (WCAG 1.4.3 leaves it out: a button with nothing to press, faded)
      const seen = reader.opacity(el);
      const inactive = el.closest(':disabled, [aria-disabled="true"]') !== null;
      const ground = ink && seen >= INVISIBLE && !inactive ? reader.ground(el) : undefined;
      if (ink && ground) {
        const drawn = over([ink[0], ink[1], ink[2], ink[3] * seen], ground);
        const ratio = contrastRatio(drawn, ground);
        const size = Number.parseFloat(s.fontSize);
        const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? TEXT_CONTRAST.large : TEXT_CONTRAST.body;
        if (ratio < need) add({ kind: "contrast", at: nameOf(el), prop: "color", value: `${ratio.toFixed(2)}:1 (needs ${need}:1) ${s.color} on rgb(${ground.map(Math.round).join(" ")})` });
      }
    }
    if (text && fonts.size > 0 && !o.contrastOnly) {
      const family = firstFamily(s.fontFamily);
      if (!/material symbols/i.test(family) && !fonts.has(family.toLowerCase())) add({ kind: "font", at: nameOf(el), prop: "font-family", value: family });
    }
  }
  return [...flags.values()];
}

/** The QA page's frames the check reads, and what each is: a widget's span, view or layout, a screen view's zone, or a surface. */
export const ADOPTION_SELECTOR = "figure[data-qa-module], figure[data-qa-view], figure[data-qa-layout], figure[data-qa-zone], [data-qa-surface]";

export interface FrameFlags {
  /** `<module> <span>`, `<module> view:<id>`, `<module> layout:<id>`, `<module> zone:<placement id>` or `surface:<name>`. */
  frame: string;
  flags: Flag[];
}

const frameName = (fig: Element): string => {
  const surface = fig.getAttribute("data-qa-surface");
  if (surface) return `surface:${surface}`;
  const view = fig.getAttribute("data-qa-view");
  if (view) return `${fig.getAttribute("data-qa-view-of")} view:${view}`;
  const layout = fig.getAttribute("data-qa-layout");
  if (layout) return `${fig.getAttribute("data-qa-layout-of")} layout:${layout}`;
  const zone = fig.getAttribute("data-qa-zone");
  if (zone) return `${fig.getAttribute("data-qa-widget")} zone:${zone}`;
  return `${fig.getAttribute("data-qa-module")} ${fig.getAttribute("data-qa-span")}`;
};

/** Every frame on the page with what it flags (none: an empty list); `only`: the frames whose name starts with it (`surface:rail`). */
export function adoptionReport(o: Omit<CheckOptions, "chrome">, only = ""): FrameFlags[] {
  return [...document.querySelectorAll(ADOPTION_SELECTOR)].filter((fig) => frameName(fig).startsWith(only)).map((fig) => {
    const root = fig.querySelector("[data-qa-box]") ?? fig;
    return { frame: frameName(fig), flags: checkAdoption(root, { ...o, chrome: fig.hasAttribute("data-qa-chrome") }) };
  });
}

/** The report as text: a line per flagged frame, then its flags, worst (most) first. */
export function adoptionText(report: readonly FrameFlags[]): string {
  const flagged = report.filter((r) => r.flags.length > 0).sort((a, b) => b.flags.length - a.flags.length);
  const lines = flagged.flatMap((r) => [`${r.frame}: ${r.flags.length}`, ...r.flags.map((f) => `  ${f.kind} ${f.prop} ${f.value} at ${f.at}`)]);
  return [`${flagged.length} of ${report.length} frames flagged`, ...lines].join("\n");
}
