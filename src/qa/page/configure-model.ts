import { effectiveSettings, type DashboardModule, type ModuleSetting, type ModuleSettings } from "@/modules/types";
import { GRID_LIMITS } from "@/lib/page-model/model";
import { MAX_SPACING } from "@/lib/profile-grid";
import { cellPx, formatPanel, MIN_CELL_PX, parsePanel, type Panel } from "@/qa/engine";

/**
 * What the Configure popover edits before Apply: the Panel as the text in its fields (so a half-typed number is kept), the spans, the
 * `below=1` lever and the `settings=` object. Everything leaves through the URL; none of it is kept anywhere else.
 */

export type PanelField = "width" | "height" | "cols" | "rows" | "gap" | "padding";
export type PanelDraft = Readonly<Record<PanelField, string>>;

/** A field's name and its whole-number bounds, as the engine takes them (`parseSize`, `parseCells`, `parseSpacing`). */
export const PANEL_FIELDS: readonly { key: PanelField; label: string; min: number; max: number }[] = [
  { key: "width", label: "Width", min: 100, max: 8000 },
  { key: "height", label: "Height", min: 100, max: 8000 },
  { key: "cols", label: "Columns", min: GRID_LIMITS.cols.min, max: GRID_LIMITS.cols.max },
  { key: "rows", label: "Rows", min: GRID_LIMITS.rows.min, max: GRID_LIMITS.rows.max },
  { key: "gap", label: "Gap", min: 0, max: MAX_SPACING },
  { key: "padding", label: "Padding", min: 0, max: MAX_SPACING },
];

export const draftOf = (p: Panel): PanelDraft => ({ width: String(p.width), height: String(p.height), cols: String(p.cols), rows: String(p.rows), gap: String(p.gap), padding: String(p.padding) });

/** Whether a field's text is a whole number in its bounds. */
export function fieldOk(key: PanelField, text: string): boolean {
  const f = PANEL_FIELDS.find((x) => x.key === key)!;
  return /^\d+$/.test(text.trim()) && Number(text) >= f.min && Number(text) <= f.max;
}

/** The Panel a draft makes: none while a field is out of bounds or the grid leaves a cell under `MIN_CELL_PX` (the same rule `parsePanel` applies to the URL). */
export function panelOfDraft(d: PanelDraft): Panel | undefined {
  if (!PANEL_FIELDS.every((f) => fieldOk(f.key, d[f.key]))) return undefined;
  return parsePanel(formatPanel({ width: Number(d.width), height: Number(d.height), cols: Number(d.cols), rows: Number(d.rows), gap: Number(d.gap), padding: Number(d.padding) }));
}

/** What a draft says of its cell: the px, or why there is none. */
export function cellText(d: PanelDraft): { text: string; ok: boolean } {
  const bad = PANEL_FIELDS.find((f) => !fieldOk(f.key, d[f.key]));
  if (bad) return { text: `${bad.label.toLowerCase()} ${bad.min} to ${bad.max}`, ok: false };
  const panel = panelOfDraft(d);
  if (!panel) {
    const raw = cellPx({ width: Number(d.width), height: Number(d.height), cols: Number(d.cols), rows: Number(d.rows), gap: Number(d.gap), padding: Number(d.padding) });
    return { text: `${Math.round(raw.w)}×${Math.round(raw.h)} px, under ${MIN_CELL_PX}`, ok: false };
  }
  const cell = cellPx(panel);
  return { text: `${Math.round(cell.w)}×${Math.round(cell.h)}`, ok: true };
}

/** How many fields differ from the Panel the page has now. */
export const panelChanges = (d: PanelDraft, now: Panel): number => PANEL_FIELDS.filter((f) => d[f.key] !== draftOf(now)[f.key]).length;

/** The spans as the picker's chips: unique, in reading order (rows, then columns). */
export const sortedSpans = (spans: readonly [number, number][]): [number, number][] => {
  const seen = new Set<string>();
  return spans
    .filter(([c, r]) => !seen.has(`${c}x${r}`) && !!seen.add(`${c}x${r}`))
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
};

/** The spans with one toggled: added when absent, taken out when there. */
export const toggleSpan = (spans: readonly [number, number][], span: readonly [number, number]): [number, number][] =>
  spans.some(([c, r]) => c === span[0] && r === span[1]) ? spans.filter(([c, r]) => c !== span[0] || r !== span[1]) : sortedSpans([...spans, [span[0], span[1]]]);

export const sameSpans = (a: readonly [number, number][], b: readonly [number, number][]): boolean => a.length === b.length && sortedSpans(a).every(([c, r], i) => c === sortedSpans(b)[i][0] && r === sortedSpans(b)[i][1]);

/** The `settings=` object of an address (not `surface=`, which stays as written); none for a value that is not a JSON object. */
export function settingsParam(search: string): ModuleSettings {
  try {
    const v: unknown = JSON.parse(new URLSearchParams(search).get("settings") ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as ModuleSettings) : {};
  } catch {
    return {};
  }
}

/** The address's query with `below=` and `settings=` set as given: `below` off and no settings leave them out. */
export function withLevers(search: string, levers: { below: boolean; settings: ModuleSettings }): string {
  const q = new URLSearchParams(search);
  if (levers.below) q.set("below", "1");
  else q.delete("below");
  if (Object.keys(levers.settings).length) q.set("settings", JSON.stringify(levers.settings));
  else q.delete("settings");
  // `?qa` stays valueless, as the page writes it
  return `?${q.toString()}`.replace(/^\?qa=(?=&|$)/, "?qa");
}

/** A setting the popover can edit as a control: a switch, a short list of options, a number or a line of text. Anything else it lists read-only. */
export type EditKind = "boolean" | "enum" | "number" | "text";
export function editKind(def: ModuleSetting): EditKind | undefined {
  if (def.type === "boolean") return "boolean";
  if (def.type === "select" && !def.multiple && !def.optionsFrom && def.options?.length) return "enum";
  if (def.type === "number") return "number";
  if (def.type === "text" && !def.multiline && !def.places && !def.suggestKey && !def.driveIcons) return "text";
  return undefined;
}

/** What a widget draws with when nothing is asked: its settings' defaults, then the fixture's demo settings. */
export const baseSettings = (mod: Pick<DashboardModule, "settings">, demo: ModuleSettings): ModuleSettings => ({ ...effectiveSettings(mod), ...demo });

/** The settings a setting list shows: not hidden, and visible for the values in effect. */
export const listedSettings = (mod: Pick<DashboardModule, "settings">, values: ModuleSettings): ModuleSetting[] =>
  (mod.settings ?? []).filter((d) => !d.hidden && d.type !== "status" && d.type !== "preset" && (d.visibleIf?.(values) ?? true));

/** A `settings=` object with the keys that equal what the widget draws with anyway taken out. */
export const trimmed = (settings: ModuleSettings, base: ModuleSettings): ModuleSettings => Object.fromEntries(Object.entries(settings).filter(([k, v]) => base[k] !== v));
