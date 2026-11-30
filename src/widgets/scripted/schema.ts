// What a scripted widget's tree may hold (docs/plugin-packages.md, rule 3): the guest's answer is untrusted, so it is checked
// node by node against this list, with caps, before render.tsx draws a thing. A node the list doesn't know, a prop it doesn't
// allow, or a value of the wrong type is dropped; past a cap the whole tree is refused.
//
// Two nodes carry content checked again where it is drawn: `html` (sanitize.ts, an allow-list of elements and attributes) and
// `canvas` (the pack scripts' draw commands, src/looks/pack-script/commands.ts).

export const TREE = { nodes: 600, depth: 16, text: 500, series: 240, html: 20_000, options: 24, commands: 2000 } as const;

/** The tones the kit draws. */
export type Tone = "ok" | "warn" | "crit";

/** A handler: the number of a function prop in the placement's last view, or the name of one in `define({ on })`. */
export type Handler = number | string;

/** Class names for the widget's own CSS (widget.css, scoped to the widget's box). */
type Cls = { cls?: string };

export type Node =
  | ({ t: "text"; size?: "xs" | "sm" | "md" | "lg" | "xl"; tone?: Tone; muted?: boolean; bold?: boolean; mono?: boolean; c: Child[] } & Cls)
  | ({ t: "box"; dir?: "row" | "col"; gap?: number; align?: "start" | "center" | "end" | "stretch"; justify?: "start" | "center" | "end" | "between"; grow?: boolean; wrap?: boolean; scroll?: boolean; onClick?: Handler; c: Child[] } & Cls)
  | ({ t: "grid"; cols: number; gap?: number; c: Child[] } & Cls)
  | { t: "metric"; value: string; unit?: string; label?: string; sub?: string; scale?: "sm" | "md" | "lg" | "xl"; tone?: Tone }
  | { t: "ring"; value: number; max?: number; tone?: Tone; c: Child[] }
  | { t: "bar"; value: number; max?: number; tone?: Tone }
  | { t: "spark"; values: number[]; min?: number; max?: number; fill?: boolean }
  | { t: "stat"; label: string; value: string; unit?: string }
  | { t: "icon"; name: string }
  | { t: "image"; src: string; alt?: string; fit?: "contain" | "cover" }
  | { t: "video"; src: string; muted: boolean; fit?: "contain" | "cover"; poster?: string; onEnd?: Handler; onError?: Handler }
  | ({ t: "html"; html: string } & Cls)
  | { t: "canvas"; w: number; h: number; commands: unknown[] }
  | { t: "button"; label?: string; icon?: string; variant?: "solid" | "ghost"; onClick?: Handler; disabled?: boolean }
  | { t: "toggle"; label?: string; checked: boolean; onChange?: Handler }
  | { t: "slider"; label?: string; value: number; min: number; max: number; step?: number; onChange?: Handler }
  | { t: "select"; label?: string; value: string; options: { value: string; label: string }[]; onChange?: Handler; style?: "list" | "segmented" }
  | { t: "input"; label?: string; value: string; placeholder?: string; onSubmit?: Handler }
  | { t: "fragment"; c: Child[] };

export type Child = Node | string;

/** Every node a tree may hold (infopanel.d.ts's `Props` names the same; tests/widgets/scripted/sdk-types.test.ts holds them together). */
export const NODE_TYPES = ["text", "box", "grid", "metric", "ring", "bar", "spark", "stat", "icon", "image", "video", "html", "canvas", "button", "toggle", "slider", "select", "input", "fragment"] as const;

/** The shell's own readout in a small box (the kit's `Compact`): what a built-in widget shows there too. */
export interface CompactReadout {
  label?: string;
  value?: string;
  unit?: string;
  sub?: string;
  tone?: Tone;
  hist?: number[];
  min?: number;
  max?: number;
}

