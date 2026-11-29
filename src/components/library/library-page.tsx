/**
 * The Library page (spec §3, §10.4), opened from the rail: a header (title, search everything, Add files…) over the tree
 * (Smart, Yours and Built-in, each folding shut; a row to Theme, where themes, palettes and skins are) and, beside it, the
 * toolbar (the node's name and count, Grid / Shelves, Filter, Canvas files, Clean up, Sort, Select) over the grid or
 * shelves, and the detail pane when a card is selected. Opens on All yours, then on the node last used. Fonts are a node
 * with its own view; a gauge opens in the Gauges view; a screen template opens the New screen page (Duplicate adds the
 * screen at once), an InfoPanel template the New profile page; ticked cards (Select, Ctrl, Shift) are deleted together;
 * the edited screen's canvas files are one button away. Every upload is an item (`useAdoptUploads`). Lazy-loaded.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListChecks, MonitorPlay, Pencil, Search, Trash2, X } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { ContextMenu, type ContextMenuEntry } from "@/components/ui/context-menu";
import { formatBytes } from "@/lib/assets";
import type { LibraryCopy, LibraryItem } from "@/lib/library";
import type { ModuleSettings } from "@/modules/types";
import { THEME_PRESETS, type ThemeTokens } from "@/lib/theme";
import {
  buildIndex,
  cleanupCounts,
  collectionCounts,
  collectionItems,
  hintOf,
  isConfigItem,
  isUsed,
  labelOf,
  search,
  sortItems,
  tagsOf,
  topTags,
  usedByScreen,
  usedHashes,
  type CollectionId,
  type LibraryAction,
  type SortId,
} from "@/lib/my-library/model";
import { readNode, writeNode } from "@/lib/my-library/tree-state";
import { suggestBackgrounds } from "@/lib/my-library/theme-suggest";
import { pickedAfterClick, type ClickMod } from "./multi-delete";
import { useSensorCatalog } from "@/lib/catalog";
import type { NewScreen } from "@/components/templates/new-page";
import { duplicatePanel, isSavedPanel, useForSelection, useForSelectionBlocked, type StudioBridge } from "./library-actions";
import { LibraryDetail, type DetailAction } from "./library-detail";
import { PresetDetail } from "./preset-detail";
import { isPresetItem, renamePreset, type PresetContext } from "./preset-actions";
import { GridView, ShelvesView } from "./library-views";
import { LibraryTree } from "./library-tree";
import { LibraryToolbar } from "./library-toolbar";
import { primaryOf as primaryFor, secondaryOf as secondaryFor, type ItemActionsContext } from "./item-actions";
import { openImportDoor } from "@/components/studio/file-doors";
import { AddFilesButton } from "./add-files-button";
import { FontsView } from "./fonts-view";
import { ProfileAssets, type ProfileAssetsProps } from "./profile-assets";
import { UploadTray } from "./upload-tray";
import { useAdoptUploads } from "./adopt-uploads";
import { DeleteSelectedDialog, RemoveItemDialog, RemoveManyDialog } from "./remove-item-dialog";
import { FILE_KINDS } from "./remove-item";
import { useMyLibrary } from "./use-my-library";
import { useLibraryRemoval } from "./use-library-removal";
import { isOlderItem } from "@/lib/my-library/item-format";
import { CONFIG_PANEL, isBuiltinItem } from "@/lib/my-library/config-items";
import { uid } from "@/lib/layout";
import { renamePanelPreset } from "@/components/studio/panel-preset-actions";
import { LIBRARY_MIME, setActiveLibraryDrag } from "@/lib/my-library/drag";
import { useViewportBelow } from "@/hooks/use-viewport-below";
import { BarFill, BarTitle, PageBar } from "@/components/studio/page-bar";
import { PaneSheet } from "@/components/studio/pane-sheet";
import { NARROW_PAGE_WIDTH } from "@/components/studio/studio-layout";
import { ContextTip } from "@/components/studio/context-tip";
import { LIBRARY_TIP_KEY } from "@/components/studio/quick-tips";
import { useHoldZoneShortcuts } from "./use-hold-zone-shortcuts";

export interface LibraryPageProps {
  bridge: StudioBridge;
  /** A link to a node ("Edit gauge…") and/or an action (the palette's Clean up); `seq` makes a repeat count. */
  request?: { collection?: CollectionId; action?: LibraryAction; seq: number };
  /** The look the selected widget has of its own (a Style's "Update from selection"); null = nothing selected. */
  selectionStyle: ModuleSettings | null;
  /** The "Themes, palettes and skins are in Theme" row. */
  onOpenTheme: () => void;
  /** A profile's primary action: Edit, on the zone that uses it (else it comes in as a new screen). */
  onEditCanvas: (item: LibraryItem) => void;
  /** A card dragged onto "Drop on the canvas": the page makes way so the drag goes on to the canvas. */
  onShowCanvas: () => void;
  theme: ThemeTokens;
  /** The stored profile's name (the canvas files button, the suggestions' note). */
  profileName: string;
  /** Reopen a saved canvas in the import wizard, landing where `dest` says (chosen here, so the wizard does not ask). */
  onImport: (source: { canvasId: string }, dest: "new" | "zone") => void;
  /** Open a library gauge in the Gauges view's editor. */
  onOpenGauge: (itemId: string) => void;
  /** A screen template's "New screen from this": the New screen page, on that template and palette. */
  onNewScreen: (templateId: string, variant: string) => void;
  /** An InfoPanel template's "New InfoPanel profile from this": the New page, on that template and palette. */
  onNewProfile: (templateId: string, variant: string) => void;
  /** A screen template's Duplicate: the screen made from it, added to Screens. */
  onAddScreen: (made: NewScreen) => void;
  /** Export a saved canvas (download) without placing it. */
  onExportCanvas: (item: LibraryItem) => void;
  copyLabel: (copy: LibraryCopy) => string;
  onJump: (copy: LibraryCopy) => void;
  /** The canvas files view's studio side. */
  assets: Omit<ProfileAssetsProps, "onSaveToLibrary" | "onUse" | "useBlocked" | "tiledSrc">;
}

