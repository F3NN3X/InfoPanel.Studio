import type { MonitorProfile, Placement, Widget } from "@/lib/layout";
import { canvasCommands, type CanvasCommandState, type CanvasOp } from "./canvas-commands";
import { allSections, type InspectorContext } from "./inspector-model";
import type { NavTarget } from "./studio-nav";
import { placementTitle } from "./studio-modules";
import { KEYS } from "./use-studio-shortcuts";
import { widgetName } from "./widget-kinds";
import { sortZones } from "./zone-geometry";
import type { ArrangeOp } from "./zone-arrange";

/** What a command palette entry does (the studio carries it out). */
export type CommandAction =
  | { type: "toggle-preview" }
  | { type: "refresh-preview" }
  | { type: "add-module"; id: string }
  | { type: "add-preset"; id: string }
  | { type: "profile"; id: string }
  | { type: "drawer"; drawer: Drawer }
  | { type: "alert-new" }
  | { type: "alerts-mute" }
  | { type: "alerts-toggle" }
  | { type: "live" }
  | { type: "data-api" }
  | { type: "help" }
  | { type: "toggle-grid" }
  | { type: "toggle-dock" }
  | { type: "toggle-advanced" }
  | { type: "zoom-fit" }
  | { type: "zoom-selection" }
  | { type: "zoom-in" }
  | { type: "zoom-out" }
  | { type: "save" }
  | { type: "export" }
  | { type: "import"; prefer?: "canvas-zone" }
  | { type: "copy-kiosk-link" }
  /** Screens' ⋯ menu: the app always opens this screen; move it in the list by `by` places. */
  | { type: "screen-always-open"; id: string }
  | { type: "screen-move"; id: string; by: -1 | 1 }
  /** Open the drawer of the screen being edited, at a section. */
  | { type: "screen-settings"; section?: string }
  | { type: "new-infopanel" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "shortcuts" }
  | { type: "select"; id: string }
  | { type: "select-all" }
  | { type: "duplicate" }
  | { type: "toggle-visible" }
  | { type: "remove" }
  | { type: "pick-widget" }
  | { type: "save-panel-preset" }
  | { type: "select-widget"; id: string }
  | { type: "widget-remove" }
  | { type: "widget-duplicate" }
  | { type: "widget-copy" }
  | { type: "widget-paste" }
  | { type: "widget-move"; delta: -1 | 1 }
  | { type: "goto-card"; id: string }
  /** A link's home: a view with its tab and section (Settings, Data). */
  | { type: "navigate"; target: NavTarget }
  | { type: "follow-all" }
  | { type: "toggle-enforce" }
  | { type: "apply-appearance"; id: string; keepBackground: boolean }
  | { type: "apply-appearance-all"; id: string }
  /** A built-in theme or imported pack from the favourites (a saved theme has `apply-appearance`). */
  | { type: "apply-favourite"; id: string }
  | { type: "toggle-favourite"; id: string }
  | { type: "goto-setting"; section: string; key?: string }
  /** A theme editor row: Studio › Theme at its current scope, that section and row. */
  | { type: "goto-theme-setting"; section: string; key: string }
  | { type: "use-global" }
  | { type: "edit-style" }
  | { type: "bind-data" }
  /** Theme, as the rail opens it, at a card (Background, Typography) or the first. */
  | { type: "open-theme"; section?: string }
  | { type: "copy-style" }
  | { type: "paste-style" }
  | { type: "arrange"; op: ArrangeOp }
  | { type: "follow-global" }
  | { type: "deselect" }
  | { type: "resize-step"; cols: number; rows: number }
  | { type: "sample-layout" }
  | { type: "page-go"; id: string }
  | { type: "page-next" }
  | { type: "page-prev" }
  | { type: "page-add" }
  | { type: "page-duplicate" }
  | { type: "page-delete" }
  | { type: "page-rename" }
  | { type: "move-to-page"; id: string }
  /** A canvas control that sits in a menu or on a bar (Rename screen, Preview, snap, All pages…). */
  | { type: "canvas"; op: CanvasOp };

