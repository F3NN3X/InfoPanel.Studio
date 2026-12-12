import { MAX_SPACING } from "@/lib/profile-grid";
import { GRID_LIMITS } from "@/lib/page-model/model";
import type { ModuleSettings } from "@/modules/types";

/** Everything the `?widget-qa` toolbar controls; the URL is its serialised form. */
export interface QaState {
  /** Explicit `module=` ids (legacy included); unset = the template widgets only. */
  module?: string[];
  spans: string;
  /** One grid cell in px: `110` (square) or `<w>x<h>` (`160x42`); read it with `cellSize`. */
  cell: string;
  gap: number;
  skin: string;
  variant: string;
  surface: string;
  graph: string;
  meter: string;
  accent: string;
  radius: string;
  theme: string;
  /** Raw `settings=` JSON, merged over the look keys. */
  settings: string;
  /** fixtures: the snapshot and demo streams; stress: the same pushed to long text and top values; live: the server's. */
  data: QaData;
  /** Filter box: matches a module id or title. */
  q: string;
  /** The widget the Skins and Surfaces galleries show; unset = CpuMonitor and SystemStatus. */
  gallery: string;
  /** Mount every frame at once instead of as they scroll into view. */
  eager: boolean;
  /** Draw the grid cells and gaps over every frame. */
  grid: boolean;
  /** Only the widgets with redesign notes (`notes.json`). */
  noted: boolean;
  /**
   * The Look the page wears as a screen does (`theme.tsx`): its id (Classic, a skin, or a user pack or theme package the server holds) set on
   * the screen's theme level, so the widgets resolve it as the kiosk's do, with the pack's stage and script on the page. Unset: none.
   */
  look: string;
  /** The Look's variant by id (Cyberspec's Crimson); unset: the Look's own. */
  lookVariant: string;
  /** The screen's effects level (Settings > Performance): Full, Calm or Off; unset: the screen's default. */
  fx: QaFx;
  /** Run the pack's effect script (its fx.js); `script=0` leaves it out. */
  script: boolean;
  /** Only the widgets the theme-adoption check flags (`adoption.ts`). */
  flagged: boolean;
  /** Draw the app's own surfaces (rail, alerts, island, header, toasts); `surfaces=0` leaves them out. */
  surfaces: boolean;
  /** Only the widgets the probe finds an issue in (`probe.ts`): a widget whose checked frames all came back without one is hidden. */
  issues: boolean;
  /** Draw the sizes under a widget's minimum as dimmed placeholders; unset: hidden, one line per widget says how many. */
  below: boolean;
  /** Focus mode: this widget alone, with a size strip and its galleries inline; Esc leaves it. Unset: none. */
  focus: string;
  /**
   * Each widget's own settings, over the page's (`settings=` and the look controls) for that widget only, as JSON keyed by widget id:
   * `{"FpsMonitor":{"fpsSource":"auto"}}`. The inspector's Settings rows write it. Unset: none.
   */
  ws: string;
  /** Each widget's own data, over the page's `data`: `FpsMonitor:empty,Clock:stress` (`WidgetData`). Unset: the page's. */
  wdata: string;
  /** Focus mode's free-size frame, `<w>x<h>` in px (drag its corner); unset: none. */
  free: string;
  /** The screen view's layout: `my-default` or a screen template id (`screens.ts`). Unset: no screen view, the span gallery. */
  screen: string;
  /** The screen view's page, 1-based; unset: 1. */
  page: string;
  /** The screen view's size, `<w>x<h>` in px (`parseSize`); unset: the layout's own. */
  size: string;
  /** The screen view's grid, `<cols>x<rows>` (`parseCells`); unset: the layout's own. */
  cells: string;
  /** The screen view's `<gap>,<padding>` in px (`parseSpacing`); unset: the layout's own. */
  spacing: string;
}

/**
 * A widget's own data (`wdata=`): `empty` draws it from no sensors and without its demo settings (its empty states), `stress` from the
 * stress sensors alone (`data=stress` without reloading the page or touching the other widgets' streams).
 */
export type WidgetData = "" | "empty" | "stress";
export const WIDGET_DATA: readonly Exclude<WidgetData, "">[] = ["empty", "stress"];

export type QaFx = "" | "full" | "calm" | "off";
const FX: QaFx[] = ["full", "calm", "off"];

export type QaData = "fixtures" | "stress" | "live";
export const DATA: QaData[] = ["fixtures", "stress", "live"];

