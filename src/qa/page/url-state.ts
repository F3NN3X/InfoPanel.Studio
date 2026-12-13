import type { ModuleSettings } from "@/modules/types";
import { formatQaUrl, samePanel, SURFACES_ID, type QaUrl } from "@/qa/engine";
import { compareQuery, parseCompare, type CompareState } from "./compare-model";

/**
 * The page's state is its URL (`?qa&w=…`, the engine's `parseQaUrl`/`formatQaUrl`). A change lands in history as the browser's Back
 * should see it: another widget or canvas is a new entry, a selection or a picker the same one. A change of data reloads the page: the
 * demo streams are installed before anything mounts.
 */
export type Navigation = "push" | "replace" | "reload";

export function navigationOf(prev: QaUrl, next: QaUrl): Navigation {
  if (prev.data !== next.data) return "reload";
  return prev.w !== next.w || prev.canvas !== next.canvas ? "push" : "replace";
}

/**
 * What a change leaves selected: a change of what is drawn (widget, canvas, Panel, layout, page) clears it unless the change sets it. A
 * free size is the widget's: another widget starts at its own default.
 */
export function applyPatch(prev: QaUrl, patch: Partial<QaUrl>): QaUrl {
  const { free: _, ...kept } = prev;
  const merged = { ...(patch.w !== undefined && patch.w !== prev.w && !("free" in patch) ? kept : prev), ...patch };
  // the app's surfaces are one list entry and one canvas: picking it opens the canvas (unless another canvas is asked for with it, as a
  // caller handing back `state()` does) and keeps the widget Sizes comes back to; a widget picked from Surfaces (or a canvas of a
  // widget's picked with the entry itself in the address) leaves it
  const canvas = patch.canvas && patch.canvas !== "surfaces" ? patch.canvas : ("surfaces" as const);
  const next =
    patch.w === SURFACES_ID
      ? { ...prev, ...patch, w: prev.w === SURFACES_ID && canvas !== "surfaces" ? "" : prev.w, canvas }
      : merged.w === SURFACES_ID && patch.canvas !== undefined && patch.canvas !== "surfaces"
        ? { ...merged, w: "" }
        : patch.w !== undefined && prev.canvas === "surfaces" && patch.canvas === undefined
          ? { ...merged, canvas: "sizes" as const }
          : merged;
  const panelMoved = !!prev.panel !== !!next.panel || (prev.panel && next.panel && !samePanel(prev.panel, next.panel));
  const moved = next.w !== prev.w || next.canvas !== prev.canvas || next.layout !== prev.layout || next.page !== prev.page || panelMoved;
  return moved && !("sel" in patch) ? { ...next, sel: "" } : next;
}

/**
 * The test levers (`module=a,b` (it lists only those: the "App surfaces" entry, and Check all of it, only when named, though the Surfaces canvas opens regardless), `settings=<json>`, `surface=<name>`, `below=1`, `design=<scene>`: what the specs and tools pin a run with, read once as
 * the page loads and kept as written on every change of state; the page's controls never change them.
 */
export interface QaLevers {
  /** The widgets listed, by id (a widget package's too, listed or not yet); empty: every widget. */
  module: string[];
  /** Merged into every Sizes and Free frame's settings, over the demo ones: `surface=`, then `settings=` (a JSON object) over it. */
  settings: ModuleSettings;
  /** Draw the sizes under a widget's minimum as dimmed placeholders; unset, a line counts them. */
  below: boolean;
}

export const LEVER_KEYS = ["module", "settings", "surface", "below", "design"] as const;

const isObject = (v: unknown): v is ModuleSettings => !!v && typeof v === "object" && !Array.isArray(v);

/** The levers a query string sets; `settings=` that is not a JSON object sets none. */
export function parseLevers(search: string): QaLevers {
  const q = new URLSearchParams(search);
  let settings: unknown;
  try {
    settings = JSON.parse(q.get("settings") ?? "{}");
  } catch {
    // settings that are not JSON set none
  }
  const surface = q.get("surface");
  return { module: (q.get("module") ?? "").split(",").filter(Boolean), settings: { ...(surface ? { surface } : {}), ...(isObject(settings) ? settings : {}) }, below: q.get("below") === "1" };
}

/** The levers of a query string as it wrote them (`&module=a,b&below=1`), to keep on the page's next address. */
export function leverQuery(search: string): string {
  const q = new URLSearchParams(search);
  return LEVER_KEYS.flatMap((k) => (q.has(k) ? [`&${k}=${encodeURIComponent(q.get(k)!).replace(/%2C/gi, ",")}`] : [])).join("");
}

/** The page's views, from the icon rail (`view=`): the widgets, and the screens for Check all's runs, Compare, the notes, the agent channel and the settings. */
export const VIEWS = ["widgets", "runs", "compare", "notes", "agent", "settings"] as const;
export type QaView = (typeof VIEWS)[number];
export const DEFAULT_VIEW: QaView = "widgets";

/** The view a query string names; one it does not know is the default. */
export const parseView = (search: string): QaView => {
  const raw = new URLSearchParams(search).get("view");
  // `view=claude` is the old name of the Agent screen: links made before the rename still open it
  const name = raw === "claude" ? "agent" : raw;
  return VIEWS.find((v) => v === name) ?? DEFAULT_VIEW;
};

/** `&view=…` for a view other than the default; none for the default. */
export const viewQuery = (view: QaView): string => (view === DEFAULT_VIEW ? "" : `&view=${view}`);

/** The address a state is at, on the page's own path, keeping its levers, its view and Compare's state (unless given) and its hash. Compare's state is written on its own screen only. */
export const hrefOf = (u: QaUrl, loc: Pick<Location, "pathname" | "hash"> & { search?: string } = window.location, view: QaView = parseView(loc.search ?? ""), cmp: CompareState = parseCompare(loc.search ?? "")): string =>
  `${loc.pathname}${formatQaUrl(u)}${viewQuery(view)}${view === "compare" ? compareQuery(cmp) : ""}${leverQuery(loc.search ?? "")}${loc.hash}`;