export interface Command {
  id: string;
  label: string;
  group: string;
  /** Shortcut or location shown on the right. */
  hint?: string;
  action: CommandAction;
}

export interface CommandState {
  /** Widgets, layout starters, panel presets and saved panels the Add drawer offers. */
  insertables: { kind: "module" | "panel"; id: string; title: string }[];
  profiles: Pick<MonitorProfile, "id" | "name" | "width" | "height">[];
  /** The pages of the profile being edited, and the one on the canvas. */
  pages: { id: string; name: string }[];
  currentPage: string;
  placements: Placement[];
  /** The primary selected zone. */
  selected: Placement | null;
  /** Every selected zone, the primary last (default: just `selected`). */
  selection?: Placement[];
  /**
   * What the inspector shows now (a widget, a panel, the Dashboard), for the
   * "Go to setting" entries; null when it has no sections (several zones, a blank zone).
   */
  context: InspectorContext | null;
  /** The selected panel widget (in `selected.panel`). */
  widget: Widget | null;
  /** A widget has been copied (Paste after is offered). */
  canPasteWidget: boolean;
  canUndo: boolean;
  canRedo: boolean;
  showGrid: boolean;
  /** Every section of the profile theme is locked (the palette's lock-all). */
  enforced: boolean;
  /** The saved themes (applied at the level Theme is set to). */
  appearancePresets: { id: string; name: string }[];
  /** That level's name, the themes' hint (This screen when unset). */
  themeLevel?: string;
  /** The favourite themes that name a theme, in order, and the theme that level wears. */
  favourites?: { id: string; name: string; saved: boolean }[];
  appliedTheme?: { id: string; name: string; favourite: boolean };
  /** What the canvas entries (Rename screen, snap, Page / Pinned…) depend on; unset outside Edit. */
  canvas?: CanvasCommandState;
}

/** The Design left panel's two tabs. */
export type Drawer = "add" | "layers";

