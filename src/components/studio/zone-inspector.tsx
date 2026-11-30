import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { viewKeyOf, viewsOf } from "./editor/view-presets";
import { builtinPresets, useWidgetPresets } from "./widget-presets";
import { ALL_MODULES } from "./studio-modules";
import { widgetPresetsOf, type UserWidgetPreset } from "@/lib/widget-presets";
import { useInspectorChrome } from "./inspector-layout";
import { useToast } from "@/components/ui/toast";
import { VectorGaugeSvg } from "@/components/infopanel/VectorGaugeSvg";
import { useSensorCatalog } from "@/lib/catalog";
import { CUSTOM_GAUGE_ID, widgetGauge } from "@/lib/gauge-studio/model";
import { matchingStyle } from "@/lib/style-presets";
import { BLANK_MODULE, type DashboardConfig, type ProfileView, type Placement, type StylePreset, type Widget } from "@/lib/layout";
import { isLocked, type SectionId } from "@/lib/theme-model";
import { convertKind, withPanelField } from "@/lib/panel-model";
import type { Appearance } from "@/lib/style-resolve";
import { modules } from "@/modules";
import { isPackageId, recipeModule, useModulesVersion } from "@/widgets/recipe/resolve";
import { settingKeys, type ModuleSettings } from "@/modules/types";
import type { SheetCard } from "./category-sheet";
import { BoundData } from "./inspector/bound-data";
import { setInspectorTab } from "./inspector/inspector-prefs";
import { InspectorNote, InspectorView, type SectionParts } from "./inspector/inspector-view";
import { ItemInspector } from "./item-inspector";
import { cardsBySection, panelState } from "./inspector/panel-cards";
import { useZoneData } from "./inspector/use-zone-data";
import { useVariantLooks, withKnobOnView } from "./use-variant-looks";
import { customised, shownValue, shownValues, withKnob, withKnobReset, withoutOwnLookCard, withoutSettings, withSettings, zoneDefs, zoneLookValues } from "./inspector/zone-fields";
import { zoneMeta, zoneName } from "./inspector/zone-meta";
import {
  chipSections,
  rowSection,
  inspectorNotes,
  isVisible,
  widgetContext,
  type InspectorContext,
  type InspectorSection,
  type SectionExtra,
} from "./inspector-model";
import type { InspectorTab } from "@/modules/types";
import { usePanelSheet } from "./panel-sheet";
import type { FieldsApi } from "./settings-panel";
import { makeTheme, makeThemeSections } from "./inheritance-actions";
import { LinkRow } from "./link-row";
import { MakeThemeDialog, type MakeThemePending } from "./make-theme-dialog";
import { sectionInherit } from "./section-inherit";
import { ownStyle, pastLargest, withPastedStyle, zoneMinSize } from "./studio-actions";
import { StyleToolbar } from "./style-toolbar";
import type { InheritanceContext } from "./use-inheritance";import { widgetName } from "./widget-kinds";
import { ZoneFrameFields, zoneFrameSet } from "./zone-design-section";
import type { ZoneRect } from "./zone-geometry";
import { moduleIcon } from "./zone-icons";
import { WidgetPicker, ZoneHeader } from "./zone-inspector-parts";
import { PlaceRow } from "./place-row";
import { SizePositionSection } from "./size-position-section";
import { pinsOf, useQuickPins } from "./inspector/inspector-prefs";
import { defaultQuickKeys } from "./quick-sets";

