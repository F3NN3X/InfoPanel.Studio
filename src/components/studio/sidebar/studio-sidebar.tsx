import { lazy, Suspense, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Menu } from "@/components/ui/menu";
import { PopoverParts } from "@/components/ui/popover";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { Bell, Blocks, ChevronRight, CircleHelp, Images, Keyboard, LayoutGrid, Palette, PanelLeft, Pencil, Radio, ScanSearch, Search, Settings, Store, type LucideIcon } from "lucide-react";
import { CONTROL_MOTION, FOCUS_RING } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { StatusDot } from "@/components/ui/status-chip";
import type { DashboardConfig } from "@/lib/layout";
import { isTauri, openQa } from "@/lib/desktop";
import { cn } from "@/lib/utils";
import { StudioLogo } from "../studio-logo";
import type { NavTarget, RailItem } from "../studio-nav";
import { useStorageKey, useStoredFlag } from "../use-stored-flag";
import type { StatusServer } from "../status-bar";
import type { StudioStatus } from "../use-status-bar";
import { KEYS } from "../use-studio-shortcuts";
import { useDownMs } from "../use-data-api-grace";
import { attentionItems, LINK_CHIP, statusLines } from "./data-api-model";
import type { LiveSectionProps, StatusSection } from "./status-popover";

/** The status popover's content (Live and the Data API) comes with the first open. */
const StatusPopover = lazy(() => import("./status-popover"));

/**
 * Whether the user collapsed the sidebar to the rail, the same on every page: a local flag, no config key. Only a
 * choice made with the toggle is stored; until then Edit opens on the rail and every other page expanded. The name is from when Edit had a flag of its own (`studio.sidebar.editor`,
 * which opened on the rail); that one is no longer read, nor removed.
 */
export const SIDEBAR_KEY = "studio.sidebar.workspace";
/** Below this window width the sidebar stays a rail (Q6). */
const RAIL_MAX = 960;

const VIEWS: readonly { id: RailItem; label: string; icon: LucideIcon }[] = [
  { id: "theme", label: "Theme", icon: Palette },
  { id: "library", label: "Library", icon: Images },
  { id: "widgets", label: "Widgets", icon: Blocks },
  { id: "marketplace", label: "Marketplace", icon: Store },
  { id: "alerts", label: "Alerts & Island", icon: Bell },
  { id: "data", label: "Data sources", icon: Radio },
];

interface StudioSidebarProps {
  /** The highlighted view. */
  active: RailItem;
  onSelect: (item: RailItem) => void;
  /** The screen Edit opens on ("Edit <screen>", Q1). */
  screenName: string;
  /** Alerts firing now (the red badge). */
  alerts: number;
  windowWidth: number;
  status: StudioStatus;
  config: DashboardConfig;
  /** Write the Data API address (`config.dataApiUrl`, one undo step). */
  onAddress: (url: string) => void;
  onNavigate: (target: NavTarget) => void;
  /** The status popover opened at its Live section, or at its Data API section (the palette opens either). */
  liveOpen: boolean;
  onLiveOpenChange: (open: boolean) => void;
  dataApiOpen: boolean;
  onDataApiOpenChange: (open: boolean) => void;
  onHelp: () => void;
  onShortcuts: () => void;
  onPalette: () => void;
  /** What the status card's Live section controls. */
  live: LiveSectionProps;
}

/** A nav row: 36 px, an 18 px icon; a square of the same height on the rail. */
const rowClass = (rail: boolean, active?: boolean) =>
  cn(
    "relative flex h-9 shrink-0 items-center rounded-ui-md text-body",
    rail ? "w-9 justify-center self-center" : "w-full gap-2.5 px-3",
    FOCUS_RING,
    CONTROL_MOTION,
    "active:scale-100",
    active ? "bg-ui-raised text-ui-1" : "text-ui-3 hover:bg-ui-raised hover:text-ui-1",
  );

/** On the rail an item's name is a tooltip; the expanded sidebar has it in the row. */
function RailTip({ label, rail, children }: { label: string; rail: boolean; children: ReactElement<Record<string, unknown>> }) {
  return (
    // Always this tree, disabled off the rail: another element type would remount the trigger and drop its focus when `rail` flips.
    // Not hoverable: the popup sits over the view, and hovering it must not keep it open once the pointer leaves the rail.
    <Tooltip label={label} side="right" disabled={!rail}>
      {children}
    </Tooltip>
  );
}