/** One entry per destination (SPEC §13): the views, the tabs of Alerts & Island, and the Settings window's pages. */
const DESTINATIONS: { id: string; label: string; target: NavTarget; hint?: string }[] = [
  { id: "design", label: "Edit", target: { view: "design" }, hint: "the canvas: screens and InfoPanel profiles" },
  { id: "library", label: "Library", target: { view: "library" }, hint: "your files, styles, panels, gauges, fonts, profiles" },
  { id: "marketplace", label: "Marketplace", target: { view: "marketplace" }, hint: "widgets and themes from Themely, updates, test a local package" },
  { id: "library:yours", label: "Library › All yours", target: { view: "library", tab: "yours" }, hint: "everything but the built-ins" },
  { id: "library:backups", label: "Library › Screen backups", target: { view: "library", tab: "backups" }, hint: "profiles kept before an update" },
  { id: "library:cleanup", label: "Library › Clean up", target: { view: "library", libraryAction: "cleanup" }, hint: "not used, large files, duplicates, older versions" },
  { id: "library:remove-unused", label: "Library › Remove unused files…", target: { view: "library", libraryAction: "remove-unused" }, hint: "images, videos and SVGs no screen uses" },
  { id: "library:update-older", label: "Library › Update all older versions", target: { view: "library", libraryAction: "update-older" }, hint: "a backup of each is kept" },
  { id: "library:select", label: "Library › Select mode", target: { view: "library", libraryAction: "select" }, hint: "tick cards to delete them together" },
  { id: "widgets", label: "Widgets", target: { view: "widgets" }, hint: "your recipe widgets, imports and the builder" },
  { id: "widgets:import", label: "Widgets › Import a widget package…", target: { view: "widgets", tab: "widgets", widgetsAction: "import-widget" }, hint: "a .zip from a file" },
  { id: "gauges", label: "Gauges", target: { view: "gauges" }, hint: "Widgets › Gauges: build and edit gauges" },
  { id: "gauges:import", label: "Widgets › Import a gauge…", target: { view: "gauges", widgetsAction: "import-gauge" }, hint: "a .gauge.json or a frames .zip" },
  { id: "gauges:older", label: "Gauges › Older versions", target: { view: "gauges", widgetsAction: "older-versions" }, hint: "the copies kept before an update; open or duplicate one" },
  { id: "gauges:where", label: "Gauges › View where they are", target: { view: "gauges", widgetsAction: "where" }, hint: "every gauge and ring on your screens" },
  { id: "infopanel", label: "InfoPanel profiles", target: { view: "infopanel" }, hint: "Screens, filtered to InfoPanel" },
  { id: "data", label: "Data sources", target: { view: "data" }, hint: "sources, points, display names" },
  { id: "alerts", label: "Alerts & Island", target: { view: "alerts" } },
  { id: "alerts:rules", label: "Alerts & Island › Alerts", target: { view: "alerts", tab: "rules" } },
  { id: "alerts:island", label: "Alerts & Island › Island", target: { view: "alerts", tab: "island" }, hint: "Dynamic Island" },
  { id: "alerts:defaults", label: "Alerts & Island › Alert defaults", target: { view: "alerts", tab: "defaults" } },
  { id: "alerts:history", label: "Alerts & Island › History", target: { view: "alerts", tab: "history" } },
  { id: "settings:window", label: "Settings", target: { view: "settings" }, hint: KEYS.settings },
  { id: "settings:studio", label: "Settings › Studio", target: { view: "settings", tab: "studio" }, hint: "editor preferences" },
  { id: "settings:left-width", label: "Left panel width", target: { view: "settings", tab: "studio", section: "panels" }, hint: "Settings › Studio › Panels" },
  { id: "settings:add-density", label: "Widget list density", target: { view: "settings", tab: "studio", section: "panels" }, hint: "Settings › Studio › Panels" },
  { id: "settings:add-preview", label: "Preview on hover", target: { view: "settings", tab: "studio", section: "panels" }, hint: "Settings › Studio › Panels" },
  { id: "settings:app", label: "Settings › App", target: { view: "settings", tab: "app" }, hint: "startup, server and updates" },
];

