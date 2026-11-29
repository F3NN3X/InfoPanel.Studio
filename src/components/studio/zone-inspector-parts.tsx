import { useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Copy,
  MoreHorizontal,
  Replace,
  BoxSelect,
  Eye,
  EyeOff,
  Minimize2,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { ContextMenu, type ContextMenuEntry } from "@/components/ui/context-menu";
import { IconButton } from "@/components/ui/icon-button";
import { BLANK_MODULE, type Placement } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { useInspectorChrome } from "./inspector-layout";
import { FIELD, InlineRow, SELECT } from "./setting-rows";
import { placementTitle } from "./studio-modules";
import { KEYS } from "./use-studio-shortcuts";

/** The 32 px icon box of a header (the glyph in the accent text colour). */
export function HeaderIcon({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-s-divider text-ui-accent-icon [&>svg]:h-4.75 [&>svg]:w-4.75">
      {children}
    </span>
  );
}

const META = "truncate text-micro text-ui-hint";

/** Close the floating inspector, or collapse the phone sheet to half; nothing when docked. */
export function CloseButton() {
  const { mode, onClose } = useInspectorChrome();
  if (!onClose || mode === "docked") return null;
  const sheet = mode === "sheet";
  return (
    <IconButton label={sheet ? "Collapse" : "Close"} onClick={onClose} className={sheet ? TOUCH : undefined}>
      {sheet ? <Minimize2 className="h-4 w-4" /> : <X className="h-4.5 w-4.5" />}
    </IconButton>
  );
}
/** The phone sheet's 44 px touch targets. */
const TOUCH = "h-11 w-11";
const TITLE = "truncate text-lead font-medium leading-4 text-ui-1";

/** "⋯": Hide, Duplicate, Change widget, Help and Delete, last and in red. The phone sheet keeps Hide and Duplicate as icons too (touch targets). */
function ZoneActions({
  hidden,
  onToggleVisible,
  onDuplicate,
  onRemove,
  zoneKeys = true,
  onHelp,
  onChangeWidget,
  stateIcon = true,
}: {
  /** Every zone acted on is hidden (the eye shows them again). */
  hidden: boolean;
  /** The eye shows the state (open when visible); false: always open (several zones). */
  stateIcon?: boolean;
  onToggleVisible: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** Ctrl+D / Del act on the zone (not on a selected panel widget). */
  zoneKeys?: boolean;
  /** Help (F1) in the menu. */
  onHelp?: () => void;
  /** Change widget… in the menu. */
  onChangeWidget?: () => void;
}) {
  const touch = useInspectorChrome().mode === "sheet" ? TOUCH : undefined;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const sheet = useInspectorChrome().mode === "sheet";
  const entries: ContextMenuEntry[] = [
    ...(sheet
      ? []
      : [
          { id: "hide", label: hidden ? "Show" : "Hide", hint: KEYS.hide, icon: hidden && stateIcon ? <EyeOff /> : <Eye />, onSelect: onToggleVisible },
          { id: "duplicate", label: zoneKeys ? "Duplicate" : "Duplicate widget", hint: zoneKeys ? KEYS.duplicate : undefined, icon: <Copy />, onSelect: onDuplicate },
          "separator" as const,
        ]),
    ...(onChangeWidget ? [{ id: "change", label: "Change widget…", icon: <Replace />, onSelect: onChangeWidget }] : []),
    ...(onHelp ? [{ id: "help", label: "Help (F1)", icon: <CircleHelp />, onSelect: onHelp }] : []),
    ...(onChangeWidget || onHelp ? (["separator"] as const) : []),
    { id: "delete", label: zoneKeys ? `Delete (${KEYS.remove})` : "Delete widget", icon: <Trash2 />, danger: true, onSelect: onRemove },
  ];
  return (
    <span className="flex shrink-0 items-center">
      {sheet && (
        <>
          <IconButton label={`${hidden ? "Show" : "Hide"} (${KEYS.hide})`} onClick={onToggleVisible} className={touch}>
            {hidden && stateIcon ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </IconButton>
          <IconButton label={zoneKeys ? `Duplicate (${KEYS.duplicate})` : "Duplicate widget"} onClick={onDuplicate} className={touch}>
            <Copy className="h-4 w-4" />
          </IconButton>
        </>
      )}
      <IconButton
        label="More"
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenu({ x: r.right - 200, y: r.bottom + 4 });
        }}
        className={touch}
      >
        <MoreHorizontal className="h-4 w-4" />
      </IconButton>
      {menu && <ContextMenu x={menu.x} y={menu.y} entries={entries} onClose={() => setMenu(null)} />}
      <CloseButton />
    </span>
  );
}

