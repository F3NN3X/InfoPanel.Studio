import type { ModuleSettings } from "@/modules/types";

/** Everything the `?widget-qa` toolbar controls; the URL is its serialised form. */
export interface QaState {
  /** Explicit `module=` ids (legacy included); unset = the template widgets only. */
  module?: string[];
  spans: string;
  cell: number;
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
}

export type QaFx = "" | "full" | "calm" | "off";
const FX: QaFx[] = ["full", "calm", "off"];

export type QaData = "fixtures" | "stress" | "live";
export const DATA: QaData[] = ["fixtures", "stress", "live"];

export const DEFAULT_SPANS = "1x1,2x1,3x1,1x2,2x2,4x2";
export const DEFAULT_STATE: QaState = {
  spans: DEFAULT_SPANS,
  cell: 110,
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
};

/** The text params, in URL order. */
const TEXT_KEYS = ["spans", "skin", "variant", "surface", "graph", "meter", "accent", "radius", "theme", "settings", "q", "gallery", "look", "lookVariant"] as const;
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
    cell: Number(q.get("cell")) || DEFAULT_STATE.cell,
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
  const url = `${base}${widgetLinks(s, module).solo}#${frameId(module, key)}`;
  return { text: `${module} ${key} (${frameLook(s)})\n${url}`, url };
}

/** What a frame is drawn in, as a reference names it: "cell 110, skin default, look theme.f3nn3x.cyberspec/crimson". */
export function frameLook(s: QaState): string {
  const worn = s.look ? [`look ${s.look}${s.lookVariant ? `/${s.lookVariant}` : ""}`, ...(s.fx ? [`fx ${s.fx}`] : [])] : [];
  return [`cell ${s.cell}`, `skin ${s.skin || "default"}`, ...LOOK_KEYS.filter((k) => k !== "skin" && s[k]).map((k) => `${k} ${s[k]}`), ...worn, ...(s.data === "fixtures" ? [] : [`${s.data} data`])].join(", ");
}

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