function generalCommands(s: CommandState): Command[] {
  const general = (id: string, label: string, action: CommandAction, hint?: string): Command => ({
    id,
    label,
    group: "General",
    hint,
    action,
  });
  return [
    general("save", "Save", { type: "save" }, KEYS.save),
    ...(s.canUndo ? [general("undo", "Undo", { type: "undo" }, KEYS.undo)] : []),
    ...(s.canRedo ? [general("redo", "Redo", { type: "redo" }, KEYS.redo)] : []),
    general("export", "Export & back up…", { type: "export" }),
    general("import", "Import…", { type: "import" }),
    general("import-infopanel", "Import .infopanel…", { type: "import", prefer: "canvas-zone" }, "an InfoPanel profile; it opens in Edit"),
    general("add-display", "Add display: copy the kiosk link", { type: "copy-kiosk-link" }, "open it on another screen"),
    general("new-infopanel", "New InfoPanel profile…", { type: "new-infopanel" }, "blank or from a template"),
    general("shortcuts", "Keyboard shortcuts", { type: "shortcuts" }, KEYS.cheatsheet),
    general("live", "Open Live", { type: "live" }, "kiosk control"),
    general("preview:toggle", "Freeze the preview data / go live", { type: "toggle-preview" }, "this session, F"),
    general("preview:refresh", "Refresh the frozen snapshot", { type: "refresh-preview" }, "Shift+F"),
    general("manage-screens", "Manage screens…", { type: "navigate", target: { view: "screens" } }),
    general("screen-settings", "Screen settings…", { type: "screen-settings" }, "size, pages, grid, performance of this screen"),
    general("screen-settings:performance", "Screen settings › Performance", { type: "screen-settings", section: "performance" }, "frame-rate cap, animations"),
    general("screen-settings:advanced", "Screen settings › Advanced", { type: "screen-settings", section: "advanced" }, "switch with the app, blur, glow, pixel shift, idle dim, effects"),
    general("drawer:add", "Edit › Add", { type: "drawer", drawer: "add" }),
    general("drawer:layers", "Edit › Layers", { type: "drawer", drawer: "layers" }),
    ...DESTINATIONS.map(({ id, label, target, hint }) => general(`go:${id}`, label, { type: "navigate", target }, hint)),
    general("help", "Help", { type: "help" }, "F1"),
    general("alert-new", "New alert rule", { type: "alert-new" }),
    general("alerts-mute", "Mute alerts for 1 h", { type: "alerts-mute" }, "or unmute them"),
    general("alerts-toggle", "Alerts on / off", { type: "alerts-toggle" }, "the master switch"),
    general("theme", "Theme", { type: "open-theme" }, "Theme gallery, colors, saved themes, look, skins, locks"),
    general("background", "Theme › Background", { type: "open-theme", section: "background" }),
    general("font", "Theme › Font", { type: "open-theme", section: "font" }, "page font, typography"),
    general("text", "Theme › Text", { type: "open-theme", section: "type" }, "type, weight, glow"),
    general(
      "settings",
      "Settings › Dashboard",
      { type: "navigate", target: { view: "settings", tab: "dashboard" } },
      "performance, clock, locale, cursor, page dots"
    ),
    general("connection", "Data › Connection", { type: "data-api" }, "Data API URL"),
    general("browse-themes", "Browse themes", { type: "open-theme", section: "browse" }, "theme gallery, packs, styles"),
    general("import-pack", "Theme: Import a pack", { type: "open-theme", section: "import" }, "folder, zip"),
    general("save-theme-new", "Theme: Save as new theme", { type: "open-theme", section: "save-new" }),
    general("update-theme", "Theme: Update the saved theme", { type: "open-theme", section: "update" }, "a saved theme with changes"),
    general("apply-theme-screens", "Theme: Apply to other screens", { type: "open-theme", section: "apply-screens" }),
    general("browse-favourites", "Browse themes: favourites", { type: "open-theme", section: "favourites" }),
    ...(s.appliedTheme
      ? [
          general(
            "favourite-applied",
            s.appliedTheme.favourite ? `Remove ${s.appliedTheme.name} from favourites` : "Favourite this theme",
            { type: "toggle-favourite", id: s.appliedTheme.id },
            s.appliedTheme.favourite ? undefined : s.appliedTheme.name
          ),
        ]
      : []),
    general("follow-all", "Make all widgets follow the theme", { type: "follow-all" }, "this screen"),
    general(
      "toggle-enforce",
      s.enforced ? "Unlock every theme section" : "Lock every theme section",
      { type: "toggle-enforce" }
    ),
    general("grid", s.showGrid ? "Hide grid" : "Show grid", { type: "toggle-grid" }),
    general("toggle-dock", "Toggle inspector", { type: "toggle-dock" }, KEYS.dock),
    general("toggle-advanced", "Toggle advanced settings", { type: "toggle-advanced" }),
    general("zoom-fit","Zoom to fit", { type: "zoom-fit" }, KEYS.fit),
    general("zoom-in", "Zoom in", { type: "zoom-in" }, KEYS.zoomIn),
    general("zoom-out", "Zoom out", { type: "zoom-out" }, KEYS.zoomOut),
    ...(s.placements.length > 0
      ? [general("select-all", "Select all widgets", { type: "select-all" }, KEYS.selectAll)]
      : []),
  ];
}

/** Go to a page, and add / rename / duplicate / delete the current one. */
function pageCommands(s: CommandState): Command[] {
  const page = (id: string, label: string, action: CommandAction, hint?: string): Command => ({
    id: `page:${id}`,
    label,
    group: "Pages",
    hint,
    action,
  });
  return [
    ...s.pages.map((p) =>
      page(`go:${p.id}`, `Go to page: ${p.name}`, { type: "page-go", id: p.id }, p.id === s.currentPage ? "current" : undefined)
    ),
    page("add", "Add page", { type: "page-add" }),
    ...(s.pages.length > 1
      ? [
          page("next", "Next page", { type: "page-next" }, KEYS.nextPage),
          page("prev", "Previous page", { type: "page-prev" }, KEYS.prevPage),
        ]
      : []),
    page("duplicate", "Duplicate page", { type: "page-duplicate" }),
    page("rename", "Rename page", { type: "page-rename" }),
    ...(s.pages.length > 1 ? [page("delete", "Delete page", { type: "page-delete" })] : []),
  ];
}