interface NavRowProps {
  label: string;
  /** The row's visible text, when it differs from the name. */
  text?: ReactNode;
  icon: LucideIcon;
  rail: boolean;
  active?: boolean;
  /** A count beside the name; a red dot on the rail. */
  badge?: number;
  title?: string;
  onClick: () => void;
}

function NavRow({ label, text, icon: Icon, rail, active, badge = 0, title, onClick }: NavRowProps) {
  return (
    <RailTip label={label} rail={rail}>
      <button type="button" aria-label={badge > 0 ? `${label}, ${badge} active` : label} aria-current={active ? "page" : undefined} title={title} onClick={onClick} className={rowClass(rail, active)}>
        <Icon className="h-4.5 w-4.5 shrink-0" strokeWidth={1.5} aria-hidden />
        {!rail && <span className="min-w-0 flex-1 truncate text-left">{text ?? label}</span>}
        {badge > 0 && (rail ? <span aria-hidden className="absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full bg-ui-danger" /> : <span className="grid h-4.5 min-w-4.5 place-items-center rounded-full bg-ui-danger/12 px-1 text-micro text-ui-danger">{badge}</span>)}
      </button>
    </RailTip>
  );
}

/** Help and shortcuts (Q5): the article for this view, the shortcut sheet, the palette and Settings, each with its key. */
function HelpMenu({ rail, onHelp, onShortcuts, onPalette, onSettings }: { rail: boolean; onHelp: () => void; onShortcuts: () => void; onPalette: () => void; onSettings: () => void }) {
  const rows = [
    { label: "Help", hint: "F1", icon: CircleHelp, run: onHelp },
    { label: "Keyboard shortcuts", hint: KEYS.cheatsheet, icon: Keyboard, run: onShortcuts },
    { label: "Search or run a command", hint: KEYS.palette, icon: Search, run: onPalette },
    { label: "Settings", hint: KEYS.settings, icon: Settings, run: onSettings },
  ];
  return (
    <Menu.Root>
      <RailTip label="Help and shortcuts" rail={rail}>
        <Menu.Trigger aria-label="Help and shortcuts" className={cn(rowClass(rail), "data-popup-open:bg-ui-raised data-popup-open:text-ui-1")}>
          <CircleHelp className="h-4.5 w-4.5 shrink-0" strokeWidth={1.5} aria-hidden />
          {!rail && <span className="min-w-0 flex-1 truncate text-left">Help and shortcuts</span>}
        </Menu.Trigger>
      </RailTip>
      <Menu.Content side="right" align="end" sideOffset={25} className="w-64">
        {rows.map(({ label, hint, icon: Icon, run }) => (
          <Menu.Item key={label} onClick={run}>
            <span className="flex min-w-0 items-center gap-2">
              <Icon className="h-4 w-4 shrink-0 text-ui-hint" strokeWidth={1.5} aria-hidden />
              {label}
            </span>
            <span className="font-ui-mono text-micro text-ui-hint group-data-highlighted:text-ui-2">{hint}</span>
          </Menu.Item>
        ))}
      </Menu.Content>
    </Menu.Root>
  );
}

/** What needs the user: an update, a pending restart, a server that isn't running, edits the server hasn't got (Q3). */
function AttentionRows({ status, rail, onNavigate }: { status: StudioStatus; rail: boolean; onNavigate: (t: NavTarget) => void }) {
  return attentionItems(status, onNavigate).map((item) => (
    <RailTip key={item.id} label={item.label} rail={rail}>
      <button type="button" aria-label={item.label} title={rail ? undefined : item.tip} onClick={item.onClick} className={cn(rowClass(rail), "text-ui-warn hover:text-ui-warn")}>
        <StatusDot tone={item.tone === "bad" ? "danger" : "warn"} />
        {!rail && <span className="min-w-0 flex-1 truncate text-left text-caption">{item.label}</span>}
      </button>
    </RailTip>
  ));
}

/**
 * Whether the server serves Widget QA (`?qa`): a debug tool, served in debug mode only (ips-server's gate). The desktop app knows the
 * running server's mode, as Settings › Diagnostics reads it; a browser asks the server for the page.
 */
