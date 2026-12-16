import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ChevronRight, Eye, RotateCcw, Search, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { openQa } from "@/lib/desktop";
import { onRovingKeyDown } from "@/lib/roving";
import { removalText, RemoveSheet } from "@/components/marketplace/remove-sheet";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { loadLook } from "@/looks";
import { LOOK_IDS } from "@/looks/ids";
import type { Look } from "@/looks/look";
import { CARD_W, FOCUS, ThemeCard } from "./look-card";
import { GALLERY_IDS, galleryLooks, lookName, lookPreset } from "./look-gallery-model";
import { LookThumb } from "./look-thumb";
import { useQaServed } from "./qa-served";
import { THEMES_UNREAD, UnreadNotice } from "./unread-notice";
import { BROWSE_FILTERS, browseCounts, browseGroups, browseItems, TAG_FILTERS, type BrowseFilter, type BrowseItem } from "./theme-browse-model";
import { ThemeNameInput } from "./theme-name-input";
import { bringsRows, kindText } from "./theme-pack-model";
import type { PackImporterHandle } from "./user-packs";
import type { ImportedPack, RefusedPack } from "./use-imported-packs";
import { usePack } from "@/looks/pack";
import { PackTrustNote } from "./pack-trust-badge";

/** The Style dropdown's first option: no style filter. */
const ALL_STYLES = "all";

export interface ThemeBrowseProps {
  /** The screen or page Apply writes to ("Perf heavy"). */
  levelName: string;
  /** The Look the level shows (its card is Applied when no saved theme is). */
  currentLookId: string;
  /** The applied snapshot's id (a saved theme's card is Applied). */
  currentPresetId?: string;
  saved: readonly AppearancePreset[];
  packs: readonly ImportedPack[];
  /** Theme packages installed and not worn, with why: each gets a notice, so a theme never just goes missing. */
  refusedPacks?: readonly RefusedPack[];
  /** The packs and theme packages a change was cut short for: their copies wait for the user, and none is in use. */
  pendingPacks?: readonly string[];
  /** Packs are turned off on this server. */
  packsOff: boolean;
  /** Reads the installed themes again; set when the last read failed, which a notice then says. */
  onRetryPacks?: () => void;
  /** The pack importer the editor mounts: Remove this pack goes through it. */
  importer: RefObject<PackImporterHandle | null>;
  /** Removes a theme package (`theme.<publisher>.<name>`) from the package store; a pack in `/api/packs` goes through `importer`. */
  onRemovePackage?: (id: string, name: string) => void;
  /** The level's "Keep my background" choice, which an apply carries. */
  keepBackground: boolean;
  /** Apply a card: a Look or an imported pack (`look`: it keeps the level's own values) or a saved theme. */
  onApply: (preset: AppearancePreset, keepBackground: boolean, look: boolean) => void;
  /** Show it in Customise's preview without applying. */
  onPreview: (preset: AppearancePreset, look: boolean) => void;
  /** The applied theme's card: open Customise. */
  onCustomise: () => void;
  onDuplicate: (item: BrowseItem) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  /** The template themes (the older Saved and template themes picker) and its count line. */
  onTemplates: () => void;
  templatesText: string;
  /** The card the live preview shows (it is the one selected). */
  previewId?: string;
  /** A card clicked: the live preview shows it. */
  onPreviewCard?: (item: BrowseItem) => void;
  /** The pointer is on a card, or left it (`undefined`): Preview on hover. */
  onHoverCard?: (item: BrowseItem | undefined) => void;
  /** The cards the filters leave, in order: the preview's Next and Previous step through them. */
  onVisible?: (ids: readonly string[]) => void;
  /** While previewing, the detail shows this (the page as it would look) instead of the theme's thumbnail. */
  canvas?: ReactNode;
  /** The favourite themes' ids, and the star that adds a card to them or takes it out. */
  favourites?: readonly string[];
  onFavourite?: (id: string) => void;
  /** A request to show one filter (Ctrl K's "Browse themes: favourites"); `seq` makes a repeat count. */
  openFilter?: { filter: BrowseFilter; seq: number };
}