/**
 * "Panel › Widget" when a panel widget is selected: the zone crumb goes
 * back to the panel, the widget crumb brings its editor into view.
 */
function Breadcrumb({
  title,
  widget,
  onZone,
  onWidget,
}: {
  title: string;
  widget: string;
  onZone: () => void;
  onWidget: () => void;
}) {
  const crumb = "min-w-0 truncate rounded hover:text-ui-1 hover:underline";
  return (
    <nav aria-label="Selection" className="flex min-w-0 items-center gap-1 text-caption">
      <button
        type="button"
        onClick={onZone}
        title={`Select the panel (${KEYS.deselect})`}
        className={cn(crumb, "max-w-[45%] shrink-0 text-ui-4")}
      >
        {title}
      </button>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ui-hint" />
      <button type="button" onClick={onWidget} title="Show the widget's settings" className={cn(crumb, "text-ui-2")}>
        {widget}
      </button>
    </nav>
  );
}

/** The single-zone header: icon, editable name, size and place line, the ⋯ menu, panel crumbs. */
export function ZoneHeader({
  icon,
  name,
  placeholder,
  onName,
  meta,
  kind,
  details,
  visible,
  widget,
  onZoneCrumb,
  onWidgetCrumb,
  onToggleVisible,
  onDuplicate,
  onRemove,
  onHelp,
  onChangeWidget,
}: {
  icon: ReactNode;
  name: string;
  /** Shown while the name is empty (the widget's own name). */
  placeholder?: string;
  /** Rename; omitted when the zone has no name of its own (a blank zone). */
  onName?: (name: string) => void;
  /** The sub line: the widget type (a blank zone's or a panel item's). */
  meta: string;
  /** The sub line as the part's size and place (`3 × 5 · column 1, row 3`) in place of `meta`. */
  kind?: string;
  /** Shown on hover over the sub line (size, minimum, data points). */
  details?: string;
  visible: boolean;
  /** The selected panel widget's name (a breadcrumb under the header). */
  widget?: string;
  onZoneCrumb: () => void;
  onWidgetCrumb: () => void;
  onToggleVisible: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** The menu's Help: F1's article for this zone. */
  onHelp: () => void;
  /** The menu's Change widget…. */
  onChangeWidget?: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2.5">
        <HeaderIcon>{icon}</HeaderIcon>
        <div className="min-w-0 flex-1">
          {onName ? (
            <input
              value={name}
              placeholder={placeholder}
              aria-label="Widget name"
              spellCheck={false}
              onChange={(e) => onName(e.target.value)}
              className={cn(
                TITLE,
                "-ml-1 block h-5.25 w-full rounded-6 border border-transparent bg-transparent px-1 outline-none placeholder:text-ui-4 hover:border-ui-strong focus:border-ui-accent"
              )}
            />
          ) : (
            <div className={TITLE}>{name}</div>
          )}
          {kind ? (
            <div data-testid="inspector-kind" className="truncate text-caption text-ui-3" title={details}>
              {kind}
            </div>
          ) : (
            <div className={META} title={details}>
              {meta}
            </div>
          )}
        </div>
        <ZoneActions
          hidden={!visible}
          onToggleVisible={onToggleVisible}
          onDuplicate={onDuplicate}
          onRemove={onRemove}
          onHelp={onHelp}
          onChangeWidget={onChangeWidget}
          zoneKeys={widget === undefined}
        />
      </div>
      {widget !== undefined && (
        <Breadcrumb title={name || placeholder || ""} widget={widget} onZone={onZoneCrumb} onWidget={onWidgetCrumb} />
      )}
    </div>
  );
}

