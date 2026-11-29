import { scrollBehavior } from "@/lib/scroll-behavior";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { Tabs as TabBar } from "@/components/ui/tabs";
import { useSensorCatalog } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import type { ModuleSetting } from "@/modules/types";
import { ChangedDot } from "../changed-dot";
import { FollowsTheme } from "./follows-theme";
import { INSPECTOR_SCROLL, useInspectorChrome } from "../inspector-layout";
import {
  allSections,
  changedCount,
  extraMatches,
  inspectorTabs,
  jumpTarget,
  needsAdvanced,
  resetKeysOfSection,
  searchAll,
  tabStates,
  visibleSection,
  visibleSections,
  TAB_LABELS,
  type FollowMode,
  type InspectorContext,
  type InspectorSection,
  type TabId,
} from "../inspector-model";
import { SectionPad } from "../panel-section";
import { SETTING_CARD, SettingSection } from "../setting-card";
import { SettingField, type FieldsApi } from "../settings-panel";
import { SettingsSearch } from "../zone-inspector-parts";
import { ContextTip } from "../context-tip";
import { DOTS_TIP_KEY, TIPS } from "../quick-tips";
import { pickTab, showAdvanced, useAccordionPref, useAdvancedPref, useInspectorTab } from "./inspector-prefs";
import { sectionIcon } from "./section-icons";
import { SheetView, type SheetIdentity } from "./sheet-view";

/** A section card's inheritance chip and what goes with it (`sectionInherit`). */
export interface SectionInherit {
  /** In the header, before the chevron. */
  chip: ReactNode;
  /** The amber kept-override note, above the rows. */
  note?: ReactNode;
  /** The action line under the rows (Reset to inherited · Edit Page ↗). */
  actions: ReactNode;
  /** ⌫ pressed inside the section (not in a field) resets it. */
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  /** Whether the section follows the theme, is custom or locked (Advanced off collapses the first and last). */
  mode: FollowMode;
  /** Take the section over from the theme ("Customise"). */
  onCustomise: () => void;
}

/** What a context adds to one of its sections around the schema's rows. */
export interface SectionParts {
  /** Above the rows (the widget picker, Follow / Custom). */
  top?: ReactNode;
  /** The custom UI of a special section, after any rows. */
  body?: ReactNode;
  /** Below the rows (Visible). */
  bottom?: ReactNode;
  /** With the section's More rows (the zone frame). */
  more?: ReactNode;
  /** Header controls before Reset (the style tools). */
  actions?: ReactNode;
  /** After the section's title (a section's own marker). */
  pill?: ReactNode;
  /** Changed fields the custom UI holds (added to the rows'). */
  changed?: number;
  /** Reset the custom UI's fields (the section's Reset also clears its rows). */
  onReset?: () => void;
  /** The section `revealWidgetEditor` scrolls to (opened when it appears). */
  editor?: boolean;
  /** A plain block with its own title row (Bound data): no header, count or Reset. */
  plain?: boolean;
}

interface InspectorViewProps {
  context: InspectorContext;
  /** The remembered-tab key ("widget", "panel", "dashboard"). */
  contextKey: string;
  /** The header (icon, name, actions, placement row); a function gets the count of own values. */
  header: ReactNode | ((changed: number) => ReactNode);
  fields: FieldsApi;
  /** Whether a setting shows for the current values (`visibleIf`). */
  visible?: (def: ModuleSetting) => boolean;
  /** Whether a section has anything to show (a custom card its zone lacks drops it). */
  present?: (section: InspectorSection) => boolean;
  /** The custom UI of a section (no hooks: called while rendering). */
  parts: (section: InspectorSection) => SectionParts;
  /** The notes and banners above a tab's sections (or a context without tabs). */
  notes?: (tab: TabId | undefined) => ReactNode;
  /** A section's inheritance chip in place of its Follow bar (the zone inspector); undefined: none. */
  inherit?: (section: InspectorSection) => SectionInherit | undefined;
  query: string;
  onQuery: (query: string) => void;
  /** Open, reveal and outline a section whenever `seq` changes; `quiet` lights the row and leaves the focus (an undo). */
  jumpTo?: { id: string; key?: string; seq: number; quiet?: boolean };
  /** The phone sheet's compact header (below full height). */
  identity: SheetIdentity;
  /** The sheet's Quick tool: the pinned settings, in order. */
  quickKeys?: readonly string[];
  /** Show the settings search (default); the profile inspector turns it off. */
  searchable?: boolean;
  /** The search's placeholder, naming what it searches. */
  searchLabel?: string;
  /** An icon for each tab and a line under the tabs saying what the active one holds. */
  tabInfo?: Partial<Record<TabId, { icon: ReactNode; description: string }>>;
  /** A part's Place row, edge to edge under the header (Edit v3 SPEC §10.2). */
  place?: ReactNode;
  /** After the Content tab's sections (the widget's Size & position). */
  contentEnd?: ReactNode;
  /** The tabs as a row of words with the active one underlined (SPEC §10.2), not a segmented pill. */
  underline?: boolean;
  /** The tabs' words, where the context names them its own way (an item's Item · Sensor · Look). */
  tabLabels?: Partial<Record<TabId, string>>;
}