/** The top of a widget's answer: its body, and optionally the shell's title and compact readout. */
export interface Tree {
  title?: string;
  compact?: CompactReadout;
  body: Child;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | undefined => (all.includes(v as T) ? (v as T) : undefined);
const TONES = ["ok", "warn", "crit"] as const;
const ICON = /^[a-z][a-z0-9_]{0,47}$/;
const NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,47}$/;
const CLASSES = /^[a-z0-9_ -]{1,120}$/i;
/** A path inside the package: no scheme, no `..`, no leading `/`. */
const ASSET = /^(?![/\\])(?!.*\.\.)[A-Za-z0-9._/-]{1,200}\.(png|jpg|jpeg|webp|gif|svg)$/;
/** A picture on the placement's connection (`source:<path>`): the server fetches it when the manifest's `images` allow the path. */
const SOURCE_IMAGE = /^source:(?:https:\/\/[A-Za-z0-9.-]{1,120}(?::\d{1,5})?\/)?(?![/\\])(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._~/%?=&:,+-]{1,400}$/;
/** A `video` node's source: one of the manifest's `streams` (`stream:<id>?name=value…`, its path's placeholders), or a file the
 * `media` patterns allow (`media:<path>`). The server relays it on the placement's connection. */
const VIDEO_SOURCE = /^(?:stream:[a-z][a-z0-9-]{0,31}(?:\?[A-Za-z0-9._~%=&:-]{0,400})?|media:(?:https:\/\/[A-Za-z0-9.-]{1,120}(?::\d{1,5})?\/)?(?![/\\])(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._~/%?=&:,+-]{1,400})$/;

class Refused extends Error {}

const handler = (v: unknown): Handler | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 10_000 ? v : typeof v === "string" && NAME.test(v) ? v : undefined);
const cls = (v: unknown): Cls => (typeof v === "string" && CLASSES.test(v) ? { cls: v } : {});