interface ZoneInspectorProps {
  placement: Placement;
  config: DashboardConfig;
  /** The active profile (its grid limits the placement row; its zones the data usage). */
  profile: ProfileView;
  /** The theme (the app's clock, profile and page theme) the widget follows. */
  appearance: Appearance;
  /** The Styles saved in the Library (Start from a Style). */
  stylePresets: StylePreset[];
  /** The inheritance chips' resolver, history setter and navigation. */
  inherit: InheritanceContext;
  /** Open and reveal a section (the selection chip's Style, the palette) whenever `seq` changes. */
  jumpTo?: { id: string; key?: string; seq: number };
  /** A panel widget copied with "Copy" (session only, survives reselection). */
  widgetClipboard: Widget | null;
  onCopyWidget: (widget: Widget) => void;
  /** A panel's selected widget (kept by the studio; the canvas selects too). */
  selectedWidgetId: string | null;
  onSelectWidget: (id: string | null) => void;
  /** Bring the selected widget's editor into view (its breadcrumb). */
  onShowWidget: () => void;
  /** The settings search (kept by the studio: "Go to setting" fills it). */
  query: string;
  onQuery: (query: string) => void;
  /** Mutate the placement; changes with the same `key` coalesce in undo. */
  update: (fn: (p: Placement) => Placement, key?: string) => void;
  /** Mutate the active profile (bindings). */
  updateProfile: (fn: (p: ProfileView) => ProfileView, key?: string) => void;
  /** The zone's cells typed in; false when it can't take them. */
  onZoneBox: (patch: Partial<ZoneRect>) => boolean | void;
  /** Open the widget picker for this zone. */
  onPickWidget: () => void;
  /** Keep the widget's own look as a Style (Library › Styles). */
  onSavePreset: (name: string, settings: ModuleSettings) => void;
  /** Overwrite a saved Style with the widget's own look. */
  onUpdatePreset: (id: string, settings: ModuleSettings) => void;
  /** The widget presets of the Preset row (`config.widgetPresets`): save one from this zone, rename, delete. */
  onSaveWidgetPreset: (preset: UserWidgetPreset) => void;
  onRenameWidgetPreset: (id: string, name: string) => void;
  onDeleteWidgetPreset: (id: string) => void;
  onToggleVisible: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** The header's Help icon (F1). */
  onHelp: () => void;
  /** A panel's "Save as Panel" name input is open (the palette opens it too). */
  presetNaming: boolean;
  onPresetNaming: (open: boolean) => void;
  /** Save this panel zone to My panels. */
  onSavePanelPreset: (name: string) => void;
  /** Open a bound point in Sources mode. */
  onOpenPoint: (key: string) => void;
  onOpenExplorer: () => void;
  /** Show a tab, and maybe the data picker, whenever `seq` changes (the zone context menu). */
  request?: { tab: InspectorTab; picker: boolean; seq: number };
  /** A Custom gauge zone: open its spec in Gauges. */
  onEditGauge?: () => void;
  /**
   * A Studio widget on an imported profile's page (Edit v3 SPEC §3.6): its Place row on the page's cells instead of
   * the grid zone's. Its look follows the theme as a grid zone's does, but it has no place in the config's zones, so
   * no inheritance chips.
   */
  place?: ReactNode;
}

// The Look knobs are the Theme view's chunk's, loaded with the Style tab.
const WidgetLookKnobs = lazy(() => import("./look-knobs"));

// the Touch rows (P6) and the action list they read load with the section, not with the studio
const TouchRows = lazy(() => import("./touch-rows").then((m) => ({ default: m.TouchRows })));
const KeysEditor = lazy(() => import("./keys-editor").then((m) => ({ default: m.KeysEditor })));
/** The widget's views as tiles (D-5), loaded with the first widget that has a choice of them. */
const PresetRow = lazy(() => import("./editor/preset-row"));

/** A Custom gauge zone's spec drawn small (at p = 0.6), with the way into its editor. */
function GaugeNote({ zone, onEdit }: { zone: Placement; onEdit: () => void }) {
  const id = useId();
  const gauge = widgetGauge(zone);
  const k = gauge ? Math.min(1, 64 / gauge.width, 64 / gauge.height) : 1;
  return (
    <InspectorNote>
      <span className="flex items-center gap-3">
        {gauge && (
          <span className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden" aria-hidden>
            <VectorGaugeSvg gauge={gauge} p={0.6} id={id} width={Math.floor(gauge.width * k)} height={Math.floor(gauge.height * k)} />
          </span>
        )}
        <span>
          A gauge you design in Gauges.{" "}
          <button type="button" onClick={onEdit} className="font-medium text-ui-accent-text hover:underline">
            Edit gauge…
          </button>
        </span>
      </span>
    </InspectorNote>
  );
}

