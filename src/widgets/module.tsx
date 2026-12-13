// The factory that turns a template widget (a component over flat data, `kit.ts`) into a
// DashboardModule: standard look settings, shell props from the resolved settings, Library fields.
import { useEffect, useMemo, useRef, type ComponentType } from "react";
import { compactOf } from "@/modules/setting-readers";
import { STANDARD_SETTINGS } from "@/modules/standard-settings";
import { withHwinfoAliases } from "@/lib/hwinfo-aliases";
import { FPS_READING_WIDGETS, FPS_SOURCE_SETTING, normalizeFpsSource, setFpsSourceForData } from "@/lib/fps-source";
import { standInPrefixes } from "@/lib/stand-ins";
import { usePack } from "@/looks/pack";
import { motionKnobsOf } from "@/looks/motion";
import { slotsWithDecor } from "@/looks/pack-frame";
import { islandSettings, type IslandSourceDef } from "@/lib/island/sources";
import { effectiveSettings, placementReads, type DashboardModule, type ModuleSetting, type ModuleSettings, type SensorMap } from "@/modules/types";
import { ensureSkinFonts } from "./core/fonts";
import { SKINS, skinOfLook } from "./core/theme";
import type { ShellProps, WidgetMeta } from "./core/types";
import { toFlat, toNames } from "./shared/data-adapter";
import { preloadOf } from "./lazy-widget";
import { LAYOUT_KEY, LAYOUTS, layoutOf, layoutSetting } from "./layouts";
import { CardKindCtx } from "./core/card-anatomy";
import { ScriptSignalsCtx } from "@/looks/pack-script/signal-ctx";

export interface TemplateOptions<P extends object> {
  meta: WidgetMeta;
  Component: ComponentType<ShellProps & { look?: ModuleSettings } & P>;
  /** The template's own settings, after the standard block. */
  settings: ModuleSetting[];
  /** The template's props from its resolved settings. */
  /** `saved` is the zone's own stored values, for keys the schema no longer lists (read, not offered). */
  toProps: (settings: ModuleSettings, saved?: ModuleSettings) => P;
  /** Further prefixes the template reads without owning them (`DashboardModule.reads`). */
  prefixes?: string[];
  /** Overrides `meta.name` as the module title. */
  title?: string;
  /** The settings block before the template's own; default `STANDARD_SETTINGS`. */
  base?: ModuleSetting[];
  /** What it sends to the Dynamic Island; adds "Send to island" and the source's options after its own settings. */
  island?: IslandSourceDef;
}

/** A select value that means "unset": `auto` or empty. */
const chosen = (v: unknown): string | undefined => (v === undefined || v === "" || v === "auto" ? undefined : String(v));

/** The shell props the standard look settings set; `auto` / empty leave the shell's own choice. */
export function shellProps(s: ModuleSettings): Partial<ShellProps> {
  const radius = Number(chosen(s.radius));
  // Small zones (`compact`): dense = the studio view, card / full = the summary card always / never.
  const compact = compactOf(s);
  return {
    accent: chosen(s.accent),
    surface: chosen(s.surface),
    radius: chosen(s.radius) !== undefined && Number.isFinite(radius) ? radius : undefined,
    skin: skinOfLook(s.lookId),
    variant: compact === "dense" ? "studio" : compact === "full" ? "default" : undefined,
    graph: chosen(s.graph),
    meter: chosen(s.meter),
    compactView: compact === "card" ? "on" : compact === "full" ? "off" : undefined,
    title: chosen(s.label),
  };
}

/**
 * The look with the surface decided: a value set at any style level wins, else the skin the Look draws in
 * brings its own surface, else `glass` (the default, so Classic configs are unchanged).
 * `effectiveSettings` always fills `surface`, so `saved` (resolved, not defaulted) says if it was set.
 * `fallback` is the module's own surface default (`theme` for the plain card widgets).
 */
export function withSkinSurface(look: ModuleSettings, saved: ModuleSettings | undefined, fallback = "glass"): ModuleSettings {
  if (chosen(saved?.surface)) return look;
  const skin = skinOfLook(look.lookId);
  return { ...look, surface: (skin && SKINS[skin]?.surface) || fallback };
}

/**
 * The template ids whose data is not a sensor key (`WidgetMeta.sensorless`: the browser clock, the Wave Link socket, a URL, the
 * timer), filled as each widget's module is made, so they render with an empty sensor map; every other template renders nothing
 * until a key shows up. Read-only for everything else: a widget says it in its own meta.ts.
 */
const sensorless = new Set<string>();
export const SENSORLESS: ReadonlySet<string> = sensorless;

/**
 * Whether the map holds a key under any prefix (`null`: any key; `[]`, a zone that reads no key: yes). A prefix of an old
 * plugin also counts the plugin that stands in for it on Rust Panel (`stand-ins.ts`), so a widget reading the old keys has data there.
 */
function hasKeys(sensors: SensorMap, prefixes: readonly string[] | null): boolean {
  const keys = Object.keys(sensors);
  if (prefixes === null) return keys.length > 0;
  const wanted = prefixes.flatMap(standInPrefixes);
  return wanted.length === 0 || keys.some((k) => wanted.some((p) => k.startsWith(p)));
}

/** Whether two looks hold the same values (shallow: a stored array keeps its identity while the saved values do). */
const same = (a: ModuleSettings, b: ModuleSettings): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

/** A zone's look: the defaults under `saved` with the surface decided (see `withSkinSurface`), the chosen skin's fonts loaded. */
/** A lone old alignment axis v7 left in place (no 9-cell code says it): carried to the look for `alignOf` (until PR 8). */
const LEGACY_ALIGN = ["alignX", "alignY"];

