/**
 * What an item's detail, ⋯ menu, right-click menu and double-click do, by kind: the primary action (Set as background,
 * Open in editor, Edit profile, Add to screen, …) and the secondary ones (Add to canvas, Duplicate, Optimize, Export…).
 * The page hands over what they act on; nothing here holds state.
 */
import { Copy, Download, FolderInput, Gauge, ImageDown, MonitorPlay, Plus, Type, Wallpaper } from "lucide-react";
import type { ShowToast } from "@/components/ui/toast";
import { formatBytes } from "@/lib/assets";
import type { LibraryItem } from "@/lib/library";
import { isComponent } from "@/lib/my-library/component-meta";
import { isBuiltinItem } from "@/lib/my-library/config-items";
import { isConfigItem, type CollectionId } from "@/lib/my-library/model";
import { downloadSpec } from "@/components/gauges/gauge-files";
import { gaugeDataOf } from "@/lib/gauge-studio/model";
import { instantiate as instantiateScreen } from "@/lib/screen-templates/instantiate";
import type { NewScreen } from "@/components/templates/new-page";
import type { Template } from "@/lib/infopanel/templates/kit";
import type { DataApiValue } from "@/lib/infopanel/sensors";
import type { ScreenTemplate } from "@/lib/screen-templates/kit";
import { addToProfile, dataOf, setAsBackground, type StudioBridge } from "./library-actions";
import type { DetailAction } from "./library-detail";
import { addComponentZone } from "./library-drop";
import { optimiseItem } from "./optimise";
import { isPresetItem, presetPrimary, presetSecondary, type PresetContext } from "./preset-actions";
import type { MyLibrary } from "./use-my-library";

export interface ItemActionsContext {
  bridge: StudioBridge;
  lib: MyLibrary;
  toast: ShowToast;
  sensors: unknown;
  presetCtx: PresetContext;
  /** Show a collection (a font's "Show font"). */
  pickCollection: (id: CollectionId) => void;
  select: (id: string) => void;
  /** A built-in or saved panel's copy, saved to the config. */
  duplicateConfigPanel: (item: LibraryItem) => void;
  onOpenGauge: (itemId: string) => void;
  onEditCanvas: (item: LibraryItem) => void;
  onNewScreen: (templateId: string, variant: string) => void;
  onNewProfile: (templateId: string, variant: string) => void;
  onAddScreen: (made: NewScreen) => void;
  onExportCanvas: (item: LibraryItem) => void;
  onImport: (source: { canvasId: string }, dest: "new" | "zone") => void;
}

export function primaryOf(item: LibraryItem, c: ItemActionsContext): DetailAction | null {
  switch (item.kind) {
    case "image":
    case "video":
      return { label: "Set as background", icon: Wallpaper, run: () => setAsBackground(c.bridge, item) };
    case "gauge":
      return { label: "Open in editor", icon: Gauge, run: () => c.onOpenGauge(item.id) };
    case "canvas":
      return isComponent(item)
        ? { label: "Place on this page", icon: Plus, run: () => void addComponentZone(c.bridge, item) }
        : { label: "Edit profile", icon: MonitorPlay, run: () => c.onEditCanvas(item) };
    case "style":
    case "wpreset":
      return presetPrimary(item, c.presetCtx);
    case "template": {
      const t = item.data as ScreenTemplate;
      return { label: "New screen from this", icon: MonitorPlay, run: () => c.onNewScreen(t.id, t.variants?.[0]?.id ?? ""), title: "Opens the New screen page on this template" };
    }
    case "panel":
      return { label: "Add to screen", icon: Plus, run: () => void addToProfile(c.bridge, item) };
    case "font":
      return isBuiltinItem(item) ? null : { label: "Show font", icon: Type, run: () => c.pickCollection("fonts") };
    case "ptemplate": {
      const t = item.data as Template;
      return { label: "New InfoPanel profile from this", icon: MonitorPlay, run: () => c.onNewProfile(t.id, t.variants[0]?.id ?? ""), title: "Opens the New page on this template" };
    }
    case "svg":
      return { label: "Add to canvas", icon: Plus, run: () => void addToProfile(c.bridge, item) };
    default:
      return null;
  }
}

export function secondaryOf(item: LibraryItem, c: ItemActionsContext): DetailAction[] {
  const { bridge, lib, toast } = c;
  if (isPresetItem(item)) return presetSecondary(item, c.presetCtx);
  // There is no store of your own templates: a screen template's copy is a new screen in Screens.
  if (item.kind === "template") {
    const t = item.data as ScreenTemplate;
    return [
      {
        label: "Duplicate",
        icon: Copy,
        title: "Adds a new screen made from this template to Screens. The template itself stays as it is.",
        run: () => c.onAddScreen(instantiateScreen(t, { name: `${t.name} copy`, width: t.size.width, height: t.size.height, variant: t.variants?.[0]?.id, sensors: c.sensors as Record<string, DataApiValue> })),
      },
    ];
  }
  if (isBuiltinItem(item) && (item.kind === "ptemplate" || item.kind === "font")) return [];
  if (item.kind === "panel" && isConfigItem(item)) return [{ label: "Duplicate", icon: Copy, run: () => c.duplicateConfigPanel(item), title: "A saved copy to change" }];
  const out: DetailAction[] = [];
  if (item.kind === "image") out.push({ label: "Add to canvas", icon: Plus, run: () => void addToProfile(bridge, item) });
  if (item.kind === "video") out.push({ label: "Add to canvas", icon: Plus, run: () => {}, disabled: true, title: "A video plays as the background, or in a canvas zone (drag it into the canvas editor)" });
  out.push({
    label: "Duplicate",
    icon: Copy,
    run: () =>
      void lib.duplicate(item).then(
        (copy) => copy && c.select(copy.id),
        (e: Error) => toast(`Not duplicated: ${e.message}`),
      ),
    title: "Duplicate as variant: an independent copy to change",
  });
  if (item.kind === "image" && !["svg", "gif"].includes(String((item.meta as { type?: string }).type)))
    out.push({
      label: "Optimize",
      icon: ImageDown,
      run: () =>
        void optimiseItem(item).then(
          (r) => {
            if (!r) return toast("Already as small as it gets: kept as is");
            void lib.update(item, { files: [r.id], meta: { ...item.meta, ...r.meta } }).then(() => toast(`Optimized: saved ${formatBytes(r.saved)}`));
          },
          (e: Error) => toast(`Not optimized: ${e.message}`),
        ),
    });
  if (item.kind === "gauge")
    out.push({
      label: "Export .gauge.json",
      icon: Download,
      run: () =>
        void dataOf(item).then(
          (raw) => {
            const spec = gaugeDataOf(raw)?.vector;
            if (spec) downloadSpec(item.name, spec);
            else toast("An image sequence has no spec to export");
          },
          (e: Error) => toast(`Not exported: ${e.message}`),
        ),
    });
  if (item.kind === "canvas") {
    out.push({ label: "Export…", icon: Download, run: () => c.onExportCanvas(item) });
    if (!isComponent(item)) out.push({ label: "Add to this page…", icon: FolderInput, run: () => c.onImport({ canvasId: item.id }, "zone") });
  }
  return out;
}