/** The custom cards of a special section as one body (a caption over each when several share it). */
function cardParts(cards: SheetCard[]): SectionParts {
  return {
    body: cards.map((c) => (
      <div key={c.id} className="space-y-2">
        {c.node}
      </div>
    )),
    actions:
      cards.some((c) => c.actions) ? <span className="flex items-center gap-1">{cards.map((c) => c.actions && <span key={c.id}>{c.actions}</span>)}</span> : undefined,
    changed: cards.reduce((n, c) => n + (c.changed ?? 0), 0),
    onReset: () => cards.forEach((c) => c.onReset?.()),
  };
}

/**
 * The inspector of one zone (README §4.6–4.7): the header (icon, editable
 * name, meta, Hide / Duplicate / Delete, the panel crumbs) and placement
 * row, then the registry's tabs — Content · Style · Data · Behaviour for widgets
 * and panels, Widget + Zone frame for a blank zone. The zone's custom UI
 * (widget picker, inheritance chips, style toolbar, zone frame, a panel's
 * editors, Bound data) fills the sections the registry marks for it. A
 * selected panel widget swaps in its own inspector (`ItemInspector`).
 */
/** A widget package's Connection section (Phase 5), loaded with the first package widget selected. */
const ConnectionSection = lazy(() => import("@/components/marketplace/connection-section"));
/** Its Console section (Phase 6). */
const ConsoleSection = lazy(() => import("@/components/marketplace/console-section"));