/** Hide, duplicate, remove, align and distribute for several selected zones at once. */
function selectionCommands(selection: Placement[]): Command[] {
  const n = selection.length;
  const zone = (id: string, label: string, action: CommandAction, hint?: string): Command => ({
    id: `zone:${id}`,
    label,
    group: "Selected widgets",
    hint,
    action,
  });
  return [
    zone("duplicate", `Duplicate ${n} widgets`, { type: "duplicate" }, KEYS.duplicate),
    zone(
      "visible",
      `${selection.some((p) => p.visible) ? "Hide" : "Show"} ${n} widgets`,
      { type: "toggle-visible" },
      KEYS.hide
    ),
    zone("remove", `Remove ${n} widgets`, { type: "remove" }, KEYS.remove),
    zone("align-left", "Align left", { type: "arrange", op: "align-left" }, KEYS.alignLeft),
    zone("align-right", "Align right", { type: "arrange", op: "align-right" }, KEYS.alignRight),
    zone("align-top", "Align top", { type: "arrange", op: "align-top" }, KEYS.alignTop),
    zone("align-bottom", "Align bottom", { type: "arrange", op: "align-bottom" }, KEYS.alignBottom),
    zone("match-width", "Match width of the primary widget", { type: "arrange", op: "match-width" }),
    zone("match-height", "Match height of the primary widget", { type: "arrange", op: "match-height" }),
    ...(n >= 3
      ? [
          zone("distribute-h", "Distribute horizontally", { type: "arrange", op: "distribute-h" }, KEYS.distributeH),
          zone("distribute-v", "Distribute vertically", { type: "arrange", op: "distribute-v" }, KEYS.distributeV),
        ]
      : []),
  ];
}

/** Copy / paste the look and follow the global style, for the selected zone(s). */
function styleCommands(): Command[] {
  const style = (id: string, label: string, action: CommandAction, hint?: string): Command => ({
    id: `style:${id}`,
    label,
    group: "Widget style",
    hint,
    action,
  });
  return [
    style("copy", "Copy style", { type: "copy-style" }, KEYS.copyStyle),
    style("paste", "Paste style", { type: "paste-style" }, KEYS.pasteStyle),
    style("follow", "Make it follow", { type: "follow-global" }),
    style("global-profile", "Make this the theme for this screen", { type: "use-global" }),
  ];
}

/**
 * `widgetKeys`: Ctrl+D / Del act on the selected widget, so the zone's show no key. The "Go to" commands are listed
 * only when the inspector has that section (a widget with no header has no Header section).
 */
function selectedCommands(selected: Placement, widgetKeys: boolean, context: InspectorContext | null): Command[] {
  const has = new Set(context ? allSections(context).map((s) => s.id) : ["header", "colors"]);
  const zone = (id: string, label: string, action: CommandAction, hint?: string): Command => ({
    id: `zone:${id}`,
    label,
    group: "Selected widget",
    hint,
    action,
  });
  return [
    zone("pick", "Pick widget…", { type: "pick-widget" }),
    ...(selected.panel ? [zone("save-preset", "Save as Panel", { type: "save-panel-preset" })] : []),
    zone("duplicate", "Duplicate widget", { type: "duplicate" }, widgetKeys ? undefined : KEYS.duplicate),
    zone(
      "visible",
      selected.visible ? "Hide widget" : "Show widget",
      { type: "toggle-visible" },
      KEYS.hide
    ),
    zone("remove", "Remove widget", { type: "remove" }, widgetKeys ? undefined : KEYS.remove),
    ...(has.has("header") ? [zone("card:header", "Go to Header settings", { type: "goto-card", id: "header" })] : []),
    ...(has.has("colors") ? [zone("card:colors", "Go to Colors (style)", { type: "goto-card", id: "colors" })] : []),
  ];
}

