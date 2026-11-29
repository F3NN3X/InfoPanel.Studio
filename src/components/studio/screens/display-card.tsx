import { Crosshair, Hand, Maximize, Moon, PanelTop, Pause, Play, RefreshCw, ScanEye, Settings2, Sun, Monitor, Trash2, X } from "lucide-react";
import { DISPLAY_FOLLOW, postControl, type ControlState } from "@/lib/control";
import { openSettings } from "@/lib/desktop";
import type { MonitorProfile } from "@/lib/layout";
import { leaveTouchIntent, type TouchIntent } from "@/lib/touch/intent";
import { panelState, type PanelState } from "@/lib/touch/panels";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";
import { liveActions } from "../live-model";
import { selectedLabel } from "../selected-label";
import { CardMenu, type CardAction } from "./card-actions";
import { connectionText, displayAddress, displayDetail, displayTitle, offersTouch, pinnedScreen, rotationButton, touchText, type DisplayEntry } from "./display-model";
import { aspectOf, Badge } from "./profile-card";
import { ScreenThumb } from "./screen-thumb";
import type { TouchPanels } from "./use-touch-panels";

/** The two selects of a row's switcher share one bordered box: `Perf heavy / Main`. */
const SELECT = cn("h-8 min-w-0 cursor-pointer bg-transparent px-2 text-body text-ui-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ui-accent");

/** A dim level the row's menu switches to; the Live popover's slider takes any step. */
const DIM_LEVEL = 0.5;

/** The touch part of the row's line keeps its state's tone (a panel that needs a driver or is gone stands out). */
const TOUCH_TONE: Record<PanelState, string> = {
  off: "text-ui-3",
  "needs-driver": "text-ui-warn",
  "not-paired": "text-ui-warn",
  "not-connected": "text-ui-danger",
  ready: "text-ui-ok",
};

/** The preview well's height (px): a screen's own shape, as wide as fits. */
const PREVIEW_HEIGHT = 44;

interface DisplayCardProps {
  entry: DisplayEntry;
  profiles: readonly MonitorProfile[];
  control: ControlState | null;
  touch: TouchPanels;
  now: number;
  /** Lit for a moment after a screen's "On 1 display" led here. */
  highlighted?: boolean;
  /** Open the screen's settings on its Rotation group. */
  onRotationSettings: (screenId: string) => void;
  /** Show the kiosk in this window. */
  onOpenKioskView: () => void;
}

/** Where a display's touch panel stands. The guided setup is in the desktop app's Settings › Touch, so a browser studio is "off". */
function touchStateOf(entry: DisplayEntry, touch: TouchPanels): PanelState {
  if (!touch.desktop) return "off";
  const { panel } = entry;
  const index = panel ? (touch.view?.effective.panels.findIndex((p) => p.id === panel.id) ?? -1) : -1;
  const status = panel ? touch.view?.panels.find((p) => !p.is_virtual && p.id === panel.id)?.status : undefined;
  return panelState({ enabled: touch.view?.enabled ?? false, entry: index >= 0 ? panel : undefined, status, screens: touch.screens });
}

/** Opens Settings › Touch on a step for this display's panel: every touch change is made there. */
function touchStep(intent: TouchIntent) {
  leaveTouchIntent(intent);
  void openSettings(`touch/${intent.action}`);
}

/**
 * One display (Q9), online or not, as a compact row: a preview of the screen it shows, its name with a Live badge, a
 * line for its touch panel, connection and page cycling, what it shows (screen and page) and a menu with the display's
 * own actions. The page and the cycling belong to the screen, so they act on every display showing it; the screen can
 * be chosen here only for a named display, which is the one the server lets the studio assign.
 */