export function ZoneInspector({
  placement: zone,
  config,
  profile,
  appearance,
  stylePresets,
  inherit,
  jumpTo,
  widgetClipboard,
  onCopyWidget,
  selectedWidgetId,
  onSelectWidget,
  onShowWidget,
  query,
  onQuery,
  update,
  updateProfile,
  onZoneBox,
  onPickWidget,
  onSavePreset,
  onUpdatePreset,
  onSaveWidgetPreset,
  onRenameWidgetPreset,
  onDeleteWidgetPreset,
  onToggleVisible,
  onDuplicate,
  onRemove,
  onHelp,
  presetNaming,
  onPresetNaming,
  onSavePanelPreset,
  onOpenPoint,
  onOpenExplorer,
  request,
  onEditGauge,
  place,
}: ZoneInspectorProps) {
  const toast = useToast();
  const [picker, setPicker] = useState(false);
  const [makeThemePending, setMakeThemePending] = useState<MakeThemePending | null>(null);
  /** Bumped by the Preset row's Save as style: the Style tab's name field opens. */
  const [styleName, setStyleName] = useState(0);
  const { mode: chromeMode } = useInspectorChrome();
  const catalog = useSensorCatalog();
  const data = useZoneData(profile);
  const builtinMap = useWidgetPresets();
  // a recipe, code widget or package learns its rows late: draw again when it does, and ask a package for its manifest now
  useModulesVersion();
  useEffect(() => {
    if (isPackageId(zone.module)) void import("@/widgets/scripted/package-settings").then((m) => m.learnPackage(zone.module));
  }, [zone.module]);
  const mod = modules.find((m) => m.id === zone.module) ?? recipeModule(zone.module);
  const blank = zone.module === BLANK_MODULE;
  const defs = zoneDefs(zone);
  const styleKeys = new Set(defs.flatMap(settingKeys));
  const groups =
    usePanelSheet({
      placement: zone,
      update,
      selectedWidgetId,
      onSelectWidget,
      widgetClipboard,
      onCopyWidget,
      presetNaming,
      onPresetNaming,
      onSavePreset: onSavePanelPreset,
    }) ?? [];
  const cards = cardsBySection(groups);
  const panelView = zone.panel ? panelState(groups, zone.panel.layout) : undefined;
  // A selected panel widget has its own inspector (not over the Code view).
  const selectedWidget = zone.panel?.widgets.find((w) => w.id === selectedWidgetId);
  const item = panelView && !panelView.codeView ? selectedWidget : undefined;

  const context: InspectorContext = blank
    ? { kind: "blank" }
    : item && panelView
      ? { kind: "item", widget: item, layout: panelView.layout }
      : zone.panel && panelView
        ? { kind: "panel", defs, ...panelView }
        : mod
          ? widgetContext(mod, zone.settings)
          : { kind: "widget", defs };

  // A panel widget picked on the canvas: its inspector opens on Kind.
  useEffect(() => {
    if (selectedWidgetId === null) return;
    setInspectorTab("item", "show");
    requestAnimationFrame(() =>
      document.querySelector("[data-widget-editor]")?.scrollIntoView({ block: "nearest", inline: "nearest" })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWidgetId]);

  // "Edit style" / "Bind data…" from the zone's context menu.
  const lastRequest = useRef(request?.seq);
  useEffect(() => {
    if (!request || request.seq === lastRequest.current) return;
    lastRequest.current = request.seq;
    if (context.kind === "blank" || context.kind === "multi") return;
    onQuery("");
    setInspectorTab(context.kind, request.tab);
    if (!request.picker) return;
    if (zone.panel && !selectedWidgetId) toast("Select a widget in the panel first");
    else setPicker(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.seq]);

  // The phone sheet's Quick tool: the pins kept from the quick bar (a panel's are shared by every panel), else the defaults.
  const allPins = useQuickPins();
  const pinType = zone.panel ? "panel" : zone.module;
  const quickDefaults = defaultQuickKeys(defs);
  const pinned = pinsOf(allPins, pinType, quickDefaults);

  const values = zoneLookValues(zone, appearance);
  /** A row's edit: its sections custom, and the zone's own Look's card left to the Look (L49). */
  const edited = (p: Placement, patch: ModuleSettings) => {
    const next = customised(withSettings(p, patch), appearance, defs, Object.keys(patch));
    return "surface" in patch ? withoutOwnLookCard(next, appearance) : next;
  };
  const fields: FieldsApi = {
    values,
    shown: (key, def) => shownValue(values, key, def),
    onChange: (key, v, editKey) => update((p) => edited(p, { [key]: v }), `setting:${editKey ?? key}`),
    onPatch: (patch) => update((p) => edited(p, patch), `setting:${Object.keys(patch).join()}`),
    onClear: (keys) => update((p) => withoutSettings(p, keys)),
    // A section the screen locks shows its value read-only.
    readOnly: (def) => {
      const sec = rowSection(def);
      return sec !== undefined && isLocked(appearance, sec);
    },
    onOpenExplorer,
  };
  const effective = shownValues(values, defs);

  /** Replace the widget's style (see `withPastedStyle`). */
  const applyStyle = (next: ModuleSettings) => update((p) => withPastedStyle(p, next, styleKeys));
  /** The look this widget shows of its own (its custom sections' values). */
  const style = ownStyle(zone, appearance);

  const zoneFrame = (showBackground: boolean): SectionParts => ({
    changed: zoneFrameSet(zone.design, showBackground),
    onReset: () => update((p) => ({ ...p, design: undefined })),
  });
  const frameFields = (showBackground: boolean) => (
    <ZoneFrameFields
      design={zone.design}
      onChange={(fn) => update((p) => ({ ...p, design: fn(p.design) }), "design")}
      showBackground={showBackground}
    />
  );

  const extraNode = (e: SectionExtra): { at: "top" | "bottom" | "more" | "actions"; node: ReactNode } => {
    switch (e.kind) {
      case "widgetPicker":
        return { at: "top", node: <WidgetPicker placement={zone} onPickWidget={onPickWidget} /> };
      case "zoneFrame":
        // A panel draws its own card (Surface): no frame background around it.
        return { at: "more", node: frameFields(!zone.panel) };
    }
  };

  const bound = (
    <BoundData
      zone={zone}
      config={config}
      data={data}
      selectedWidgetId={selectedWidgetId}
      updateProfile={updateProfile}
      onOpenPoint={onOpenPoint}
      onOpenExplorer={onOpenExplorer}
      picker={picker}
      onPicker={setPicker}
    />
  );

  const parts = (s: InspectorSection): SectionParts => {
    switch (s.special) {
      case "boundData":
      case "panelData":
        return {
          body: (
            <div className="space-y-3">
              {bound}
              <LinkRow
                note="Rename sensors and change the connection in"
                link="Data"
                onNavigate={() => inherit.navigateTo({ view: "data" })}
              />
            </div>
          ),
          plain: true,
        };
      case "blankPick":
        return { body: <WidgetPicker placement={zone} onPickWidget={onPickWidget} /> };
      case "zoneFrame":
        return { ...zoneFrame(true), body: frameFields(true) };
      case "touch":
        return {
          changed: Object.keys(zone.touch ?? {}).length,
          onReset: () => update(({ touch: _t, ...p }) => p),
          body: (
            <Suspense fallback={null}>
              <TouchRows
                touch={zone.touch}
                pages={config.profiles.find((p) => p.id === profile.id)?.pages ?? []}
                onChange={(touch, g) => update(({ touch: _t, ...p }) => (touch ? { ...p, touch } : p), `touch:${g}`)}
              />
            </Suspense>
          ),
        };
      case "keys":
        return {
          changed: zone.keys?.length ?? 0,
          body: (
            <Suspense fallback={null}>
              <KeysEditor
                keys={zone.keys}
                pages={config.profiles.find((p) => p.id === profile.id)?.pages ?? []}
                onChange={(keys, key) => update(({ keys: _k, ...p }) => (keys ? { ...p, keys } : p), key)}
              />
            </Suspense>
          ),
        };
      case undefined:
        break;
      default:
        return cardParts(cards.get(s.special) ?? []);
    }
    const placed = s.extras.map(extraNode);
    const at = (where: "top" | "bottom" | "more" | "actions") => {
      const nodes = placed.filter((p) => p.at === where).map((p, i) => <div key={i}>{p.node}</div>);
      return nodes.length > 0 ? nodes : undefined;
    };
    const frame = s.extras.some((e) => e.kind === "zoneFrame") ? zoneFrame(!zone.panel) : {};
    // A panel can be replaced by a widget too (Change).
    const top =
      zone.panel && s.id === "header"
        ? [<WidgetPicker key="picker" placement={zone} onPickWidget={onPickWidget} />, ...(at("top") ?? [])]
        : at("top");
    // The island's look lives in Alerts & Island: this card only decides what the widget sends.
    const island =
      s.id === "island" ? (
        <LinkRow note="How the island looks is set in" link="Alerts & Island" onNavigate={() => inherit.navigateTo({ view: "alerts", tab: "island" })} />
      ) : undefined;
    return { ...frame, top, bottom: island ? [...(at("bottom") ?? []), <div key="island-note">{island}</div>] : at("bottom"), more: at("more"), actions: at("actions") };
  };

  // The zone's place in the config, for the inheritance chips and Make this the theme.
  const profileId = profile.id;
  const pageId = profile.pageId ?? config.profiles.find((p) => p.id === profileId)?.pages[0]?.id ?? "";
  const scope = { level: "widget", profileId, pageId, zoneId: zone.id } as const;
  const askMakeTheme = (sections: readonly SectionId[], target: MakeThemePending["target"]) => {
    const found = makeThemeSections(config, scope, sections);
    if (found.length > 0) setMakeThemePending({ target, sections: found });
  };
  /** A section card's chip: the widget's inheritance of the theme sections it covers. */
  const inheritOf = (s: InspectorSection) => {
    const sections = chipSections(s);
    return sections.length === 0 || blank || place ? undefined : sectionInherit({ sections, title: s.title, scope, ctx: inherit, onMakeTheme: askMakeTheme, dot: true });
  };

  const present = (s: InspectorSection) =>
    s.special === undefined ||
    ["boundData", "panelData", "blankPick", "zoneFrame", "touch", "keys"].includes(s.special) ||
    (cards.get(s.special)?.length ?? 0) > 0;

  const gaugeNote = zone.module === CUSTOM_GAUGE_ID && onEditGauge && <GaugeNote key="gauge" zone={zone} onEdit={onEditGauge} />;
  const customSections = makeThemeSections(config, scope);
  const styleToolbar = (context.kind === "widget" || context.kind === "panel") && (
    <StyleToolbar
      key="style-toolbar"
      saved={stylePresets}
      hasStyle={Object.keys(style).length > 0}
      canMakeTheme={customSections.length > 0}
      onApply={applyStyle}
      onSave={(name) => onSavePreset(name, style)}
      matched={matchingStyle(stylePresets, style)}
      onUpdate={(id) => onUpdatePreset(id, style)}
      onMakeTheme={(target) => askMakeTheme(customSections, target)}
      askName={styleName}
    />
  );
  // an accent picked takes along the colours a variant the widget holds of its own derived from the old one
  const variantLooks = useVariantLooks();
  const knobs = (context.kind === "widget" || context.kind === "panel") && (
    <Suspense key="look-knobs" fallback={null}>
      <div className="pt-3">
        <WidgetLookKnobs
          values={values}
          appearance={appearance}
          onSet={(patch) => updateProfile((v) => withKnobOnView(v, new Set([zone.id]), variantLooks, patch, (p, pt) => withKnob(p, appearance, defs, pt)), `${zone.id}:knob:${Object.keys(patch).join()}`)}
          onClear={(keys) => update((p) => withKnobReset(p, appearance, defs, keys))}
        />
      </div>
    </Suspense>
  );
  // a widget package that reads a server of the user's: its connection, first on Content (connection-section.tsx)
  const connection = isPackageId(zone.module) && !zone.panel && (
    <Suspense key="connection" fallback={null}>
      <ConnectionSection
        pkg={zone.module}
        value={typeof zone.settings?.connection === "string" ? zone.settings.connection : undefined}
        onChange={(id) => update((p) => (id ? withSettings(p, { connection: id }) : withoutSettings(p, ["connection"])), "setting:connection")}
      />
    </Suspense>
  );
  // and its console and budget, on Data (console-section.tsx)
  const consoleSection = isPackageId(zone.module) && !zone.panel && (
    <Suspense key="console" fallback={null}>
      <ConsoleSection pkg={zone.module} />
    </Suspense>
  );
  const notes = (tab: Parameters<typeof inspectorNotes>[1]) => [
    tab === "show" || tab === undefined ? connection : null,
    tab === "data" ? consoleSection : null,
    tab === "style" ? knobs : null,
    tab === "style" ? styleToolbar : null,
    tab === "show" || tab === undefined ? gaugeNote : null,
    ...inspectorNotes(context, tab).map((n) => <InspectorNote key={n.kind}>{n.text}</InspectorNote>),
  ];

  const hasLabel = defs.some((d) => d.key === "label");
  const onName = zone.panel
    ? (name: string) => update((p) => withPanelField(p, "title", name), "panel:title")
    : hasLabel
      ? (name: string) => update((p) => withSettings(p, { label: name }), "setting:label")
      : undefined;
  const Icon = moduleIcon(zone.module);

  const typeName = blank ? "Blank space" : item ? "Panel item" : zone.panel ? "Panel" : (mod?.title ?? zone.module);
  const header = (
    <>
      <ZoneHeader
          icon={<Icon />}
          name={zone.panel ? zoneName(zone) : hasLabel ? String(zone.settings?.label ?? "") : zoneName(zone)}
          placeholder={mod?.title}
          onName={onName}
          meta={typeName}
          kind={blank || item ? undefined : `${zone.panel ? "Panel · " : ""}${zone.colSpan} × ${zone.rowSpan} · column ${zone.colStart}, row ${zone.rowStart}`}
          details={zoneMeta(zone, { dataPoints: data.usage.byZone.get(zone.id)?.length ?? 0, min: zoneMinSize(zone) })}
          visible={zone.visible}
          widget={selectedWidget && widgetName(selectedWidget, catalog)}
          onZoneCrumb={() => onSelectWidget(null)}
          onWidgetCrumb={onShowWidget}
          onToggleVisible={onToggleVisible}
          onDuplicate={onDuplicate}
          onRemove={onRemove}
          onHelp={onHelp}
          onChangeWidget={onPickWidget}
        />
    </>
  );
  // a recipe past its Largest (B28, D5): said here, never clamped
  const largest = pastLargest(zone);
  const placeCell = { col: zone.colStart, row: zone.rowStart, cols: zone.colSpan, rows: zone.rowSpan };
  // A panel item keeps its Place row under the header (the panel's cells); a grid widget's is a section at the bottom of Content.
  const placeRow =
    place ??
    (item ? (
      <>
        <PlaceRow cell={placeCell} onCells={(patch) => onZoneBox(patch)} />
        {largest && (
          <p role="status" data-past-largest="" className="border-b border-ui-subtle px-4 py-2 text-micro leading-snug text-ui-warn">
            Past the largest size this widget is made for ({largest.cols}×{largest.rows}): it may look stretched or sparse
          </p>
        )}
      </>
    ) : undefined);
  const sizeSection = !place && !item ? <SizePositionSection cell={placeCell} onCells={(patch) => onZoneBox(patch)} largest={largest ?? undefined} /> : undefined;
  // The widget's views: tiles in place of the view select, which stays for the phone sheet's tools.
  const presetMod = !item && mod ? mod : undefined;
  const viewKey = presetMod && viewsOf(presetMod).length > 1 ? viewKeyOf(presetMod) : undefined;
  const presets = presetMod && (
    <Suspense fallback={null}>
      <PresetRow
        mod={presetMod}
        builtin={builtinPresets(ALL_MODULES.find((m) => m.id === presetMod.id) ?? presetMod, builtinMap)}
        saved={widgetPresetsOf(config.widgetPresets, presetMod.id)}
        settings={zone.settings}
        onPick={(patch, clear, size) => {
          update((p) => withoutSettings(customised(withSettings(p, patch), appearance, defs, Object.keys(patch)), clear), `preset:${presetMod.id}`);
          if (size && onZoneBox({ cols: size[0], rows: size[1] }) === false) toast("Not enough room for the preset's size");
        }}
        size={[zone.colSpan, zone.rowSpan]}
        onSave={onSaveWidgetPreset}
        onRename={onRenameWidgetPreset}
        onDelete={onDeleteWidgetPreset}
        onSaveStyle={
          Object.keys(style).length > 0
            ? () => {
                setInspectorTab(context.kind, "style");
                setStyleName((n) => n + 1);
              }
            : undefined
        }
      />
    </Suspense>
  );

  if (item)
    return (
      <ItemInspector
        zone={zone}
        widget={item}
        appearance={appearance}
        header={header}
        place={placeRow}
        bound={bound}
        update={update}
        onChangeKind={(kind) => update((p) => ({ ...p, panel: { ...p.panel!, widgets: p.panel!.widgets.map((w) => (w.id === item.id ? convertKind(w, kind) : w)) } }))}
        onOpenExplorer={onOpenExplorer}
        onEditLock={(section) => inherit.navigateTo({ view: "theme", themeScope: { kind: "profile" }, profileId, section })}
        query={query}
        onQuery={onQuery}
        jumpTo={jumpTo}
        identity={{
          icon: <Icon />,
          name: widgetName(item, catalog),
          meta: () => "Panel item",
          hidden: !item.visible,
          onToggleVisible,
        }}
      />
    );

  return (
    <>
    <InspectorView
      context={context}
      contextKey={context.kind}
      header={header}
      fields={fields}
      visible={(def) => isVisible(def, effective) && (def.key !== viewKey || chromeMode === "sheet")}
      present={present}
      parts={parts}
      notes={notes}
      inherit={inheritOf}
      query={query}
      onQuery={onQuery}
      jumpTo={jumpTo}
      identity={{
        icon: <Icon />,
        name: zoneName(zone),
        meta: () => typeName,
        hidden: !zone.visible,
        onToggleVisible,
      }}
      quickKeys={blank ? [] : pinned}
      place={
        <>
          {placeRow}
          {presets}
        </>
      }
      contentEnd={sizeSection}
      underline
      searchLabel="Search this widget's settings"
    />
    <MakeThemeDialog
      pending={makeThemePending}
      screenName={profile.name}
      pageName={config.profiles.find((p) => p.id === profileId)?.pages.find((pg) => pg.id === pageId)?.name ?? "this page"}
      onConfirm={(p) => inherit.setConfig((c) => makeTheme(c, scope, p.target, p.sections))}
      onClose={() => setMakeThemePending(null)}
    />
    </>
  );
}