export const DEFAULT_SPANS = "1x1,2x1,3x1,1x2,2x2,4x2";
export const DEFAULT_STATE: QaState = {
  spans: DEFAULT_SPANS,
  cell: "110",
  gap: 8,
  skin: "",
  variant: "",
  surface: "",
  graph: "",
  meter: "",
  accent: "",
  radius: "",
  theme: "",
  settings: "",
  // Fixtures by default, so the page draws the same every time; `data=live` reads the server's sensors.
  data: "fixtures",
  q: "",
  gallery: "",
  eager: false,
  grid: false,
  noted: false,
  look: "",
  lookVariant: "",
  fx: "",
  script: true,
  flagged: false,
  surfaces: true,
  issues: false,
  below: false,
  focus: "",
  ws: "",
  wdata: "",
  free: "",
  screen: "",
  page: "",
  size: "",
  cells: "",
  spacing: "",
};

/** The text params, in URL order. */
const TEXT_KEYS = ["spans", "skin", "variant", "surface", "graph", "meter", "accent", "radius", "theme", "settings", "q", "gallery", "look", "lookVariant", "ws", "wdata", "free", "screen", "page", "size", "cells", "spacing"] as const;
/** The look keys merged into every placement's settings. */
export const LOOK_KEYS = ["skin", "variant", "surface", "graph", "meter", "accent", "radius"] as const;

export function parseParams(search: string): QaState {
  const q = new URLSearchParams(search);
  const ids = q.get("module")?.split(",").filter(Boolean);
  const text = Object.fromEntries(TEXT_KEYS.flatMap((k) => (q.has(k) ? [[k, q.get(k)!]] : [])));
  return {
    ...DEFAULT_STATE,
    ...text,
    module: ids?.length ? ids : undefined,
    cell: parseCell(q.get("cell") ?? "") ? q.get("cell")! : DEFAULT_STATE.cell,
    gap: q.has("gap") ? Number(q.get("gap")) || 0 : DEFAULT_STATE.gap,
    data: DATA.find((d) => d === q.get("data")) ?? "fixtures",
    eager: q.get("eager") === "1",
    grid: q.get("grid") === "1",
    noted: q.get("noted") === "1",
    fx: FX.find((f) => f === q.get("fx")) ?? "",
    script: q.get("script") !== "0",
    flagged: q.get("flagged") === "1",
    surfaces: q.get("surfaces") !== "0",
    issues: q.get("issues") === "1",
    below: q.get("below") === "1",
    focus: q.get("focus") ?? "",
  };
}

const PX = { min: 100, max: 8000 };
const inRange = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** A screen size (`size=1024x600`), each side 100 to 8000 px; anything else: none. */
export function parseSize(size: string): { width: number; height: number } | undefined {
  const m = /^(\d+)x(\d+)$/.exec(size);
  const [width, height] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  return inRange(width, PX.min, PX.max) && inRange(height, PX.min, PX.max) ? { width, height } : undefined;
}

/** A screen's grid (`cells=16x12`), within the app's `GRID_LIMITS`; anything else: none. */
export function parseCells(cells: string): { cols: number; rows: number } | undefined {
  const m = /^(\d+)x(\d+)$/.exec(cells);
  const [cols, rows] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  return inRange(cols, GRID_LIMITS.cols.min, GRID_LIMITS.cols.max) && inRange(rows, GRID_LIMITS.rows.min, GRID_LIMITS.rows.max) ? { cols, rows } : undefined;
}

/** A screen's `spacing=<gap>,<padding>` in px, each 0 to the app's `MAX_SPACING`; anything else: none. */
export function parseSpacing(spacing: string): { gap: number; padding: number } | undefined {
  const m = /^(\d+),(\d+)$/.exec(spacing);
  const [gap, padding] = m ? [Number(m[1]), Number(m[2])] : [-1, -1];
  return inRange(gap, 0, MAX_SPACING) && inRange(padding, 0, MAX_SPACING) ? { gap, padding } : undefined;
}

/** The screen view's page number, 1-based; anything but a whole number from 1: 1. */
export const pageNumber = (page: string): number => (/^\d+$/.test(page) && Number(page) >= 1 ? Number(page) : 1);

/** The params that make a screen view (`screen=` and how it is drawn). */
export type ScreenParams = Pick<QaState, "screen" | "page" | "size" | "cells" | "spacing">;
const NO_SCREEN: ScreenParams = { screen: "", page: "", size: "", cells: "", spacing: "" };