/** One group of cards under its heading. */
function Group({ title, note, count, navSection, children }: { title: string; note: string; count: number; navSection?: string; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <section aria-label={title} data-nav-section={navSection} className="flex flex-col gap-3">
      <h2 className="flex items-baseline gap-2 text-body font-medium text-ui-1">
        {title}
        <span className="text-caption font-normal text-ui-3">{count}</span>
        <span className="text-caption font-normal text-ui-3">{note}</span>
      </h2>
      <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fill, ${CARD_W}px)` }}>
        {children}
      </div>
    </section>
  );
}

interface DetailProps {
  item: BrowseItem;
  look: Look | undefined;
  applied: boolean;
  warnings: readonly string[];
  /** An imported pack's trust; a pack in the bundle (none ships) is Built-in. */
  trust?: ImportedPack["trust"];
  /** An installed theme as the list gives it. */
  entry?: ImportedPack;
  p: ThemeBrowseProps;
}

/** The detail pane: the theme's preview, kind line, actions and what it brings. */
function Detail({ item, look, applied, warnings, trust, entry, p }: DetailProps) {
  const pack = usePack(item.kind === "pack" || item.kind === "yours" ? item.lookId : undefined);
  const shownLook = look ?? pack?.look;
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const saved = item.kind === "saved";
  const themePackage = item.id.startsWith("theme.");
  const qaServed = useQaServed();
  useEffect(() => (setRenaming(false), setRemoving(false)), [item.id]);
  const remove = () => {
    setRemoving(false);
    if (themePackage) p.onRemovePackage?.(item.id, item.name);
    else void p.importer.current?.remove(entry ?? { id: item.id, name: item.name });
  };
  return (
    <aside aria-label="Theme detail" className="flex w-95 shrink-0 flex-col gap-4 overflow-y-auto border-l border-ui-subtle bg-ui-chrome p-5 max-sm:w-full max-sm:border-l-0 max-sm:border-t">
      {p.canvas ?? <LookThumb preset={item.preset} width={338} className="rounded-ui-lg border border-ui-subtle" />}
      <div className="flex flex-col gap-1">
        {renaming ? (
          <ThemeNameInput
            initial={item.name}
            label="Theme name"
            onDone={(name) => {
              setRenaming(false);
              if (name) p.onRename(item.id, name);
            }}
          />
        ) : (
          <h2 className="truncate text-head font-medium text-ui-1">{item.name}</h2>
        )}
        <p className="text-caption text-ui-3">{kindText(item.kind, shownLook)}</p>
      </div>
      {item.description && <p className="text-body text-ui-2">{item.description}</p>}
      {item.kind === "pack" && <PackTrustNote trust={{ state: "builtin" }} />}
      {item.kind === "yours" && trust && <PackTrustNote trust={trust} />}
      <div className="flex flex-col gap-2">
        {applied ? (
          <Button variant="secondary" className="w-full" onClick={p.onCustomise}>
            Customise {item.name}
          </Button>
        ) : (
          <Button variant="primary" className="w-full" onClick={() => p.onApply(item.preset, p.keepBackground, !saved)}>
            Apply to {p.levelName}
          </Button>
        )}
        <div className="flex gap-2">
          <Button className="flex-1" icon={<Eye aria-hidden />} onClick={() => p.onPreview(item.preset, !saved)}>
            Preview on screen
          </Button>
          <Button className="flex-1" onClick={() => p.onDuplicate(item)}>
            Duplicate
          </Button>
        </div>
        {qaServed && item.lookId && (
          <Button onClick={() => openQa({ look: item.lookId })}>Check in Widget QA</Button>
        )}
        {saved && (
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => setRenaming(true)}>
              Rename
            </Button>
            <Button variant="danger" className="flex-1" onClick={() => p.onDelete(item.id)}>
              Delete
            </Button>
          </div>
        )}
      </div>
      {item.kind === "yours" && (
        <div data-pack-detail className="flex flex-col gap-2 rounded-ui-lg border border-ui-subtle bg-ui-panel p-3 text-caption text-ui-2">
          <span className="flex items-center gap-1.5 font-medium text-ui-1">
            {(entry?.unreadable || warnings.length > 0) && <TriangleAlert className="h-3.5 w-3.5 text-ui-warn" aria-hidden />}
            {entry?.unreadable ? "It can't be read right now. Where it is worn, it stays as it was read last." : warnings.length > 0 ? `Checked again just now: ${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}` : "Checked again just now: no problems"}
          </span>
          {warnings.map((w, i) => (
            <span key={i} className="text-ui-3">
              {w}
            </span>
          ))}
          <span className="text-ui-3">It is checked again every time it loads. No web links are allowed, and code runs only as an effect script in a sandbox.</span>
          {themePackage && (
            <span className="text-ui-3">
              A theme package ({item.description.toLowerCase()}). Its updates and permissions are on the Marketplace page.
            </span>
          )}
          <Button
            variant="danger"
            small
            className="self-start"
            aria-label={`Remove ${item.name}`}
            onClick={() => setRemoving(true)}
          >
            {themePackage ? "Remove this theme package…" : "Remove this pack…"}
          </Button>
          <RemoveSheet
            name={removing ? item.name : undefined}
            what={entry?.package === "folder" ? "This stops testing the folder. The folder itself stays." : removalText(entry?.unreadable)}
            onCancel={() => setRemoving(false)}
            onRemove={remove}
          />
        </div>
      )}
      <section aria-label="What it brings" className="flex flex-col gap-1">
        <h3 className="pb-1 text-caption font-medium text-ui-3">What it brings</h3>
        {bringsRows(pack, shownLook).map((r) => (
          <div key={r.label} className="flex min-h-8 items-center justify-between gap-3 text-body">
            <span className="text-ui-3">{r.label}</span>
            <span className="min-w-0 truncate text-right text-ui-2">{r.value}</span>
          </div>
        ))}
      </section>
    </aside>
  );
}

/**
 * Browse themes: one filter row (search, kind, Style), the groups (Favourites, Installed, Saved, Theme packs, Built-in themes) as cards drawn by the real
 * renderer, and the detail pane of the one selected. Apply writes to the level; the pack importer (the editor's, behind
 * the header's ⋯ Import a pack) shows what the validator said above it.
 */
export function ThemeBrowse(p: ThemeBrowseProps) {
  // Each theme loads on its own: one whose chunk fails is left out, the rest still list.
  const [loaded, setLoaded] = useState<Readonly<Record<string, Look>>>({});
  const [filter, setFilter] = useState<BrowseFilter>(p.openFilter?.filter ?? "all");
  useEffect(() => {
    if (p.openFilter) setFilter(p.openFilter.filter);
  }, [p.openFilter?.seq]);
  const [tag, setTag] = useState<string>();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string>();
  // A theme whose chunk fails to load (offline, a stale deploy) is named with a Retry.
  const [failed, setFailed] = useState<readonly string[]>([]);
  const live = useRef(true);
  const load = (id: string) =>
    void loadLook(id).then(
      (look) => {
        if (!live.current || !look) return;
        setLoaded((m) => ({ ...m, [id]: look }));
        setFailed((f) => f.filter((x) => x !== id));
      },
      () => live.current && setFailed((f) => (f.includes(id) ? f : [...f, id]))
    );
  useEffect(() => {
    live.current = true;
    for (const id of GALLERY_IDS) load(id);
    return () => void (live.current = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const looks = useMemo(() => GALLERY_IDS.flatMap((id) => (loaded[id] ? [loaded[id]] : [])), [loaded]);
  // A pack a built-in theme now shares its id with is not drawn: no card, a notice with Remove.
  const shadowed = p.packs.filter((k) => LOOK_IDS.includes(k.id));
  /** The one of them whose Remove waits for an answer. */
  const [removing, setRemoving] = useState<ImportedPack>();
  const items = useMemo(
    () => browseItems(galleryLooks(looks), p.saved, p.packs.filter((k) => !LOOK_IDS.includes(k.id)), (pk) => lookPreset({ id: pk.id, name: pk.name, description: "" })),
    [looks, p.saved, p.packs]
  );
  const favourites = p.favourites ?? [];
  const counts = browseCounts(items, favourites);
  const groups = browseGroups(items, filter, tag, query, favourites);
  const appliedId = p.saved.some((s) => s.id === p.currentPresetId) ? p.currentPresetId : p.currentLookId;
  const selected = items.find((i) => i.id === p.previewId) ?? items.find((i) => i.id === picked) ?? items.find((i) => i.id === appliedId) ?? items[0];
  const visibleKey = [...groups.favourites, ...groups.installed, ...groups.saved, ...groups.packs, ...groups.plain].map((i) => i.id).join("\n");
  useEffect(() => {
    p.onVisible?.(visibleKey ? visibleKey.split("\n") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);
  const warningsOf = (id: string) => p.packs.find((k) => k.id === id)?.warnings ?? [];
  const trustOf = (id: string) => p.packs.find((k) => k.id === id)?.trust;
  const card = (i: BrowseItem) => (
    <ThemeCard
      key={i.id}
      id={i.id}
      name={i.name}
      description={i.description}
      preset={i.preset}
      pack={i.kind === "pack" || i.kind === "yours"}
      applied={i.id === appliedId}
      selected={i.id === selected?.id}
      warnings={i.kind === "yours" ? warningsOf(i.id).length : 0}
      trust={i.kind === "yours" ? trustOf(i.id) : undefined}
      tabStop={i.id === selected?.id}
      previewing={i.id === p.previewId}
      onSelect={() => {
        setPicked(i.id);
        p.onPreviewCard?.(i);
      }}
      onApply={() => p.onApply(i.preset, p.keepBackground, i.kind !== "saved")}
      onHover={p.onHoverCard && ((on) => p.onHoverCard?.(on ? i : undefined))}
      favourite={favourites.includes(i.id)}
      onFavourite={p.onFavourite && (() => p.onFavourite?.(i.id))}
    />
  );
  const none = groups.favourites.length + groups.installed.length + groups.saved.length + groups.packs.length + groups.plain.length === 0;
  return (
    <div className="flex min-h-0 flex-1 max-sm:flex-col max-sm:overflow-y-auto">
      <div className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto px-7 py-5 group-data-toast/theme:scroll-pb-24 group-data-toast/theme:pb-24 max-sm:overflow-visible max-sm:px-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex h-8 w-55 items-center gap-2 rounded-ui-md border border-ui-control bg-ui-chrome px-2.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ui-accent">
            <Search className="h-4 w-4 shrink-0 text-ui-hint" aria-hidden />
            <span className="sr-only">Search</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.currentTarget.value)} placeholder="Search" className="min-w-0 flex-1 bg-transparent text-body text-ui-1 outline-none placeholder:text-ui-hint" />
          </label>
          <Segmented
            label="Filter themes"
            value={filter}
            onChange={setFilter}
            options={BROWSE_FILTERS.map((f) => ({
              value: f.id,
              label: (
                <>
                  {f.label} <span className="text-ui-hint">{counts[f.id]}</span>
                </>
              ),
            }))}
          />
          <Select
            label="Style"
            className="h-8 w-40"
            value={tag ?? ALL_STYLES}
            onChange={(v) => setTag(v === ALL_STYLES ? undefined : v)}
            options={[{ value: ALL_STYLES, label: "All styles" }, ...TAG_FILTERS.map((t) => ({ value: t.id, label: t.label }))]}
          />
        </div>
        {p.packsOff && (
          <p data-packs-off className="text-caption text-ui-3">
            Packs are turned off on this server.
          </p>
        )}
        {p.onRetryPacks && (
          <div data-packs-unread>
            <UnreadNotice onRetry={p.onRetryPacks}>{THEMES_UNREAD}</UnreadNotice>
          </div>
        )}
        {(p.pendingPacks ?? []).map((id) => (
          <p key={id} data-pack-pending={id} className="text-caption text-ui-3">
            <span className="font-ui-mono">{id}</span>: a change to this theme was cut short, so it isn't in use. Its copies were kept.{" "}
            {id.startsWith("theme.") ? "Put one back or remove them on the Marketplace page, under Installed." : "Import it again to use it, which deletes them."}
          </p>
        ))}
        {/* While previewing, the arrows step the preview: the card they move to is shown. */}
        <div onKeyDown={(e) => onRovingKeyDown(e, "[data-look-card]", p.previewId !== undefined)} className="flex flex-col gap-7">
          <Group title="Favourites" note="Starred themes, first in the strip on Theme" count={groups.favourites.length} navSection="favourites">
            {groups.favourites.map(card)}
          </Group>
          <Group title="Installed" note="Theme packages and packs you added" count={groups.installed.length}>
            {groups.installed.map(card)}
          </Group>
          <Group title="Saved" note="Themes you saved" count={groups.saved.length}>
            {groups.saved.map(card)}
          </Group>
          <Group title="Theme packs" note="Scenery, effects, card details and their own fonts" count={groups.packs.length}>
            {groups.packs.map(card)}
          </Group>
          <Group title="Built-in themes" note="Come with the app: colours, corners and cards" count={groups.plain.length}>
            {groups.plain.map(card)}
          </Group>
        </div>
        {shadowed.map((k) => (
          <p key={k.id} data-pack-shadowed className="flex items-center gap-3 text-caption text-ui-3">
            {k.name}: a built-in theme now has this id, so this pack is not drawn. Give it its own id and import it again.
            <Button small variant="danger" aria-label={`Remove ${k.name}`} onClick={() => setRemoving(k)}>
              Remove…
            </Button>
          </p>
        ))}
        <RemoveSheet
          name={removing?.name}
          what={removalText(removing?.unreadable)}
          onCancel={() => setRemoving(undefined)}
          onRemove={() => {
            setRemoving(undefined);
            if (removing) void p.importer.current?.remove(removing);
          }}
        />
        {(p.refusedPacks ?? []).map((k) => (
          <div key={k.id} data-pack-refused={k.id} className="flex flex-col gap-1 text-caption text-ui-3">
            <p className="flex items-center gap-2">
              <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-ui-warn" aria-hidden />
              {k.name} is installed but can't be shown:
            </p>
            <ul className="ml-5.5 list-disc">
              {k.reasons.slice(0, 4).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        ))}
        {failed.map((id) => (
          <p key={id} className="flex items-center gap-3 text-caption text-ui-3">
            Couldn't load {lookName(id)}.
            <Button small aria-label={`Retry ${lookName(id)}`} icon={<RotateCcw aria-hidden />} onClick={() => load(id)}>
              Retry
            </Button>
          </p>
        ))}
        {none && failed.length === 0 && <p className="text-caption text-ui-3">{items.length === 0 ? "Loading…" : filter === "favourites" && favourites.length === 0 ? "No favourites yet. Star a theme to keep it here." : "No theme matches."}</p>}
        <button
          type="button"
          onClick={p.onTemplates}
          data-nav-section="start"
          className={cn("flex min-h-11 w-full max-w-md items-center gap-2 rounded-ui-lg border border-ui-subtle px-3 text-left text-body text-ui-1 hover:border-ui-hover-edge", FOCUS)}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">Saved and template themes</span>
            <span className="truncate text-caption text-ui-3">{p.templatesText}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-ui-hint" aria-hidden />
        </button>
      </div>
      {selected && <Detail item={selected} look={loaded[selected.lookId ?? ""]} applied={selected.id === appliedId} warnings={warningsOf(selected.id)} trust={trustOf(selected.id)} entry={p.packs.find((k) => k.id === selected.id)} p={p} />}
    </div>
  );
}

export default ThemeBrowse;