/** The checked tree, or why it was refused. */
export function checkTree(answer: unknown): Tree | { refused: string } {
  let count = 0;
  const text = (v: unknown): string | undefined => {
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (typeof v !== "string") return undefined;
    if (v.length > TREE.text) throw new Refused(`a text is longer than ${TREE.text} characters`);
    return v;
  };
  const series = (v: unknown): number[] => {
    if (!Array.isArray(v)) return [];
    if (v.length > TREE.series) throw new Refused(`a series is longer than ${TREE.series} points`);
    return v.map((x) => (finite(x) ? x : 0));
  };
  const children = (v: unknown, depth: number): Child[] => (Array.isArray(v) ? v.map((c) => child(c, depth)).filter((c): c is Child => c !== null) : []);
  const child = (v: unknown, depth: number): Child | null => {
    if (++count > TREE.nodes) throw new Refused(`more than ${TREE.nodes} nodes`);
    if (depth > TREE.depth) throw new Refused(`deeper than ${TREE.depth} levels`);
    if (typeof v === "string" || typeof v === "number") return text(v) ?? null;
    if (!isObj(v) || typeof v.t !== "string") return null;
    const p = isObj(v.p) ? v.p : {};
    const c = () => children(v.c, depth + 1);
    const tone = oneOf(p.tone, TONES);
    const gap = finite(p.gap) ? Math.min(Math.max(0, p.gap), 48) : undefined;
    switch (v.t) {
      case "text":
        return { t: "text", size: oneOf(p.size, ["xs", "sm", "md", "lg", "xl"] as const), tone, muted: p.muted === true, bold: p.bold === true, mono: p.mono === true, ...cls(p.cls), c: c() };
      case "box":
        return {
          t: "box",
          dir: oneOf(p.dir, ["row", "col"] as const),
          gap,
          align: oneOf(p.align, ["start", "center", "end", "stretch"] as const),
          justify: oneOf(p.justify, ["start", "center", "end", "between"] as const),
          grow: p.grow === true,
          wrap: p.wrap === true,
          scroll: p.scroll === true,
          onClick: handler(p.onClick),
          ...cls(p.cls),
          c: c(),
        };
      case "grid":
        return { t: "grid", cols: finite(p.cols) ? Math.min(Math.max(1, Math.round(p.cols)), 12) : 2, gap, ...cls(p.cls), c: c() };
      case "metric":
        return { t: "metric", value: text(p.value) ?? "–", unit: text(p.unit), label: text(p.label), sub: text(p.sub), scale: oneOf(p.scale, ["sm", "md", "lg", "xl"] as const), tone };
      case "ring":
        return { t: "ring", value: finite(p.value) ? p.value : 0, max: finite(p.max) && p.max > 0 ? p.max : undefined, tone, c: c() };
      case "bar":
        return { t: "bar", value: finite(p.value) ? p.value : 0, max: finite(p.max) && p.max > 0 ? p.max : undefined, tone };
      case "spark":
        if (!Array.isArray(p.values)) return null;
        return { t: "spark", values: series(p.values), min: finite(p.min) ? p.min : undefined, max: finite(p.max) ? p.max : undefined, fill: p.fill === true };
      case "stat":
        return { t: "stat", label: text(p.label) ?? "", value: text(p.value) ?? "–", unit: text(p.unit) };
      case "icon":
        return typeof p.name === "string" && ICON.test(p.name) ? { t: "icon", name: p.name } : null;
      case "image":
        return typeof p.src === "string" && (ASSET.test(p.src) || SOURCE_IMAGE.test(p.src)) ? { t: "image", src: p.src, alt: text(p.alt), fit: oneOf(p.fit, ["contain", "cover"] as const) } : null;
      case "video": {
        if (typeof p.src !== "string" || !VIDEO_SOURCE.test(p.src)) return null;
        const poster = typeof p.poster === "string" && (ASSET.test(p.poster) || SOURCE_IMAGE.test(p.poster)) ? p.poster : undefined;
        return { t: "video", src: p.src, muted: p.muted !== false, fit: oneOf(p.fit, ["contain", "cover"] as const), poster, onEnd: handler(p.onEnd), onError: handler(p.onError) };
      }
      case "html":
        if (typeof p.html !== "string") return null;
        if (p.html.length > TREE.html) throw new Refused(`markup is longer than ${TREE.html} characters`);
        return { t: "html", html: p.html, ...cls(p.cls) };
      case "canvas":
        if (!Array.isArray(p.commands)) return null;
        if (p.commands.length > TREE.commands) throw new Refused(`more than ${TREE.commands} canvas commands`);
        return { t: "canvas", w: finite(p.w) ? Math.min(Math.max(1, p.w), 8192) : 300, h: finite(p.h) ? Math.min(Math.max(1, p.h), 8192) : 150, commands: p.commands };
      case "button":
        return {
          t: "button",
          label: text(p.label),
          icon: typeof p.icon === "string" && ICON.test(p.icon) ? p.icon : undefined,
          variant: oneOf(p.variant, ["solid", "ghost"] as const),
          onClick: handler(p.onClick),
          disabled: p.disabled === true,
        };
      case "toggle":
        return { t: "toggle", label: text(p.label), checked: p.checked === true, onChange: handler(p.onChange) };
      case "slider": {
        const min = finite(p.min) ? p.min : 0;
        const max = finite(p.max) && p.max > min ? p.max : min + 100;
        const value = finite(p.value) ? Math.min(Math.max(p.value, min), max) : min;
        return { t: "slider", label: text(p.label), value, min, max, step: finite(p.step) && p.step > 0 ? p.step : undefined, onChange: handler(p.onChange) };
      }
      case "select": {
        if (!Array.isArray(p.options)) return null;
        if (p.options.length > TREE.options) throw new Refused(`more than ${TREE.options} options`);
        const options = p.options.filter(isObj).map((o) => ({ value: text(o.value) ?? "", label: text(o.label) ?? text(o.value) ?? "" }));
        return { t: "select", label: text(p.label), value: text(p.value) ?? "", options, onChange: handler(p.onChange), style: oneOf(p.style, ["list", "segmented"] as const) };
      }
      case "input":
        return { t: "input", label: text(p.label), value: text(p.value) ?? "", placeholder: text(p.placeholder), onSubmit: handler(p.onSubmit) };
      case "fragment":
        return { t: "fragment", c: c() };
      default:
        return null;
    }
  };
  try {
    // A bare node is the body; `{ title, compact, body }` names the shell's title and compact readout too.
    if (isObj(answer) && "body" in answer && !("t" in answer)) {
      const k = isObj(answer.compact) ? answer.compact : undefined;
      const compact: CompactReadout | undefined = k && {
        label: text(k.label),
        value: text(k.value),
        unit: text(k.unit),
        sub: text(k.sub),
        tone: oneOf(k.tone, TONES),
        hist: Array.isArray(k.hist) ? series(k.hist) : undefined,
        min: finite(k.min) ? k.min : undefined,
        max: finite(k.max) ? k.max : undefined,
      };
      return { title: text(answer.title), compact, body: child(answer.body, 0) ?? "" };
    }
    return { body: child(answer, 0) ?? "" };
  } catch (e) {
    if (e instanceof Refused) return { refused: e.message };
    throw e;
  }
}