/**
 * A change of state as focus mode takes it from a screen view: entering focus clears the screen and keeps its params (`kept`, held in
 * the page's history entry), leaving focus puts them back. `kept` stays while focused and is dropped once the screen is back.
 */
export function focusScreen(prev: QaState, next: QaState, kept?: ScreenParams): { state: QaState; kept?: ScreenParams } {
  if (next.focus && !prev.focus && next.screen) return { state: { ...next, ...NO_SCREEN }, kept: { screen: next.screen, page: next.page, size: next.size, cells: next.cells, spacing: next.spacing } };
  if (!next.focus && prev.focus && kept && !next.screen) return { state: { ...next, ...kept } };
  return { state: next, kept: next.focus ? kept : undefined };
}

function parseCell(cell: string): { w: number; h: number } | undefined {
  const m = /^(\d+)(?:x(\d+))?$/.exec(cell);
  const [w, h] = m ? [Number(m[1]), Number(m[2] ?? m[1])] : [0, 0];
  return w > 0 && h > 0 ? { w, h } : undefined;
}

/** A cell as the notes name it: `110`, or `160×42` when it is not square. */
export const cellLabel = (s: Pick<QaState, "cell">): string => {
  const { w, h } = cellSize(s);
  return w === h ? String(w) : `${w}×${h}`;
};

/** The cell in px: `110` is 110x110, `160x42` is non-square; a bad value is the default cell. */
export const cellSize = (s: Pick<QaState, "cell">): { w: number; h: number } => parseCell(s.cell) ?? parseCell(DEFAULT_STATE.cell)!;

/** A widget's own links: the page with only it (`solo`), and with its Skins and Surfaces galleries (`skins`). */
export function widgetLinks(s: QaState, id: string): { solo: string; skins: string } {
  return { solo: serializeParams({ ...s, module: [id], q: "" }), skins: `${serializeParams({ ...s, gallery: id })}#galleries` };
}

/** A frame's anchor id: `<module>--<key>`, the key a span (`2x1`) or a view (`view:gauge`). */
export const frameId = (module: string, key: string) => `${module}--${key.replace(":", "-")}`;

/**
 * What a frame's caption copies: a line naming the frame and the look it is drawn in, and a link that opens the widget
 * alone at this frame, so "CodingAgents 2x1" in a request means exactly this frame.
 */
export function frameRef(s: QaState, module: string, key: string, base: string): { text: string; url: string } {
  // the free frame is drawn in focus mode only, so its link opens the widget focused
  const url = `${base}${key === "free" ? serializeParams({ ...s, module: [module], q: "", focus: module }) : widgetLinks(s, module).solo}#${frameId(module, key)}`;
  return { text: `${module} ${key} (${frameLook(s, module)})\n${url}`, url };
}

/**
 * What a frame is drawn in, as a reference names it: "cell 110, skin default, look theme.f3nn3x.cyberspec/crimson"; with `module`, also
 * that widget's own settings and data ("own settings {"face":"ring"}, empty data").
 */