/**
 * "Go to setting: …" for every setting of the inspector's current context,
 * and "Go to section: …" for a section that is custom UI only (the Dashboard's
 * cards, a panel's layout): each jumps to its tab and section.
 */
function settingCommands(context: InspectorContext, group: string): Command[] {
  return allSections(context).flatMap((s): Command[] => [
    ...s.settings.map(
      (def): Command => ({
        id: `setting:${s.id}:${def.key}`,
        label: `Go to setting: ${def.label}`,
        group,
        hint: s.title,
        action: { type: "goto-setting", section: s.id, key: def.key },
      })
    ),
    ...(s.settings.length === 0 && s.special
      ? [
          {
            id: `section:${s.id}`,
            label: `Go to section: ${s.title}`,
            group,
            hint: "Inspector",
            action: { type: "goto-setting", section: s.id } as const,
          },
        ]
      : []),
  ]);
}

/** "Go to setting: …" for every theme editor row (the theme's look, units, thresholds and motion). */
function themeSettingCommands(): Command[] {
  return allSections({ kind: "theme", scope: "profile" }).flatMap((s) =>
    s.settings.map(
      (def): Command => ({
        id: `theme-setting:${s.id}:${def.key}`,
        label: def.label,
        group: "Theme",
        hint: `Theme › ${s.title}`,
        action: { type: "goto-theme-setting", section: s.id, key: def.key },
      })
    )
  );
}

/** The selected panel widget's actions (Move only where it can go). */
function widgetCommands(widgets: Widget[], widget: Widget, canPaste: boolean): Command[] {
  const cmd = (id: string, label: string, action: CommandAction, hint?: string): Command => ({
    id: `widget:${id}`,
    label,
    group: "Selected widget",
    hint,
    action,
  });
  const i = widgets.findIndex((w) => w.id === widget.id);
  return [
    cmd("duplicate", "Duplicate widget", { type: "widget-duplicate" }, KEYS.duplicate),
    cmd("copy", "Copy widget", { type: "widget-copy" }, KEYS.copy),
    ...(canPaste ? [cmd("paste", "Paste widget after", { type: "widget-paste" }, KEYS.paste)] : []),
    ...(i > 0 ? [cmd("up", "Move widget earlier", { type: "widget-move", delta: -1 }, "Alt+↑")] : []),
    ...(i >= 0 && i < widgets.length - 1
      ? [cmd("down", "Move widget later", { type: "widget-move", delta: 1 }, "Alt+↓")]
      : []),
    cmd("remove", "Remove widget", { type: "widget-remove" }, KEYS.remove),
  ];
}

/** "Select widget: …" for each widget of the selected panel. */
function selectWidgetCommands(widgets: Widget[]): Command[] {
  return widgets.map(
    (w, i): Command => ({
      id: `select-widget:${w.id}`,
      label: `Select widget: ${widgetName(w)}`,
      group: "Widgets",
      hint: `#${i + 1}${w.visible ? "" : " · hidden"}`,
      action: { type: "select-widget", id: w.id },
    })
  );
}

/**
 * Every command available in the studio's current state. Each one maps
 * to a control that is also reachable with the mouse.
 */