export function useZoneLook(defs: ModuleSetting[], saved: ModuleSettings | undefined, surfaceDefault: string): ModuleSettings {
  const legacy = Object.fromEntries(LEGACY_ALIGN.flatMap((k) => (saved?.[k] !== undefined ? [[k, saved[k]]] : [])));
  const next = withSkinSurface({ ...effectiveSettings({ settings: defs }, saved), ...legacy }, saved, surfaceDefault);
  // A data tick re-renders the zone with the same values: keep the object, so the shell's skin context and chrome (memoised on it) hold.
  const last = useRef(next);
  const look = same(last.current, next) ? last.current : next;
  last.current = look;
  const skin = skinOfLook(look.lookId);
  useEffect(() => {
    if (skin) ensureSkinFonts(skin);
  }, [skin]);
  return look;
}

export function templateModule<P extends object>({ meta, Component, settings, toProps, prefixes, title, base, island }: TemplateOptions<P>): DashboardModule {
  // a widget with layout variants gets the Layout row (Theme's choice, or one of its layouts)
  const layouts = meta.layouts && meta.layouts.length > 1 ? [layoutSetting(meta.layouts)] : [];
  // A widget that reads frame rate lets the user choose RTSS or PresentMon for
  // this placement; the choice resolves to the plugin the active API provides.
  const source = FPS_READING_WIDGETS.has(meta.id) ? [FPS_SOURCE_SETTING] : [];
  const all = [...(base ?? STANDARD_SETTINGS), ...settings, ...source, ...layouts, ...(island ? islandSettings(island) : [])];
  const surfaceDefault = String(all.find((d) => d.key === "surface")?.default ?? "glass");
  if (meta.sensorless) sensorless.add(meta.id);
  const mod: DashboardModule = {
    id: meta.id,
    title: title ?? meta.name,
    minCols: meta.minSize[0],
    minRows: meta.minSize[1],
    ...(meta.oneLine === false ? { oneLine: false } : {}),
    prefixes: meta.prefixes,
    reads: prefixes,
    readsAll: !meta.sensorless && meta.prefixes.length === 0 && !prefixes?.length ? true : undefined,
    settings: all,
    category: meta.category,
    icon: meta.icon,
    description: meta.description,
    blurb: meta.blurb,
    tags: meta.tags,
    defaultSize: meta.defaultSize,
    views: meta.views,
    viewKey: meta.viewKey,
    ...(island ? { island } : {}),
    ...(preloadOf(Component) ? { preload: preloadOf(Component) } : {}),
    // No data renders nothing, so the kiosk hides the zone and the studio says "no live data yet"; a view with prefixes of
    // its own gates on them (`placementReads`); a zone that reads no key (`[]`, a recipe without sensors) draws without data.
    render: (sensors, saved) =>
      !meta.sensorless && !hasKeys(sensors, placementReads(mod, saved)) ? null : (
        <TemplateZone sensors={sensors} saved={saved} />
      ),
  };
  // biome-ignore lint/correctness/noComponentHookFactories: runs once per widget kind at module load, never per render; the component is stable and closes over that kind's options.
  function TemplateZone({ sensors, saved }: { sensors: SensorMap; saved?: ModuleSettings }) {
    // HWiNFO readings also under the LibreHardwareMonitor keys the widgets read (`hwinfo-aliases.ts`)
    const aliased = useMemo(() => withHwinfoAliases(sensors), [sensors]);
    const data = useMemo(() => toFlat(aliased), [aliased]);
    const names = useMemo(() => toNames(aliased), [aliased]);
    const look = useZoneLook(all, saved, surfaceDefault);
    // The existing fpsReader(data) call sites read the widget's choice here.
    setFpsSourceForData(data, normalizeFpsSource(look.fpsSource));
    // A pack Look's T3 values and slots (none for Classic, the skins and the sample Looks).
    const pack = usePack(typeof look.lookId === "string" ? look.lookId : undefined);
    // A pack's motion goes with its decoration (Decoration off drops both), with the knobs the zone's level sets (L117).
    const { motionIntensity, motionSpeed, motionEffects } = saved ?? {};
    const slots = useMemo(() => {
      if (saved?.decoration === false && pack?.slots) return { icons: pack.slots.icons };
      const decor = slotsWithDecor(pack);
      return pack?.motion && saved?.decoration !== false ? { ...decor, motion: { spec: pack.motion, knobs: motionKnobsOf({ motionIntensity, motionSpeed, motionEffects }) } } : decor;
    }, [pack, saved?.decoration, motionIntensity, motionSpeed, motionEffects]);
    // the layout variant: the zone's Layout pick, else the one the pack Look names for this kind (unset: the standard layout)
    const lookLayout = layoutOf(meta.id, pack?.look.layouts, saved?.[LAYOUT_KEY]);
    // what the card is, for a Look's card anatomy (`card-style: anatomy`): the catalog's name and category, and the layout it draws
    const kind = useMemo(() => ({ name: meta.name, category: meta.category, layout: lookLayout && LAYOUTS[meta.id]?.find((l) => l.id === lookLayout)?.name }), [lookLayout]);
    const card = (
      <CardKindCtx.Provider value={kind}>
        <Component data={data} names={names} {...shellProps(look)} {...toProps(look, saved)} t3={pack?.look.t3} slots={slots} packId={pack?.id} look={look} lookLayout={lookLayout} />
      </CardKindCtx.Provider>
    );
    // a card wearing a scripted pack writes the rounded values its script may read (pack-script/signals.ts)
    return pack?.script ? <ScriptSignalsCtx.Provider value>{card}</ScriptSignalsCtx.Provider> : card;
  }
  return mod;
}