export function frameLook(s: QaState, module?: string): string {
  const worn = s.look ? [`look ${s.look}${s.lookVariant ? `/${s.lookVariant}` : ""}`, ...(s.fx ? [`fx ${s.fx}`] : [])] : [];
  const own = module ? widgetSettings(s, module) : {};
  const data = module ? widgetData(s, module) : "";
  const mine = [...(Object.keys(own).length ? [`own settings ${JSON.stringify(own)}`] : []), ...(data ? [`${data} data`] : [])];
  return [`cell ${s.cell}`, `skin ${s.skin || "default"}`, ...LOOK_KEYS.filter((k) => k !== "skin" && s[k]).map((k) => `${k} ${s[k]}`), ...worn, ...(s.data === "fixtures" || data ? [] : [`${s.data} data`]), ...mine].join(", ");
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Every widget's own settings (`ws=`): an object of objects; anything else in it is left out. */
export function widgetSettingsMap(s: Pick<QaState, "ws">): Record<string, ModuleSettings> {
  if (!s.ws) return {};
  try {
    const all: unknown = JSON.parse(s.ws);
    return isObject(all) ? (Object.fromEntries(Object.entries(all).filter(([, v]) => isObject(v))) as Record<string, ModuleSettings>) : {};
  } catch {
    return {};
  }
}

/** One widget's own settings (`ws=`); none: `{}`. */
export const widgetSettings = (s: Pick<QaState, "ws">, id: string): ModuleSettings => widgetSettingsMap(s)[id] ?? {};

/** A change to a widget's own settings: a key set to `undefined` goes back to the page's value. */
export type SettingsPatch = Record<string, ModuleSettings[string] | undefined>;

/** The state with one widget's own settings patched (a key set to `undefined` is taken out; `null` clears the widget's). */
export function withWidgetSettings(s: QaState, id: string, patch: SettingsPatch | null): QaState {
  const all = widgetSettingsMap(s);
  const mine = patch === null ? {} : (Object.fromEntries(Object.entries({ ...all[id], ...patch }).filter(([, v]) => v !== undefined)) as ModuleSettings);
  const next = { ...all, [id]: mine };
  if (!Object.keys(mine).length) delete next[id];
  return { ...s, ws: Object.keys(next).length ? JSON.stringify(next) : "" };
}

/** Every widget's own data (`wdata=`): `id:empty`, `id:stress`; an unknown value is left out. */
export function widgetDataMap(s: Pick<QaState, "wdata">): Record<string, Exclude<WidgetData, "">> {
  return Object.fromEntries(
    s.wdata
      .split(",")
      .map((pair) => pair.split(":"))
      .filter((pair): pair is [string, Exclude<WidgetData, "">] => pair.length === 2 && !!pair[0] && (WIDGET_DATA as readonly string[]).includes(pair[1]))
  );
}

/** One widget's own data; "" is the page's. */
export const widgetData = (s: Pick<QaState, "wdata">, id: string): WidgetData => widgetDataMap(s)[id] ?? "";

/** The state with one widget's own data set ("" goes back to the page's). */
export function withWidgetData(s: QaState, id: string, data: WidgetData): QaState {
  const all: Record<string, string> = { ...widgetDataMap(s), [id]: data };
  return { ...s, wdata: Object.entries(all).filter(([, d]) => d).map(([k, d]) => `${k}:${d}`).join(",") };
}

/** The free frame's size in px (`free=360x228`), each side 40 to 2000; anything else: none. */
export function parseFree(free: string): [number, number] | undefined {
  const m = /^(\d+)x(\d+)$/.exec(free);
  if (!m) return undefined;
  const [w, h] = [Number(m[1]), Number(m[2])];
  return w >= 40 && h >= 40 && w <= 2000 && h <= 2000 ? [w, h] : undefined;
}

/** The grid span a px size draws as (a free frame's placement): the nearest whole cells, at least one. */
export const spanOf = (px: number, cell: number, gap: number): number => Math.max(1, Math.round((px + gap) / (cell + gap)));

/** The query string (with `?widget-qa`) for a state; params at their default are left out. */
export function serializeParams(s: QaState): string {
  const parts = ["widget-qa"];
  const add = (k: string, v: string | number) => parts.push(`${k}=${encodeURIComponent(v).replace(/%2C/gi, ",")}`);
  if (s.module?.length) add("module", s.module.join(","));
  for (const k of TEXT_KEYS) if (s[k] !== DEFAULT_STATE[k]) add(k, s[k]);
  if (s.cell !== DEFAULT_STATE.cell) add("cell", s.cell);
  if (s.gap !== DEFAULT_STATE.gap) add("gap", s.gap);
  if (s.data !== DEFAULT_STATE.data) add("data", s.data);
  if (s.eager) add("eager", "1");
  if (s.grid) add("grid", "1");
  if (s.noted) add("noted", "1");
  if (s.fx) add("fx", s.fx);
  if (!s.script) add("script", "0");
  if (s.flagged) add("flagged", "1");
  if (!s.surfaces) add("surfaces", "0");
  if (s.issues) add("issues", "1");
  if (s.below) add("below", "1");
  if (s.focus) add("focus", s.focus);
  return `?${parts.join("&")}`;
}

export function parseSpans(spans: string): [number, number][] {
  return spans
    .split(",")
    .map((s) => s.split("x").map(Number))
    .filter(([c, r]) => c > 0 && r > 0) as [number, number][];
}

/** The settings merged into every placement: the look controls, then the raw `settings` JSON over them. */
export function placementSettings(s: QaState): ModuleSettings {
  let extra: ModuleSettings = {};
  if (s.settings) {
    try {
      extra = JSON.parse(s.settings);
    } catch {
      console.warn("widget-qa: settings is not valid JSON");
    }
  }
  // The skin control picks a skin's Look (config v17: the stored key is `lookId`, a skin's Look is named as the skin).
  const look = Object.fromEntries(LOOK_KEYS.flatMap((k) => (s[k] ? [[k === "skin" ? "lookId" : k, s[k]]] : [])));
  return { ...look, ...extra };
}