/** The nodes whose grid starts with the upload tile: what you added yourself. */
const UPLOAD_NODES: readonly CollectionId[] = ["yours", "images", "videos"];

export default function LibraryPage(p: LibraryPageProps) {
  const toast = useToast();
  const lib = useMyLibrary(p.bridge.config);
  const sensors = useSensorCatalog().sensors;
  /** The edited screen's canvas files, in place of the grid (a button in the toolbar). */
  const [showFiles, setShowFiles] = useState(false);
  /** The "Used by" filter: a screen id, "" = any screen. */
  const [usedBy, setUsedBy] = useState("");
  const [view, setView] = useState<"grid" | "shelves">("grid");
  // A link's node wins; else the node last used (All yours the first time).
  const [collection, setCollection] = useState<CollectionId>(() => p.request?.collection ?? readNode());
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [sort, setSort] = useState<SortId>("recent");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ item: LibraryItem; x: number; y: number } | null>(null);
  /** The cards ticked for a multi-delete (in the order ticked), and Select mode, where a click ticks. */
  const [picked, setPicked] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  /** An action a link asked for, waiting for the items to load. */
  const [pending, setPending] = useState<LibraryAction>();
  /** The item whose name field takes focus (Rename from the menu). */
  const [renameId, setRenameId] = useState<string | null>(null);
  // The studio's config as it is now, read when a removal decides which files to delete.
  const configRef = useRef(p.bridge.config);
  configRef.current = p.bridge.config;
  const focusedName = useCallback(() => setRenameId(null), []);
  useHoldZoneShortcuts();
  const narrow = useViewportBelow(NARROW_PAGE_WIDTH);

  // Copies counted through the page's list, so the counts update in place.
  const bridge: StudioBridge = { ...p.bridge, addCopy: lib.addCopy };
  const [dragging, setDragging] = useState(false);
  const themeName = THEME_PRESETS.find((t) => t.tokens.accent === p.theme.accent && t.tokens.foreground === p.theme.foreground)?.label;
  // The files the studio's config names: an upload set as a background or picked in a widget is in use.
  const used = useMemo(() => usedHashes(p.bridge.config), [p.bridge.config]);
  const index = useMemo(() => {
    const suggested = suggestBackgrounds(lib.items, { foreground: p.theme.foreground, accent: p.theme.accent, name: themeName });
    return buildIndex(lib.items, suggested, used);
  }, [lib.items, p.theme.foreground, p.theme.accent, themeName, used]);
  useAdoptUploads({
    items: lib.items,
    config: p.bridge.config,
    ready: !lib.loading && !lib.error,
    adopt: lib.importAssets,
    onAdopted: (n) => toast(`Added ${n} earlier upload${n === 1 ? "" : "s"} to My library`),
  });
  // A tiled page background: the profile asset served from its image is the tile.
  const background = p.bridge.config.profiles.find((x) => x.id === p.bridge.profileId)?.background;
  const tiledSrc = background?.type === "image" && background.fit === "tile" ? background.src : undefined;
  const counts = useMemo(() => collectionCounts(index), [index]);

  const searching = query.trim().length > 0;
  const found = searching ? search(index.items, query) : collectionItems(collection, index);
  const base = usedBy ? usedByScreen(found, usedBy) : found;
  const tags = useMemo(() => topTags(base), [base]);
  const shown = sortItems(tag ? base.filter((i) => tagsOf(i).includes(tag)) : base, sort);
  const selected = lib.items.find((i) => i.id === selectedId) ?? null;

  const pickCollection = (id: CollectionId, remember = true) => {
    setShowFiles(false);
    setCollection(id);
    setPicked([]);
    setQuery("");
    setTag(null);
    if (id !== "all") setView("grid");
    if (remember) writeNode(id);
  };
  useEffect(() => {
    if (!p.request) return;
    if (p.request.collection) pickCollection(p.request.collection, false);
    setPending(p.request.action);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.request?.seq]);
  /** Files chosen on the grid's upload tile: the Import door detects them. */
  const addFiles = (files: File[]) => openImportDoor({ files });

  /** A click on a card: select it, or (Select mode, Ctrl, Shift) tick it into the multi-selection. */
  const clickCard = (item: LibraryItem, mod: ClickMod) => {
    const next = pickedAfterClick(picked, selectedId, shown.map((i) => i.id), item.id, mod, selectMode);
    setPicked(next);
    if (next.length === 0 || !mod.range) setSelectedId(item.id);
  };

  const presetCtx: PresetContext = {
    bridge,
    selectionStyle: p.selectionStyle,
    select: setSelectedId,
    rename: (id) => {
      setSelectedId(id);
      setRenameId(id);
    },
  };

  /** A built-in or saved panel's copy: a new saved panel in the config (one undo step), selected. */
  const duplicateConfigPanel = (item: LibraryItem) => {
    const id = uid("panel");
    p.bridge.setConfig((c) => duplicatePanel(c, item, id));
    setSelectedId(CONFIG_PANEL + id);
    toast(`Saved ${item.name} copy to your panels`);
  };

  const actions: ItemActionsContext = {
    bridge,
    lib,
    toast,
    sensors,
    presetCtx,
    pickCollection,
    select: setSelectedId,
    duplicateConfigPanel,
    onOpenGauge: p.onOpenGauge,
    onEditCanvas: p.onEditCanvas,
    onNewScreen: p.onNewScreen,
    onNewProfile: p.onNewProfile,
    onAddScreen: p.onAddScreen,
    onExportCanvas: p.onExportCanvas,
    onImport: p.onImport,
  };
  const primaryOf = (item: LibraryItem) => primaryFor(item, actions);
  const secondaryOf = (item: LibraryItem) => secondaryFor(item, actions);

  const open = (item: LibraryItem) => {
    setSelectedId(item.id);
    if (item.kind === "font" && !isBuiltinItem(item)) return pickCollection("fonts");
    if (item.kind === "font") return;
    const primary = primaryOf(item);
    if (primary && !primary.disabled) primary.run();
  };

  const removal = useLibraryRemoval({
    lib,
    toast,
    setConfig: p.bridge.setConfig,
    undo: p.bridge.undo,
    configRef,
    items: index.items,
    used,
    selectedId,
    setSelectedId,
    picked,
    setPicked,
  });
  const { askRemove, askDeletePicked, deleteSavedPanel } = removal;

  function menuEntries(item: LibraryItem): ContextMenuEntry[] {
    const entry = (a: DetailAction): ContextMenuEntry => ({ id: a.label, label: a.label, icon: <a.icon />, disabled: a.disabled, onSelect: a.run });
    const primary = primaryOf(item);
    const list = [...(primary ? [entry(primary)] : []), ...secondaryOf(item).map(entry)];
    const rename: ContextMenuEntry = {
      id: "rename",
      label: "Rename",
      icon: <Pencil />,
      onSelect: () => {
        setSelectedId(item.id);
        setRenameId(item.id);
      },
    };
    if (isSavedPanel(item)) return [...list, "separator" as const, rename, { id: "remove", label: "Delete", icon: <Trash2 />, hint: "Del", danger: true, onSelect: () => deleteSavedPanel(item) }];
    if (isConfigItem(item)) return list;
    return [
      ...list,
      ...(list.length ? ["separator" as const] : []),
      rename,
      { id: "remove", label: "Remove from library…", icon: <Trash2 />, hint: "Del", danger: true, onSelect: () => askRemove(item) },
    ];
  }

  const c = cleanupCounts(index);
  const older = lib.items.filter(isOlderItem);
  /** Every unused image, video and SVG; the remove rechecks each file, and a used one stays. */
  const unusedFiles = index.items.filter((i) => FILE_KINDS.has(i.kind) && !isUsed(i, index));
  const firstGroup = index.duplicates[0];
  const attention = [
    ...(firstGroup
      ? [
          {
            id: "duplicates",
            title: `${c.duplicates} duplicate${c.duplicates === 1 ? "" : "s"}`,
            text: `${firstGroup[1].name} is identical to ${firstGroup[0].name}`,
            action: "Merge",
            onAction: () => void lib.merge(firstGroup).then(() => toast(`Merged into ${firstGroup[0].name}`)),
          },
        ]
      : []),
    ...(c.unused ? [{ id: "unused", title: `${c.unused} not used`, text: "Not used by any screen", action: "Review", onAction: () => pickCollection("unused") }] : []),
    ...(c.large ? [{ id: "large", title: `${c.large} large file${c.large === 1 ? "" : "s"}`, text: `${formatBytes(c.largeBytes)} in all`, action: "Review", onAction: () => pickCollection("large") }] : []),
  ];
  const shelves = [
    { id: "suggested" as const, title: "Suggested backgrounds", note: `For the ${themeName ?? "current"} theme on ${p.profileName}`, items: index.suggested.map((s) => s.item) },
    { id: "recent" as const, title: "Recent", note: "Added or edited this week", items: sortItems(collectionItems("recent", index), "recent") },
    { id: "gauges" as const, title: "Gauges", note: "Built here or imported", items: collectionItems("gauges", index) },
    { id: "videos" as const, title: "Videos", note: "Backgrounds that move", items: collectionItems("videos", index) },
    { id: "panels" as const, title: "Panels, Styles & Presets", note: "Yours to reuse", items: [...collectionItems("panels", index), ...collectionItems("styles", index), ...collectionItems("wpresets", index)] },
  ];

  const detail = (item: LibraryItem, sheet: boolean) => {
    if (isPresetItem(item))
      return (
        <PresetDetail
          key={item.id}
          item={item}
          sheet={sheet}
          primary={primaryOf(item)}
          secondary={secondaryOf(item)}
          focusName={renameId === item.id}
          onFocusedName={focusedName}
          onRename={(name) => renamePreset(item, bridge, name)}
        />
      );
    return (
      <LibraryDetail
        key={item.id}
        item={item}
        sheet={sheet}
        index={index}
        primary={primaryOf(item)}
        secondary={secondaryOf(item)}
        focusName={renameId === item.id}
        onFocusedName={focusedName}
        onRename={(name) => (isSavedPanel(item) ? p.bridge.setConfig((c) => renamePanelPreset(c, (item.data as { id: string }).id, name)) : lib.rename(item, name))}
        onRemove={() => askRemove(item)}
        onMerge={(group) => void lib.merge(group).then(() => toast(`Merged into ${group[0].name}`))}
        onVideo={(patch) => void lib.update(item, { meta: { ...item.meta, ...patch } })}
        onUpdateFormat={isOlderItem(item) ? () => updateFormat([item]) : undefined}
        copyLabel={p.copyLabel}
        onJump={p.onJump}
      />
    );
  };

  /** Rewrite older items in today's format, each backed up first. */
  const updateFormat = (items: readonly LibraryItem[]) =>
    void lib.updateFormat(items).then(({ updated, failed }) => {
      const done = updated === 1 && items.length === 1 ? `Updated ${items[0].name}` : `Updated ${updated} item${updated === 1 ? "" : "s"}`;
      if (failed.length === 0) toast(`${done}: ${updated === 1 ? "a backup copy is" : "backup copies are"} in the Library`);
      else toast(`${updated > 0 ? `${done}. ` : ""}Not updated, as ${failed.length === 1 ? "it" : "they"} couldn’t be read: ${failed.join(", ")}`);
    });

  // What a link or the palette asked for beside a node, once the items are in.
  useEffect(() => {
    if (!pending || lib.loading) return;
    setPending(undefined);
    if (pending === "cleanup") setCleanupOpen(true);
    else if (pending === "select") setSelectMode(true);
    else if (pending === "update-older") {
      if (older.length > 0) updateFormat(older);
      else toast("No older versions to update");
    } else if (unusedFiles.length > 0) removal.askRemoveMany(unusedFiles);
    else toast("No unused files to remove");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, lib.loading]);

  const title = searching ? `Results for “${query.trim()}”` : labelOf(collection);
  // First run: the grid's wide upload tile fills the page; the view choice is kept for when items exist.
  const empty = !lib.loading && lib.items.every(isConfigItem);
  const fonts = !searching && collection === "fonts" && !showFiles;
  // Not used: the files shown can go together; the remove rechecks each file, and a used one stays.
  const removable = !searching && collection === "unused" ? shown.filter((i) => FILE_KINDS.has(i.kind) && !isUsed(i, index)) : [];
  const notUsedAction =
    !searching && collection === "unused"
      ? { label: "Remove these files…", disabled: removable.length === 0, title: "Remove the images, videos and SVGs shown here: a file a screen uses stays", onRun: () => removal.askRemoveMany(removable) }
      : undefined;

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-ui-app font-ui"
      onDragStart={(e) => setDragging(e.dataTransfer.types.includes(LIBRARY_MIME))}
      onDragEnd={() => {
        setDragging(false);
        setActiveLibraryDrag(null);
      }}
    >
      <PageBar>
        <BarTitle title="Library" note="Everything you’ve saved, beside the built-ins" />
        <label className="flex h-(--ui-h-field) min-w-25 max-w-130 flex-1 grow-[4] items-center gap-2 rounded-ui-md border border-ui-default bg-ui-panel px-3 focus-within:border-ui-accent">
          <Search className="h-4 w-4 shrink-0 text-ui-4" />
          <input
            type="search"
            aria-label="Search everything"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setTag(null);
              setShowFiles(false);
            }}
            placeholder="Search the library"
            className="min-w-0 flex-1 bg-transparent text-body text-ui-1 outline-none placeholder:text-ui-4"
          />
          {query && (
            <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="text-ui-4 hover:text-ui-1">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>
        <BarFill />
        <AddFilesButton />
      </PageBar>
      <div className="relative flex min-h-0 flex-1 max-sm:flex-col">
        {!showFiles && <LibraryTree active={searching ? null : collection} counts={counts} onPick={pickCollection} onOpenTheme={p.onOpenTheme} />}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <LibraryToolbar
            mode={showFiles ? "files" : fonts ? "fonts" : "items"}
            title={showFiles ? "Canvas files" : title}
            count={shown.length}
            hint={searching || showFiles ? undefined : hintOf(collection)}
            view={view}
            onView={(id) => {
              setView(id);
              if (id === "shelves") setCollection("all");
            }}
            filter={{ tags, tag, onTag: setTag, usedBy, onUsedBy: setUsedBy, screens: p.bridge.config.profiles.map((s) => ({ id: s.id, name: s.name })) }}
            cleanup={{
              model: { ...c, older: older.length, removable: unusedFiles.length },
              open: cleanupOpen,
              onOpenChange: setCleanupOpen,
              onPick: pickCollection,
              onUpdateOlder: () => updateFormat(older),
              onRemoveUnused: () => removal.askRemoveMany(unusedFiles),
            }}
            showFiles={showFiles}
            onToggleFiles={() => setShowFiles((on) => !on)}
            profileName={p.profileName}
            sort={sort}
            onSort={setSort}
            selectMode={selectMode}
            onSelectMode={(on) => {
              setSelectMode(on);
              if (!on) setPicked([]);
            }}
            picked={picked.length}
            onPickAll={() => setPicked(shown.map((i) => i.id))}
            onClearPicked={() => setPicked([])}
            onDeletePicked={askDeletePicked}
            action={notUsedAction}
          />
          {showFiles ? (
            <div className="flex min-h-0 flex-1">
              <ProfileAssets
                {...p.assets}
                onSaveToLibrary={(files) => lib.addFiles(files)}
                tiledSrc={tiledSrc}
                onUse={(file) => file.url && useForSelection(bridge, file.name, file.url)}
                useBlocked={useForSelectionBlocked(p.bridge.selection)}
              />
            </div>
          ) : fonts ? (
            <div className="flex min-h-0 flex-1">
              <FontsView fonts={collectionItems("fonts", index)} library={lib} zones={p.assets.zones} setConfig={p.assets.setConfig} onSelectItems={p.assets.onSelectUses} />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {lib.error && (
                  <div role="alert" className="m-4 rounded-lg border border-ui-danger/40 bg-ui-danger/10 px-3 py-2 text-body text-ui-2">
                    {lib.error}
                  </div>
                )}
                {!searching && <ContextTip text="Drag a card onto the canvas to place a copy." storageKey={LIBRARY_TIP_KEY} />}
                {view === "shelves" && !searching && !empty ? (
                  <ShelvesView
                    index={index}
                    shelves={shelves}
                    attention={attention}
                    selectedId={selectedId}
                    onSelect={(i) => setSelectedId(i.id)}
                    onOpen={open}
                    onMenu={(item, x, y) => setMenu({ item, x, y })}
                    onRemove={askRemove}
                    onSeeAll={pickCollection}
                  />
                ) : (
                  <GridView
                    title={title}
                    items={shown}
                    index={index}
                    selectedId={selectedId}
                    picked={picked}
                    selectMode={selectMode}
                    onSelect={clickCard}
                    onOpen={open}
                    onMenu={(item, x, y) => setMenu({ item, x, y })}
                    onRemove={askRemove}
                    onFiles={addFiles}
                    searching={searching}
                    empty={empty}
                    uploadTile={UPLOAD_NODES.includes(collection) && !usedBy}
                  />
                )}
              </div>
              {picked.length > 1 ? (
                <aside aria-label="Selection" className="flex w-80 shrink-0 flex-col items-center justify-center gap-3 border-l border-ui-subtle bg-ui-panel p-6 text-center text-body text-ui-3 max-sm:w-full">
                  <ListChecks className="h-5 w-5" />
                  {picked.length} items selected
                  <button
                    type="button"
                    onClick={askDeletePicked}
                    className="flex h-(--ui-h-field) items-center gap-1.5 rounded-ui-md border border-ui-danger/50 px-3 text-ui-danger hover:bg-ui-danger/10"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete…
                  </button>
                  <button type="button" onClick={() => setPicked([])} className="text-caption text-ui-4 hover:text-ui-1">
                    Clear selection
                  </button>
                </aside>
              ) : selected ? (
                narrow ? (
                  <PaneSheet label="Item details" onClose={() => setSelectedId(null)}>
                    {detail(selected, true)}
                  </PaneSheet>
                ) : (
                  detail(selected, false)
                )
              ) : null}
            </div>
          )}
        </div>
        {menu && <ContextMenu x={menu.x} y={menu.y} entries={menuEntries(menu.item)} onClose={() => setMenu(null)} />}
        <RemoveItemDialog item={removal.confirmRemove} onClose={removal.closeRemove} onRemove={removal.remove} />
        <DeleteSelectedDialog plan={removal.confirmPicked} onClose={removal.closePicked} onDelete={(items) => void removal.deletePicked(items)} />
        <RemoveManyDialog items={removal.confirmMany} onClose={removal.closeMany} onRemove={(items) => void removal.removeMany(items)} />
        <UploadTray rows={lib.uploads} onClear={lib.clearUploads} onShow={(id) => setSelectedId(id)} />
        {dragging && (
          <div
            onDragEnter={(e) => {
              e.preventDefault();
              p.onShowCanvas();
            }}
            onDragOver={(e) => e.preventDefault()}
            className="absolute bottom-6 left-1/2 z-30 flex h-12 -translate-x-1/2 items-center gap-2 rounded-full border border-dashed border-ui-accent bg-ui-raised px-5 text-body text-ui-1 shadow-ui-modal"
          >
            <MonitorPlay className="h-4 w-4 text-ui-accent-text" />
            Drag here to place it on the canvas
          </div>
        )}
      </div>
    </div>
  );
}
