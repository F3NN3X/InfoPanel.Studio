// A widget package's manifest settings as rows of its placements' Content tab (Phase 6): what people change in the inspector, in the
// manifest's order, under Options. Set on the package's module once its manifest is known (`learnPackage`), as a recipe's options
// are (recipe/settings.ts), so the kiosk entry carries none of it. A `multi` setting is a list in the manifest and a comma-separated
// value in a placement (a setting is a scalar): `guestSettings` gives the guest its list back.
import { STANDARD_KEYS } from "@/modules/standard-settings";
import type { DashboardModule, ModuleSetting } from "@/modules/types";
import { notifyModules, recipeModule } from "../recipe/resolve";
import { packages, widgetManifest, type PackageSetting, type WidgetManifest } from "./packages";

/** One manifest setting as a Content tab row. */
export function settingRow(s: PackageSetting): ModuleSetting {
  const base = { key: s.id, label: s.label ?? s.id, group: "Options", tab: "show" as const, ...(s.help ? { hint: s.help } : {}) };
  switch (s.type) {
    case "number":
      return { ...base, type: "number", default: typeof s.default === "number" ? s.default : (s.min ?? 0), ...(s.min !== undefined ? { min: s.min } : {}), ...(s.max !== undefined ? { max: s.max } : {}), ...(s.step !== undefined ? { step: s.step } : {}) };
    case "toggle":
      return { ...base, type: "boolean", default: s.default === true };
    case "choice":
      return { ...base, type: "select", default: String(s.default ?? s.options?.[0]?.value ?? ""), options: s.options ?? [] };
    case "multi":
      return { ...base, type: "select", multiple: true, default: Array.isArray(s.default) ? s.default.join(",") : String(s.default ?? ""), options: s.options ?? [] };
    case "color":
      return { ...base, type: "color", default: String(s.default ?? "") };
    case "sensor":
      return { ...base, type: "sensor", default: String(s.default ?? "") };
    default:
      return { ...base, type: "text", default: String(s.default ?? "") };
  }
}

/** The manifest's defaults, then the placement's own values, with `multi` values as lists: what the guest's `settings` holds. */
export function guestSettings(m: WidgetManifest, saved: Record<string, unknown> | undefined): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const s of m.settings) if (s.default !== undefined) out[s.id] = s.default;
  for (const [k, v] of Object.entries(saved ?? {})) if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = v;
  for (const s of m.settings) {
    const v = out[s.id];
    if (s.type === "multi" && typeof v === "string") out[s.id] = v ? v.split(",").filter(Boolean) : [];
  }
  return out;
}

/**
 * The module's rows, name and floor from the manifest (none: forget them, back to its standard rows). A manifest setting with
 * a standard row's key (a package's `graph` beside every widget's Graph style) is left out: the placement keeps one value per
 * key, so both rows would set the same one. Learning the manifest again replaces its rows rather than adding to them.
 */
export function learnManifest(mod: DashboardModule, m: WidgetManifest | undefined): void {
  const own = (m?.settings ?? []).filter((s) => !STANDARD_KEYS.has(s.id));
  const standard = (mod.settings ?? []).filter((s) => STANDARD_KEYS.has(s.key));
  mod.settings = [...standard.filter((s, i) => standard.findIndex((o) => o.key === s.key) === i), ...own.map(settingRow)];
  mod.title = m?.title ?? mod.id.split(".")[2] ?? mod.id;
  mod.minCols = m?.size.min[0] ?? 1;
  mod.minRows = m?.size.min[1] ?? 1;
  if (m?.description) mod.description = m.description;
  notifyModules();
}

/**
 * The options a placement offered for its dynamic settings (`widget.offer`): they replace the manifest's (if any) in the module's
 * rows, so the inspector lists them. Only a setting the manifest marks `dynamic` takes them; an unchanged offer changes nothing.
 */
export function offerOptions(mod: DashboardModule, m: WidgetManifest, offers: Record<string, { value: string; label: string }[]>): void {
  let changed = false;
  const dynamic = new Set(m.settings.filter((s) => s.dynamic && (s.type === "choice" || s.type === "multi")).map((s) => s.id));
  mod.settings = (mod.settings ?? []).map((row) => {
    const options = offers[row.key];
    if (!options || !dynamic.has(row.key) || row.type !== "select") return row;
    if (JSON.stringify(row.options) === JSON.stringify(options)) return row;
    changed = true;
    return { ...row, options };
  });
  if (changed) notifyModules();
}

/** Reads the package list and teaches `id`'s module its manifest: the inspector's way in, with no placement drawn yet. */
export async function learnPackage(id: string): Promise<void> {
  const mod = recipeModule(id);
  if (!mod) return;
  const info = (await packages()).find((p) => p.id === id);
  learnManifest(mod, info && !info.problems ? widgetManifest(info) : undefined);
}