export function buildCommands(s: CommandState): Command[] {
  const widgets = s.selected?.panel?.widgets ?? [];
  return [
    ...(s.widget ? widgetCommands(widgets, s.widget, s.canPasteWidget) : []),
    ...((s.selection?.length ?? 0) > 1
      ? selectionCommands(s.selection!)
      : s.selected
        ? selectedCommands(s.selected, s.widget !== null, s.context)
        : []),
    ...(s.context ? settingCommands(s.context, s.selected ? "Selected widget" : "Dashboard") : []),
    ...themeSettingCommands(),
    ...(s.selected ? styleCommands() : []),
    ...selectWidgetCommands(widgets),
    ...generalCommands(s),
    ...pageCommands(s),
    ...(s.canvas ? canvasCommands(s.canvas) : []),
    ...s.appearancePresets.flatMap((p): Command[] => [
      { id: `appearance:${p.id}`, label: `Apply theme: ${p.name}`, group: "Themes", hint: s.themeLevel ?? "This screen", action: { type: "apply-appearance", id: p.id, keepBackground: false } },
      {
        id: `appearance-keep-bg:${p.id}`,
        label: `Apply theme, keep background: ${p.name}`,
        group: "Themes",
        hint: s.themeLevel ?? "This screen",
        action: { type: "apply-appearance", id: p.id, keepBackground: true },
      },
      { id: `appearance-all:${p.id}`, label: `Apply theme to all screens: ${p.name}`, group: "Themes", action: { type: "apply-appearance-all", id: p.id } },
    ]),
    ...(s.favourites ?? [])
      .filter((f) => !f.saved)
      .map((f): Command => ({ id: `favourite:${f.id}`, label: `Apply theme: ${f.name}`, group: "Themes", hint: s.themeLevel ?? "This screen", action: { type: "apply-favourite", id: f.id } })),
    ...s.insertables.map(
      (item): Command => ({
        id: `add:${item.kind}:${item.id}`,
        label: `${item.kind === "panel" ? "Add panel" : "Add widget"}: ${item.title}`,
        group: "Add",
        action:
          item.kind === "panel"
            ? { type: "add-preset", id: item.id }
            : { type: "add-module", id: item.id },
      })
    ),
    {
      id: "profile:auto",
      label: "When the app opens: best fit for the window",
      group: "Screens",
      action: { type: "profile", id: "auto" },
    },
    ...s.profiles.map(
      (p): Command => ({
        id: `profile:${p.id}`,
        label: `Edit screen: ${p.name}`,
        group: "Screens",
        hint: `${p.width}×${p.height}`,
        action: { type: "profile", id: p.id },
      })
    ),
    ...s.profiles.flatMap((p, i): Command[] => [
      { id: `always-open:${p.id}`, label: `Always open screen: ${p.name}`, group: "Screens", action: { type: "screen-always-open", id: p.id } },
      ...(i > 0 ? [{ id: `screen-earlier:${p.id}`, label: `Move screen earlier: ${p.name}`, group: "Screens", action: { type: "screen-move", id: p.id, by: -1 } } satisfies Command] : []),
      ...(i < s.profiles.length - 1 ? [{ id: `screen-later:${p.id}`, label: `Move screen later: ${p.name}`, group: "Screens", action: { type: "screen-move", id: p.id, by: 1 } } satisfies Command] : []),
    ]),
    ...sortZones(s.placements).map(
      (p): Command => ({
        id: `select:${p.id}`,
        label: `Select widget: ${placementTitle(p)}`,
        group: "Widgets",
        hint: `C${p.colStart} · R${p.rowStart}`,
        action: { type: "select", id: p.id },
      })
    ),
  ];
}

/** Lower-case and strip diacritics. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * How well a label matches a (folded, non-empty) query: 3 = prefix,
 * 2 = a word starts with it, 1 = substring, 0.5 = every query word is a
 * substring, 0 = no match.
 */
export function matchScore(label: string, query: string): number {
  const text = fold(label);
  if (text.startsWith(query)) return 3;
  if (text.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(query))) return 2;
  if (text.includes(query)) return 1;
  const words = query.split(/\s+/).filter(Boolean);
  return words.length > 1 && words.every((w) => text.includes(w)) ? 0.5 : 0;
}

/** Commands matching the query, best first (stable within a score). */
export function rankCommands(commands: Command[], query: string): Command[] {
  const q = fold(query.trim());
  if (q === "") return commands;
  return commands
    .map((command, index) => ({ command, index, score: matchScore(command.label, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((x) => x.command);
}
