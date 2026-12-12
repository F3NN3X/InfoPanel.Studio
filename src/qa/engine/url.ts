/**
 * The `?qa` URL: `?qa&w=<widget>&canvas=sizes|screen|free|surfaces&panel=<w>x<h>/<cols>x<rows>&look=&variant=&data=&layout=&page=&spans=&sizes=classic&free=&sel=`.
 * Params at their default are left out, and `parseQaUrl(formatQaUrl(u))` is `u`.
 */
import { CANVASES, parseFree, parseSpans, type Canvas } from "./frames";
import { formatPanel, parsePanel, type Panel } from "./panel";
import { pageNumber } from "./screens";
import { SURFACES_ID } from "./surfaces";

/** fixtures: the snapshot and demo streams; stress: the same pushed to long text and top values; live: the server's. */
export type QaData = "fixtures" | "stress" | "live";
export const QA_DATA: readonly QaData[] = ["fixtures", "stress", "live"];

export interface QaUrl {
  /** The widget; "": none chosen. */
  w: string;
  canvas: Canvas;
  /** Unset: the user's active screen (a fresh install: `DEFAULT_PANEL`). */
  panel?: Panel;
  /** The worn Look's id and its variant; "": none, the Look's own. */
  look: string;
  variant: string;
  data: QaData;
  /** Screen: `my-default` or a screen template id; "": none. */
  layout: string;
  /** Screen: the page, 1-based. */
  page: number;
  /** Sizes: the spans drawn; none: the sizes that suit the panel (`planSizesFor`). */
  spans: [number, number][];
  /** Sizes: the old fixed list (`DEFAULT_SPANS`) in place of the panel's own. */
  classic: boolean;
  /** Free: the size in px. */
  free?: [number, number];
  /** The selected finding or frame (an id or a frame key); "": none. */
  sel: string;
}

export const DEFAULT_QA_URL: QaUrl = { w: "", canvas: "sizes", look: "", variant: "", data: "fixtures", layout: "", page: 1, spans: [], classic: false, sel: "" };

const spansText = (spans: readonly [number, number][]) => spans.map(([c, r]) => `${c}x${r}`).join(",");

/** The state a `?qa` query string asks for; a value it cannot read is its default. */
export function parseQaUrl(search: string): QaUrl {
  const q = new URLSearchParams(search);
  const text = (k: string) => q.get(k) ?? "";
  const spans = parseSpans(text("spans"));
  const panel = parsePanel(text("panel"));
  const free = parseFree(text("free"));
  const w = text("w");
  return {
    w,
    // the app's surfaces are a canvas of their own: their entry lands on it, and it on them
    canvas: w === SURFACES_ID ? "surfaces" : (CANVASES.find((c) => c === q.get("canvas")) ?? DEFAULT_QA_URL.canvas),
    ...(panel ? { panel } : {}),
    look: text("look"),
    variant: text("variant"),
    data: QA_DATA.find((d) => d === q.get("data")) ?? DEFAULT_QA_URL.data,
    layout: text("layout"),
    page: pageNumber(text("page")),
    spans,
    classic: q.get("sizes") === "classic",
    ...(free ? { free } : {}),
    sel: text("sel"),
  };
}

/** The query string (with `?qa`) for a state; params at their default are left out. */
export function formatQaUrl(u: QaUrl): string {
  const parts = ["qa"];
  const add = (k: string, v: string | number) => parts.push(`${k}=${encodeURIComponent(v).replace(/%2C/gi, ",").replace(/%2F/gi, "/")}`);
  if (u.w) add("w", u.w);
  if (u.canvas !== DEFAULT_QA_URL.canvas) add("canvas", u.canvas);
  if (u.panel) add("panel", formatPanel(u.panel));
  if (u.look) add("look", u.look);
  if (u.variant) add("variant", u.variant);
  if (u.data !== DEFAULT_QA_URL.data) add("data", u.data);
  if (u.layout) add("layout", u.layout);
  if (u.page !== 1) add("page", u.page);
  if (u.spans.length) add("spans", spansText(u.spans));
  if (u.classic) add("sizes", "classic");
  if (u.free) add("free", `${u.free[0]}x${u.free[1]}`);
  if (u.sel) add("sel", u.sel);
  return `?${parts.join("&")}`;
}