export function DisplayCard({ entry, profiles, control, touch, now, highlighted, onRotationSettings, onOpenKioskView }: DisplayCardProps) {
  const toast = useToast();
  const { kiosk, display, screen, online, panel } = entry;
  const title = displayTitle(entry);
  const state = screen ? control?.profiles[screen.id] : undefined;
  const rotation = screen ? rotationButton(screen, state) : undefined;
  const dimmed = (state?.dim ?? 0) > 0;
  const island = state?.island ?? screen?.island?.enabled === true;
  const page = screen ? (screen.pages.find((p) => p.id === (kiosk?.page ?? state?.page))?.id ?? screen.pages[0]?.id) : undefined;
  const previewPage = screen?.pages.find((p) => p.id === page);
  const pinnedTo = pinnedScreen(display, profiles);
  const touchState = offersTouch(entry) ? touchStateOf(entry, touch) : undefined;
  const address = displayAddress(entry);
  const tip = address && `Kiosk at ${address}`;

  const touchActions: CardAction[] =
    touchState === undefined
      ? []
      : touchState === "ready" && panel
        ? [
            { id: "identify", label: "Identify", icon: ScanEye, run: () => touchStep({ action: "identify", panel: panel.id }), startsGroup: true },
            { id: "calibrate", label: "Calibrate…", icon: Crosshair, run: () => touchStep({ action: "calibrate", panel: panel.id }) },
          ]
        : [
            {
              id: "setup-touch",
              label: "Set up touch",
              icon: Hand,
              startsGroup: true,
              run: () =>
                touch.desktop
                  ? touchStep(panel ? { action: "setup", panel: panel.id } : { action: "setup", display: display?.name })
                  : toast("Touch panels need the InfoPanel Studio desktop app: it reads the touchscreen over USB. Set up touch from the Studio window of the desktop app."),
            },
          ];
  const live = screen && online;
  const actions: CardAction[] = [
    ...(live && rotation
      ? [
          {
            id: "cycling",
            label: rotation.action,
            icon: rotation.running ? Pause : Play,
            title: rotation.title,
            disabled: !rotation.toggles || control === null,
            run: () => void liveActions.setRotation(screen.id, !rotation.running, screen.rotate?.enabled === true),
          },
          { id: "rotation", label: `${screen.name} rotation settings…`, icon: Settings2, run: () => onRotationSettings(screen.id) },
        ]
      : []),
    ...touchActions,
    ...(live
      ? [
          { id: "dim", label: dimmed ? `Stop dimming ${screen.name}` : `Dim ${screen.name}`, icon: dimmed ? Sun : Moon, run: () => void liveActions.setDim(screen.id, dimmed ? 0 : DIM_LEVEL), startsGroup: true },
          {
            id: "island",
            label: island ? `Hide Dynamic Island on ${screen.name}` : `Show Dynamic Island on ${screen.name}`,
            icon: PanelTop,
            run: () => void liveActions.setIsland(screen.id, !island, screen.island?.enabled === true),
          },
          { id: "reload-screen", label: `Reload displays showing ${screen.name}`, icon: RefreshCw, run: () => void postControl("kiosk", { action: "reload", profile: screen.id }), startsGroup: true },
        ]
      : []),
    ...(online ? [{ id: "reload-all", label: "Reload all kiosks", icon: RefreshCw, run: () => void liveActions.reload(), startsGroup: !live }] : []),
    { id: "open-kiosk", label: "Open kiosk view", icon: Maximize, run: onOpenKioskView, title: "Show the kiosk in this window", startsGroup: true },
    ...(touchState === "ready" && panel ? [{ id: "remove", label: "Remove…", icon: Trash2, run: () => touchStep({ action: "remove", panel: panel.id }), danger: true, title: "Remove this touch panel" }] : []),
    ...(display ? [{ id: "forget", label: "Forget display", icon: X, run: () => void postControl("display", { action: "forget", display: display.name }), danger: true }] : []),
  ];

  const touchLine = touchState && touchText(touchState);
  const detail = displayDetail({ touch: touchLine, connection: connectionText(entry, now), cycling: live ? rotation?.status : undefined });
  const shape = screen ? aspectOf(screen.width, screen.height) : 1;
  return (
    <li
      data-display={entry.key}
      className={cn(
        "flex min-w-0 gap-3 rounded-ui-lg border bg-ui-panel p-2 transition-colors duration-(--ui-dur-fast)",
        highlighted ? "border-ui-accent" : "border-ui-default",
      )}
    >
      <div className={cn("grid h-13 w-23 shrink-0 place-items-center self-start rounded-ui-sm bg-ui-chrome", !online && "opacity-60")}>
        {screen ? (
          <div
            title={`${screen.name}, page ${previewPage?.name ?? ""}`}
            className="overflow-hidden rounded-4 border border-ui-strong bg-s-well"
            style={{ aspectRatio: shape, width: `min(100%, ${Math.round(PREVIEW_HEIGHT * shape)}px)` }}
          >
            <ScreenThumb profile={screen} pageId={page} still />
          </div>
        ) : (
          <Monitor className="h-6 w-6 text-ui-hint" strokeWidth={1.5} aria-hidden />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5" title={tip}>
          {panel ? <Hand className="h-4 w-4 shrink-0 text-ui-hint" strokeWidth={1.5} aria-hidden /> : <Monitor className="h-4 w-4 shrink-0 text-ui-hint" strokeWidth={1.5} aria-hidden />}
          <span className="min-w-0 truncate text-body font-medium text-ui-1">{title}</span>
          <Badge tone={online ? "live" : "plain"}>{online ? "Live" : "Offline"}</Badge>
          <span className="ml-auto">
            <CardMenu actions={actions} label={`Display actions, ${title}`} />
          </span>
        </div>
        <div className="truncate text-caption text-ui-3" title={tip}>
          {touchState && touchLine && detail.startsWith(touchLine) ? (
            <>
              <span data-touch-state={touchState} className={TOUCH_TONE[touchState]}>
                {touchLine}
              </span>
              {detail.slice(touchLine.length)}
            </>
          ) : (
            detail
          )}
        </div>
        <Shows entry={entry} title={title} profiles={profiles} page={page} />
        {pinnedTo && (
          <p className="m-0 text-micro text-ui-3" title={`This display's link pins it to ${pinnedTo.name}; the choice applies once the link no longer pins.`}>
            Pinned by its link to {pinnedTo.name}
          </p>
        )}
      </div>
    </li>
  );
}

/** "Shows: [screen ▾] / [page ▾]": the screen for a named display, the page of the screen for a live one. */
function Shows({ entry, title, profiles, page }: { entry: DisplayEntry; title: string; profiles: readonly MonitorProfile[]; page: string | undefined }) {
  const { display, screen, online } = entry;
  if (!display && !screen) return <p className="m-0 text-caption text-ui-3">This kiosk shows a screen that no longer exists</p>;
  return (
    <div className="flex items-center gap-2">
      <span className="shrink-0 text-caption text-ui-3">Shows</span>
      <div className="flex min-w-0 flex-1 items-center rounded-ui-md border border-ui-control bg-ui-chrome">
        {display ? (
          <select
            aria-label={`Screen for ${title}`}
            value={display.screen}
            onChange={(e) => void postControl("display", { action: "assign", display: display.name, screen: e.target.value })}
            title={selectedLabel([{ value: DISPLAY_FOLLOW, label: "Follow default" }, ...profiles.map((p) => ({ value: p.id, label: p.name }))], display.screen)}
            className={cn(SELECT, "max-w-[55%] flex-1")}
          >
            <option value={DISPLAY_FOLLOW}>Follow default</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <span title="This kiosk's link pins its screen. Open the link with a display name to switch screens from here." className="max-w-[55%] flex-1 truncate px-2 text-body text-ui-1">
            {screen?.name}
          </span>
        )}
        {screen && online && (
          <>
            <span aria-hidden className="text-ui-hint">
              /
            </span>
            <select aria-label={`Page of ${screen.name}`} value={page ?? ""} onChange={(e) => void liveActions.showPage(screen.id, e.target.value)} title={selectedLabel(screen.pages.map((p) => ({ value: p.id, label: p.name })), page ?? "")} className={cn(SELECT, "flex-1 text-ui-2")}>
              {screen.pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </>
        )}
      </div>
    </div>
  );
}