/** Several zones: the count, removable chips and the shared actions. */
export function MultiHeader({
  zones,
  onDeselect,
  onToggleVisible,
  onDuplicate,
  onRemove,
}: {
  zones: { id: string; name: string; visible: boolean }[];
  /** Drop one zone from the selection. */
  onDeselect: (id: string) => void;
  onToggleVisible: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2.5">
        <HeaderIcon>
          <BoxSelect />
        </HeaderIcon>
        <div className="min-w-0 flex-1">
          <div className={TITLE}>{zones.length} widgets selected</div>
          <div className={META}>Style changes apply to all of them</div>
        </div>
        <ZoneActions
          hidden={zones.every((z) => !z.visible)}
          stateIcon={false}
          onToggleVisible={onToggleVisible}
          onDuplicate={onDuplicate}
          onRemove={onRemove}
        />
      </div>
      <div className="flex flex-wrap gap-1">
        {zones.map((z) => (
          <button
            key={z.id}
            type="button"
            onClick={() => onDeselect(z.id)}
            aria-label={`Remove ${z.name} from the selection`}
            title="Remove from the selection"
            className="inline-flex h-6 max-w-full items-center gap-1 rounded-xl border border-ui-strong bg-ui-raised pl-2 pr-1 text-micro text-ui-2"
          >
            <span className="truncate">{z.name}</span>
            <X className="h-3.5 w-3.5 shrink-0 text-ui-4" />
          </button>
        ))}
      </div>
    </div>
  );
}

/** The zone's widget as an inline select-style button that opens the widget picker. */
export function WidgetPicker({ placement, onPickWidget }: { placement: Placement; onPickWidget: () => void }) {
  const blank = placement.module === BLANK_MODULE;
  return (
    <div className="space-y-2">
      <InlineRow label="Widget type" hint="Change keeps the general settings">
        <button
          type="button"
          onClick={onPickWidget}
          title="Pick a widget to fill this space"
          className={cn(SELECT, "flex min-w-0 items-center gap-1 text-left hover:border-ui-menu")}
        >
          <span className={cn("min-w-0 flex-1 truncate", blank && "text-ui-4")}>
            {blank ? "Blank — no widget" : placement.panel ? "Panel" : placementTitle(placement)}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ui-4" />
        </button>
      </InlineRow>
      {placement.panel && (
        <p className="text-micro leading-snug text-ui-hint">
          Edit the panel&apos;s widgets in Content; picking another widget replaces the panel.
        </p>
      )}
    </div>
  );
}

/** The settings search box; Esc clears it. In the tab row (`autoFocus`) it takes the cursor, and Esc on an empty box or leaving it empty (`onDone`) puts the icon back. */
export function SettingsSearch({ query, onQuery, placeholder = "Search all settings", autoFocus, onDone }: { query: string; onQuery: (query: string) => void; placeholder?: string; autoFocus?: boolean; onDone?: () => void }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-ui-4" />
      <input
        type="text"
        value={query}
        autoFocus={autoFocus}
        onChange={(e) => onQuery(e.target.value)}
        onBlur={() => query === "" && onDone?.()}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          if (query !== "") {
            e.stopPropagation();
            onQuery("");
          } else if (onDone) {
            e.stopPropagation();
            onDone();
          }
        }}
        placeholder={placeholder}
        aria-label="Search settings"
        className={cn(FIELD, "h-8 w-full rounded-8 pl-7.5 pr-7")}
      />
      {query !== "" && (
        <button
          type="button"
          onClick={() => onQuery("")}
          title="Clear search (Esc)"
          className="absolute right-2 top-1/2 -translate-y-1/2 text-ui-4 hover:text-ui-1"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