/** How long a jumped-to section stays outlined. */
const FLASH_MS = 1200;
/** How long an undo's restored row stays lit (02f). */
const ROW_FLASH_MS = 1600;

const always = () => true;

/** A note or banner above the sections. */
export function InspectorNote({ children }: { children: ReactNode }) {
  return (
    <div className="mx-4 mb-1 mt-3 rounded-lg border border-ui-default bg-ui-raised px-3 py-2.5 text-caption leading-snug text-ui-2">
      {children}
    </div>
  );
}

/** The tabs as a segmented pill or a row of words, each with a dot where something in it differs from the theme; an empty tab is dimmed and disabled. */
function Tabs({
  tabs,
  active,
  counts,
  onTab,
  info,
  underline,
}: {
  tabs: { id: TabId; label: string; disabled: boolean }[];
  active: TabId | undefined;
  counts: Partial<Record<TabId, number>>;
  onTab: (tab: TabId) => void;
  info?: InspectorViewProps["tabInfo"];
  underline?: boolean;
}) {
  const description = active && info?.[active]?.description;
  const items = tabs.map((t) => {
    const n = counts[t.id] ?? 0;
    return {
      value: t.id,
      disabled: t.disabled,
      label: (
        <>
          {!underline && info?.[t.id]?.icon}
          {t.label}
          <ChangedDot changed={n > 0} label={`${t.label} tab`} />
        </>
      ),
    };
  });
  if (underline) return <TabBar tabs={items} value={active as TabId} onChange={onTab} className="shrink-0 gap-3.5 px-3.5" tabClassName="h-8 text-caption" />;
  return (
    <div className={cn("shrink-0 pl-4 pr-3", description ? "pb-1.5" : "pb-2.5")}>
      <TabBar tabs={items} value={active as TabId} onChange={onTab} variant="pill" className="flex-wrap rounded-lg border border-ui-default" tabClassName="rounded-md py-1.5" />
      {description && <p className="px-0.5 pt-2 text-micro leading-snug text-ui-hint">{description}</p>}
    </div>
  );
}

/** Advanced as the tab's last row (Q26): it opens the global switch, the same one Settings and the palette flip. */
function AdvancedRow({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      title="Show every setting, including ones the theme controls"
      onClick={onToggle}
      className="flex h-11 w-full items-center gap-2 px-4 text-left text-body font-medium text-ui-1 hover:bg-ui-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-accent"
    >
      Advanced
      <span className="ml-auto text-caption font-normal text-ui-3">Border, glow, CSS</span>
      <ChevronDown className={cn("h-4 w-4 shrink-0 text-ui-3 transition-transform duration-(--ui-dur-fast) ease-ui", open && "rotate-180")} aria-hidden />
    </button>
  );
}

/**
 * Each context's hand-opened sections, so the inspector reopens as it was left after the Library
 * or Sources page replaced it (a drag from the Library can then reach the section's drop slot).
 */
const handOpened = new Map<string, Record<string, boolean>>();

/**
 * The registry-driven inspector shared by every context, one column: the
 * header and the search, the tabs (hidden while searching), a line saying what
 * the search found, then accordion sections of field rows with the context's
 * custom UI; the Advanced switch decides which rows and cards show (`visibleSection`). A search
 * runs across every tab and lists every matching row.
 */