function useQaServed(server: StatusServer): boolean {
  const [served, setServed] = useState(false);
  const browser = server.kind === "browser";
  useEffect(() => {
    if (!browser) return;
    let live = true;
    void fetch("/?qa", { cache: "no-store" }).then(
      (r) => live && setServed(r.ok),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [browser]);
  return server.kind === "desktop" ? server.debug === true : served;
}

/** Whether the user has stored a collapse choice (a "1" or a "0"). */
const hasChoice = (raw: string | null) => raw === "1" || raw === "0";

/**
 * The status card and its popover: two lines (the displays live, the Data API) and a dot, the Data API's alone on the
 * rail. One popover holds both sections; a click on a line opens it at that line's section.
 */
function StatusCard({ rail, status, live, config, onAddress, onNavigate, liveOpen, onLiveOpenChange, dataApiOpen, onDataApiOpenChange }: Pick<StudioSidebarProps, "status" | "live" | "config" | "onAddress" | "onNavigate" | "liveOpen" | "onLiveOpenChange" | "dataApiOpen" | "onDataApiOpenChange"> & { rail: boolean }) {
  const { apiHealth, dataApi } = status;
  const lines = statusLines(live.kiosks.length, apiHealth.link, dataApi.latencyMs, useDownMs(apiHealth));
  const name = `${lines.live}. ${lines.api}`;
  // The line the click landed on; the trigger's own handler runs the open.
  const clicked = useRef<StatusSection>("live");
  const open = liveOpen || dataApiOpen;
  const section: StatusSection = dataApiOpen ? "data-api" : "live";
  const openAt = (at: StatusSection) => {
    onLiveOpenChange(at === "live");
    onDataApiOpenChange(at === "data-api");
  };
  const close = () => {
    onLiveOpenChange(false);
    onDataApiOpenChange(false);
  };
  return (
    <PopoverParts.Root open={open} onOpenChange={(next) => (next ? openAt(clicked.current) : close())}>
      <RailTip label={name} rail={rail}>
        <PopoverParts.Trigger
          aria-label={name}
          onClick={(e) => void (clicked.current = (e.target as Element).closest("[data-line]")?.getAttribute("data-line") === "data-api" ? "data-api" : "live")}
          className={cn(
            "flex shrink-0 items-center rounded-ui-lg border border-ui-subtle bg-ui-panel text-left hover:border-ui-strong data-popup-open:border-ui-strong",
            FOCUS_RING,
            CONTROL_MOTION,
            "active:scale-100",
            rail ? "h-11 w-9 justify-center self-center" : "w-full gap-2 px-3 py-2",
          )}
        >
          {rail ? (
            <StatusDot tone={LINK_CHIP[apiHealth.link].tone} />
          ) : (
            <>
              <span className="min-w-0 flex-1">
                <span data-line="live" className="flex items-center gap-2 text-body text-ui-1">
                  <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", live.kiosks.length > 0 ? "bg-ui-live" : "border border-ui-hint")} />
                  <span className="min-w-0 truncate">{lines.live}</span>
                </span>
                <span data-line="data-api" className={cn("mt-0.5 flex items-center gap-2 text-caption", apiHealth.link === "slow" ? "text-ui-warn" : "text-ui-3")}>
                  <StatusDot tone={LINK_CHIP[apiHealth.link].tone} />
                  <span className="min-w-0 truncate">{lines.api}</span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ui-hint" strokeWidth={1.5} aria-hidden />
            </>
          )}
        </PopoverParts.Trigger>
      </RailTip>
      <PopoverParts.Content
        side="right" align="end" sideOffset={25} collisionPadding={12}
        aria-label="Live and Data API"
        className="max-h-(--available-height) w-92 overflow-y-auto rounded-ui-lg bg-ui-panel p-4 text-body transition-opacity duration-(--ui-dur-menu) ease-ui data-ending-style:opacity-0 data-starting-style:opacity-0"
      >
        <Suspense fallback={<div className="h-105" />}>
          <StatusPopover
            section={section}
            live={live}
            status={status}
            config={config}
            onAddress={onAddress}
            onClose={close}
            onOpenData={() => {
              close();
              onNavigate({ view: "data" });
            }}
          />
        </Suspense>
      </PopoverParts.Content>
    </PopoverParts.Root>
  );
}

/**
 * The app sidebar on every page but a phone's (232 px, a 60 px rail when collapsed): the Frame mark, the views, then
 * Widget QA (its own window, in debug mode), Settings, Help and shortcuts, what needs attention and the status card (Live and the Data API). Collapse is the
 * user's choice, kept across every page; until it is made, Edit opens on the rail and the other pages open expanded. Below 960 px it stays a rail. A lazy chunk, so the studio's entry does not carry it.
 */
export default function StudioSidebar(props: StudioSidebarProps) {
  const { active, onSelect, screenName, alerts, windowWidth, status, onHelp, onShortcuts, onPalette, onNavigate, live } = props;
  const [stored, setStored] = useStoredFlag(SIDEBAR_KEY, false);
  const [chosen, setChosen] = useState(() => {
    try {
      return hasChoice(localStorage.getItem(SIDEBAR_KEY));
    } catch {
      return false;
    }
  });
  useStorageKey(SIDEBAR_KEY, (raw) => setChosen(hasChoice(raw)));
  const collapsed = chosen ? stored : active === "design";
  const narrow = windowWidth < RAIL_MAX;
  const rail = narrow || collapsed;
  const drag = isTauri();
  const qaServed = useQaServed(status.server);
  const toggle = () => {
    setStored(!collapsed);
    setChosen(true);
  };
  const collapseButton = !narrow && (
    <IconButton label={rail ? "Expand sidebar" : "Collapse sidebar"} size={30} aria-expanded={!rail} onClick={toggle} className={rail ? "self-center" : undefined}>
      <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
    </IconButton>
  );
  return (
    <TooltipProvider delay={300}>
      <aside aria-label="Studio sidebar" className={cn("flex min-h-0 shrink-0 flex-col gap-1 overflow-x-hidden overflow-y-auto border-r border-ui-subtle bg-ui-chrome p-3 font-ui", rail ? "w-15" : "w-58")}>
        {/* The sidebar runs the full height on every page and the title bar (the top bar, or the window strip) starts after it: its header row drags the window. */}
        <div data-tauri-drag-region={drag ? "" : undefined} className={cn("mb-3 flex h-8 shrink-0 items-center gap-2", rail ? "justify-center" : "pl-1")}>
          {narrow || !rail ? <StudioLogo className="pointer-events-none h-7 w-7 shrink-0" /> : null}
          {!rail && <span className={cn("min-w-0 flex-1 truncate text-body font-medium text-ui-1", drag && "pointer-events-none")}>InfoPanel Studio</span>}
          {collapseButton}
        </div>
        <nav aria-label="Studio views" className="flex shrink-0 flex-col gap-0.5">
          <NavRow label="Screens" icon={LayoutGrid} rail={rail} active={active === "screens"} onClick={() => onSelect("screens")} />
          <NavRow label={`Edit ${screenName}`} text="Edit" icon={Pencil} rail={rail} active={active === "design"} onClick={() => onSelect("design")} />
          {VIEWS.map((v) => (
            <NavRow key={v.id} label={v.label} icon={v.icon} rail={rail} active={active === v.id} badge={v.id === "alerts" ? alerts : 0} onClick={() => onSelect(v.id)} />
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-0.5">
          {qaServed && <NavRow label="Widget QA" icon={ScanSearch} rail={rail} title={rail ? undefined : "How every widget draws on a screen, and what overflows or is off-theme (opens a new window; debug mode)"} onClick={openQa} />}
          <NavRow label="Settings" icon={Settings} rail={rail} title={status.server.kind === "browser" ? "App settings live in the desktop app" : undefined} onClick={() => onSelect("settings")} />
          <HelpMenu rail={rail} onHelp={onHelp} onShortcuts={onShortcuts} onPalette={onPalette} onSettings={() => onSelect("settings")} />
          <AttentionRows status={status} rail={rail} onNavigate={onNavigate} />
          <div className="mt-2 flex flex-col">
            <StatusCard
              rail={rail}
              status={status}
              live={live}
              config={props.config}
              onAddress={props.onAddress}
              onNavigate={onNavigate}
              liveOpen={props.liveOpen}
              onLiveOpenChange={props.onLiveOpenChange}
              dataApiOpen={props.dataApiOpen}
              onDataApiOpenChange={props.onDataApiOpenChange}
            />
          </div>
        </div>
      </aside>
    </TooltipProvider>
  );
}