export function InspectorView({
  context,
  contextKey,
  header,
  fields,
  visible = always,
  present = always,
  parts,
  notes,
  inherit,
  query,
  onQuery,
  jumpTo,
  identity,
  quickKeys = [],
  searchable = true,
  searchLabel,
  tabInfo,
  place,
  contentEnd,
  underline = false,
  tabLabels,
}: InspectorViewProps) {
  const { sources } = useSensorCatalog();
  const { sheet } = useInspectorChrome();
  const [accordion] = useAccordionPref();
  const [advanced, setAdvanced] = useAdvancedPref();
  const [storedTab, setTab] = useInspectorTab(contextKey);
  const root = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  /** Sections opened or closed by hand (the rest follow the default), kept over a remount. */
  const [openMap, setOpenState] = useState<Record<string, boolean>>(() => handOpened.get(contextKey) ?? {});
  const setOpenMap = (fn: (m: Record<string, boolean>) => Record<string, boolean>) =>
    setOpenState((m) => {
      const next = fn(m);
      handOpened.set(contextKey, next);
      return next;
    });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const searching = searchable && query.trim() !== "";
  const filtering = searching;
  const all = visibleSections(allSections(context), visible).filter(present);
  const tabs = tabStates(inspectorTabs(context), all).map((t) => (tabLabels?.[t.id] ? { ...t, label: tabLabels[t.id]! } : t));
  const tab = pickTab(
    storedTab,
    tabs.map((t) => t.id),
    new Set(tabs.filter((t) => t.disabled).map((t) => t.id))
  );
  const full = new Map(all.map((s) => [s.id, s] as const));
  /** How Advanced shapes a section outside search (its chip's mode decides a collapse). */
  const shapeOf = (s: InspectorSection) => visibleSection(s, { advanced, mode: inherit?.(full.get(s.id) ?? s)?.mode });
  const shown = all.filter((s) => !shapeOf(s).hidden);

  const changedOf = (s: InspectorSection) => changedCount(s, fields.values) + (parts(s).changed ?? 0);
  const counts: Partial<Record<TabId, number>> = {};
  for (const s of all) counts[s.tab] = (counts[s.tab] ?? 0) + changedOf(s);
  const ownAll = all.reduce((n, s) => n + changedOf(s), 0);

  // A search: every tab's matches.
  const result = searching ? searchAll(context, query) : null;
  const matched = result
    ? visibleSections(
        result.groups.map((g) => ({ ...g.section, extras: g.section.extras.filter((e) => extraMatches(e, query)) })),
        visible
      ).filter(present)
    : tabs.length === 0
      ? shown
      : shown.filter((s) => s.tab === tab);
  const sections = matched;
  const tabLabel = (s: InspectorSection) =>
    tabs.length === 0 ? "" : (result?.groups.find((g) => g.section.id === s.id)?.tabLabel ?? TAB_LABELS[s.tab]);
  const shownCount = sections.reduce((n, s) => n + s.settings.length, 0);

  // Accordion: the editor section (a selected panel widget) or the tab's first is open by default.
  const editorId = sections.find((s) => parts(s).editor)?.id;
  const defaultOpen = editorId ?? sections[0]?.id;
  const isOpen = (s: InspectorSection) => openMap[s.id] ?? s.id === defaultOpen;
  const openOnly = (id: string, map: Record<string, boolean>) =>
    accordion === "one"
      ? { ...map, ...Object.fromEntries(sections.map((s) => [s.id, s.id === id])) }
      : { ...map, [id]: true };
  const toggle = (s: InspectorSection) => setOpenMap((m) => (isOpen(s) ? { ...m, [s.id]: false } : openOnly(s.id, m)));

  // A panel widget picked on the canvas opens its editor section.
  useEffect(() => {
    if (editorId) setOpenMap((m) => openOnly(editorId, m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorId]);

  const lastJump = useRef(jumpTo?.seq);
  useEffect(() => {
    if (!jumpTo || jumpTo.seq === lastJump.current) return;
    lastJump.current = jumpTo.seq;
    const target = jumpTarget(all, jumpTo.id);
    if (!target) return;
    if (needsAdvanced(target, jumpTo.key, inherit?.(full.get(target.id) ?? target)?.mode)) showAdvanced();
    if (tabs.length > 0) setTab(target.tab);
    setOpenMap((m) => (accordion === "one" ? { [target.id]: true } : { ...m, [target.id]: true }));
    // The tab renders first, then the section scrolls into view.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const card = root.current?.querySelector(`[${SETTING_CARD}="${CSS.escape(target.id)}"]`);
        card?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
        if (jumpTo.quiet) {
          // An undo: the restored row lights up where it is, and the focus stays on what the user was doing.
          const row = jumpTo.key ? card?.querySelector<HTMLElement>(`[data-setting-key="${CSS.escape(jumpTo.key)}"]`) : null;
          row?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
          row?.setAttribute("data-undo-flash", "");
          setTimeout(() => row?.removeAttribute("data-undo-flash"), ROW_FLASH_MS);
        }
        // "Go to setting" also puts the cursor in the field.
        else if (jumpTo.key)
          card
            ?.querySelector<HTMLElement>(`[data-setting-key="${CSS.escape(jumpTo.key)}"] :is(input, select, textarea, button)`)
            ?.focus({ preventScroll: true });
      })
    );
    if (jumpTo.quiet) return;
    setFlash(target.id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), FLASH_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpTo?.seq]);

  const resetSection = (whole: InspectorSection) => {
    const keys = resetKeysOfSection(whole, fields.values);
    if (keys.length > 0) fields.onClear(keys);
    parts(whole).onReset?.();
  };

  const pad = (node: ReactNode) => node && <SectionPad>{node}</SectionPad>;

  const renderSection = (s: InspectorSection) => {
    const p = parts(s);
    const whole = full.get(s.id) ?? s;
    // Filtering lists every matching row; otherwise Advanced decides (`visibleSection`).
    const shape = filtering ? undefined : shapeOf(s);
    const rows = shape ? shape.rows : s.settings;
    const collapsed = shape?.collapsed;
    const field = (def: ModuleSetting) => <SettingField key={def.key} def={def} fields={fields} sources={sources} />;
    const inh = inherit?.(whole);
    if (p.plain)
      return (
        <section key={s.id} {...{ [SETTING_CARD]: s.id }} className="border-b border-s-divider px-4 pb-3.5 pt-3">
          {p.body}
        </section>
      );
    return (
      <SettingSection
        key={s.id}
        id={s.id}
        title={s.title}
        icon={sectionIcon(s)}
        tabLabel={tabLabel(s) || undefined}
        changed={changedOf(whole)}
        pill={p.pill}
        chip={inh?.chip}
        onKeyDown={inh?.onKeyDown}
        actions={p.actions}
        onReset={() => resetSection(whole)}
        open={isOpen(s)}
        onToggle={() => toggle(s)}
        filtering={filtering}
        editor={p.editor}
        flash={flash === s.id}
      >
        {inh?.note && pad(inh.note)}
        {collapsed === "theme" && inh ? (
          <FollowsTheme onCustomise={inh.onCustomise} />
        ) : (
          <>
            {pad(p.top)}
            {rows.map(field)}
            {pad(p.body)}
            {pad(p.bottom)}
            {(filtering || advanced) && pad(p.more)}
          </>
        )}
        {inh && collapsed !== "theme" && pad(inh.actions)}
      </SettingSection>
    );
  };

  // The phone sheet below full height: the compact header, the tool strip and one tool's fields.
  if (sheet && sheet.snap !== "full")
    return (
      <SheetView
        sheet={sheet}
        identity={identity}
        sections={shown}
        advanced={advanced}
        parts={parts}
        inherit={inherit ? (section) => inherit(full.get(section.id) ?? section) : undefined}
        changedOf={changedOf}
        changed={ownAll}
        fields={fields}
        sources={sources}
        quickKeys={quickKeys}
      />
    );

  const empty = searching && sections.length === 0 && `No settings match “${query.trim()}”.`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div data-inspector-header="" className="shrink-0 space-y-2.5 pb-2.5 pl-4 pr-3 pt-3">
        {typeof header === "function" ? header(ownAll) : header}
      </div>
      {place}
      {searchable && underline && tabs.length > 0 ? (
        // The tab row ends in a search icon that expands into the field (a search in progress keeps it open).
        <div className="flex shrink-0 items-center pr-2">
          <div className="min-w-0 flex-1">
            {searchOpen || filtering ? (
              <div className="py-1 pl-3.5 pr-1">
                <SettingsSearch query={query} onQuery={onQuery} placeholder={searchLabel} autoFocus onDone={() => setSearchOpen(false)} />
              </div>
            ) : (
              <Tabs tabs={tabs} active={tab} counts={counts} onTab={setTab} info={tabInfo} underline />
            )}
          </div>
          {!searchOpen && !filtering && (
            <IconButton label="Search settings" size={28} onClick={() => setSearchOpen(true)}>
              <Search className="h-4 w-4" />
            </IconButton>
          )}
        </div>
      ) : (
        searchable && (
          <>
            {!filtering && tabs.length > 0 && <Tabs tabs={tabs} active={tab} counts={counts} onTab={setTab} info={tabInfo} underline={underline} />}
            <div className="flex shrink-0 gap-1 pb-2.5 pl-4 pr-3 pt-3">
              <div className="min-w-0 flex-1">
                <SettingsSearch query={query} onQuery={onQuery} placeholder={searchLabel} />
              </div>
            </div>
          </>
        )
      )}
      {searchable && !filtering && <ContextTip text={TIPS.dots} storageKey={DOTS_TIP_KEY} />}
      {filtering && (
        <div className="flex shrink-0 items-center gap-2 pb-2 pl-4 pr-3 text-micro text-ui-hint">
          <span className="flex-1">{`${shownCount} matching setting${shownCount === 1 ? "" : "s"}`}</span>
        </div>
      )}
      <div className="h-px shrink-0 bg-ui-subtle" />
      <div {...{ [INSPECTOR_SCROLL]: "" }} ref={root} className="min-h-0 flex-1 overflow-y-auto pb-3">
        {!filtering && notes?.(tab)}
        {empty && <p className="px-4 py-6 text-body text-ui-hint">{empty}</p>}
        {sections.map(renderSection)}
        {!filtering && (tabs.length === 0 || tab === "show") && contentEnd}
        {searchable && !filtering && (tabs.length === 0 || tab === "style") && <AdvancedRow open={advanced} onToggle={() => setAdvanced(!advanced)} />}
      </div>
    </div>
  );
}
