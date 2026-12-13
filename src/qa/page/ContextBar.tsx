import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, Monitor, Send, SwatchBook } from "lucide-react";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Tabs } from "@/components/ui/tabs";
import { StudioLogo } from "@/components/studio/studio-logo";
import { SHAPE_CLASSES } from "@/lib/infopanel/templates/layout";
import { cn } from "@/lib/utils";
import { CLASSIC_LOOK } from "@/looks/ids";
import type { ResolvedVariant } from "@/looks/look";
import { CANVASES, cellPx, formatPanel, PANEL_PRESETS, parsePanel, QA_DATA, type Canvas, type Panel, type QaData } from "@/qa/engine";
import { CopyMenu } from "./CopyMenu";
import type { ListStatus } from "./filters";
import { StatusShape } from "./StatusShape";
import type { UserScreens } from "./user-screens";

/** A select drawn as a chip: the native control (its menu, keys, value and arrow) beside an icon. */
const CHIP = "relative inline-flex h-8 shrink-0 items-center rounded-ui-md border border-ui-strong bg-ui-raised text-ui-1 hover:border-ui-hover-edge focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ui-accent";
const SELECT = "h-full min-w-0 max-w-56 cursor-pointer bg-transparent pl-8 pr-2.5 text-caption outline-none";
const CHIP_ICON = "pointer-events-none absolute h-3.5 w-3.5 text-ui-3";
export const CANVAS_NAME: Readonly<Record<Canvas, string>> = { sizes: "Sizes", screen: "Screen", free: "Free", surfaces: "Surfaces" };
const DATA_NAME: Readonly<Record<QaData, string>> = { fixtures: "Fixtures", stress: "Stress", live: "Live" };
const DATA_TIP: Readonly<Record<QaData, string>> = { fixtures: "The snapshot and demo streams", stress: "The same pushed to long text and top values", live: "The server's own data" };

/** A Panel as the bar says it: `1920×550 · 12×12 → 156×42`. */
export function panelText(panel: Panel): string {
  const cell = cellPx(panel);
  return `${panel.width}×${panel.height} · ${panel.cols}×${panel.rows} → ${Math.round(cell.w)}×${Math.round(cell.h)}`;
}

/** The Panel picker's options: the user's screens, then the app's sizes by shape with their hints; a Panel from the URL that is neither stays listed. */
export function PanelOptions({ panel, screens }: { panel: Panel; screens?: UserScreens }) {
  const value = formatPanel(panel);
  const listed = [...(screens?.screens ?? []).map((s) => s.panel), ...PANEL_PRESETS.map((p) => p.panel)].some((p) => formatPanel(p) === value);
  return (
    <>
      {!listed && <option value={value}>{`Custom ${panel.width}×${panel.height}`}</option>}
      {!!screens?.screens.length && (
        <optgroup label="Your screens">
          {screens.screens.map((s) => (
            <option key={s.id} value={formatPanel(s.panel)}>{`${s.name} · ${s.panel.width}×${s.panel.height}`}</option>
          ))}
        </optgroup>
      )}
      {SHAPE_CLASSES.map((shape) => (
        <optgroup key={shape} label={shape[0].toUpperCase() + shape.slice(1)}>
          {PANEL_PRESETS.filter((p) => p.shape === shape).map((p) => (
            <option key={p.id} value={formatPanel(p.panel)}>{`${p.panel.width}×${p.panel.height}${p.hint ? ` · ${p.hint}` : ""}`}</option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** The Panel picker. */
function PanelPicker({ panel, screens, onPanel }: { panel: Panel; screens?: UserScreens; onPanel: (p: Panel) => void }) {
  const value = formatPanel(panel);
  return (
    <label className={CHIP} title={panelText(panel)}>
      <Monitor aria-hidden className={cn(CHIP_ICON, "left-2.5")} strokeWidth={1.5} />
      <select aria-label="Panel" data-qa2-panel={value} className={cn(SELECT, "max-w-80")} value={value} onChange={(e) => onPanel(parsePanel(e.target.value) ?? panel)}>
        <PanelOptions panel={panel} screens={screens} />
      </select>
    </label>
  );
}

interface ContextBarProps {
  /** The widget the page is on: its title, mark and place in the listed order; none: nothing is chosen. */
  widget?: { title: string; status: ListStatus; tip: string; at: number; of: number };
  /** Steps to the next (1) or previous (-1) listed widget, as j and k do. */
  onStep: (by: 1 | -1) => void;
  canvas: Canvas;
  onCanvas: (canvas: Canvas) => void;
  panel: Panel;
  screens?: UserScreens;
  onPanel: (panel: Panel) => void;
  look: string;
  variant: string;
  looks: readonly string[];
  variants: readonly ResolvedVariant[];
  /** What no Look means here: "None" on a widget's frames, "Own" on a screen (its applied theme). */
  noLook: string;
  onLook: (look: string, variant: string) => void;
  /** The Look asked for, when it is not there (`QaTheme.missing`); "": none. */
  lookMissing: string;
  data: QaData;
  onData: (data: QaData) => void;
  /** The Check all job: its progress while it runs; null: not running. */
  job: { done: number; total: number } | null;
  /** The Panel is read and the Look loaded: until then Check all waits. */
  ready: boolean;
  /** How many widgets a search lists, which Check all checks; unset: no search, every widget. */
  listed?: number;
  onCheckAll: () => void;
  /** Everything the page holds now (`__qa2.findings()`). */
  total: number;
  onCopy: () => Promise<boolean>;
  /** Copies everything the page holds (Check all's results and the notes), by widget. */
  onCopyAll: () => Promise<boolean>;
  /** The Copy menu starts open (a design scene). */
  copyOpen?: boolean;
  /** Opens Send to agent. */
  onSend: () => void;
  /** The page's ⋯ menu (`NotesMenu`); none where the screen has its own. */
  menu?: ReactNode;
  /** A rail screen's title and one line, shown where the canvas steps are; unset: the canvas steps. */
  title?: { name: string; about: string };
}

/** The top bar: the app mark, the widget switcher, the Panel and Look every canvas draws with, the canvas steps, the data, Copy, Send to agent, Check all and the page's menu. */
export function ContextBar(p: ContextBarProps) {
  const pct = p.job?.total ? Math.round((p.job.done / p.job.total) * 100) : 0;
  return (
    <header className="flex h-14 min-w-0 shrink-0 items-center gap-2.5 border-b border-ui-subtle bg-ui-chrome px-4">
      <div className="flex shrink-0 items-center gap-2.5">
        <StudioLogo className="h-6 w-6" />
        <h1 className="text-body font-medium text-ui-1 max-2xl:sr-only">Widget QA</h1>
      </div>
      <div data-qa2-switcher="" className="flex shrink-0 items-center gap-0.5 rounded-ui-md border border-ui-strong bg-ui-raised pr-2.5 text-caption">
        <button type="button" aria-label="Previous widget" title="Previous widget (k)" disabled={!p.widget} onClick={() => p.onStep(-1)} className={cn("inline-flex h-7 w-7 items-center justify-center rounded-ui-sm text-ui-3 hover:text-ui-1 disabled:opacity-40", FOCUS_RING)}>
          <ChevronLeft aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        </button>
        {p.widget && <StatusShape status={p.widget.status} label={p.widget.tip} className="mx-1" />}
        <span className="max-w-36 truncate font-medium">{p.widget?.title ?? "No widget"}</span>
        <button type="button" aria-label="Next widget" title="Next widget (j)" disabled={!p.widget} onClick={() => p.onStep(1)} className={cn("inline-flex h-7 w-7 items-center justify-center rounded-ui-sm text-ui-3 hover:text-ui-1 disabled:opacity-40", FOCUS_RING)}>
          <ChevronRight aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        </button>
        {p.widget && <span className="ml-0.5 font-ui-mono text-micro text-ui-3">{`${p.widget.at}/${p.widget.of}`}</span>}
      </div>
      <PanelPicker panel={p.panel} screens={p.screens} onPanel={p.onPanel} />
      <label className={CHIP}>
        <SwatchBook aria-hidden className={cn(CHIP_ICON, "left-2.5")} strokeWidth={1.5} />
        <select aria-label="Look" className={SELECT} value={p.look} onChange={(e) => p.onLook(e.target.value, "")}>
          <option value="">{p.noLook}</option>
          {p.looks.map((id) => (
            <option key={id} value={id}>
              {id === CLASSIC_LOOK ? "Classic" : id}
            </option>
          ))}
        </select>
        </label>
      {p.variants.length > 0 && (
        <label className={CHIP}>
          <select aria-label="Variant" className={cn(SELECT, "pl-3")} value={p.variant} onChange={(e) => p.onLook(p.look, e.target.value)}>
            <option value="">The Look's own</option>
            {p.variants.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
            </label>
      )}
      {p.lookMissing && (
        <span data-qa2-look-missing={p.lookMissing} className="truncate text-micro text-ui-warn-text">
          Look not found: {p.lookMissing}, drawn as Classic
        </span>
      )}
      <div className="flex min-w-0 flex-1 justify-center">
        {p.title ? (
          <div data-qa2-view-title="" className="flex min-w-0 flex-col items-center leading-tight">
            <b className="text-body font-medium text-ui-1">{p.title.name}</b>
            <span className="max-w-full truncate text-micro text-ui-3">{p.title.about}</span>
          </div>
        ) : (
        <Tabs
          label="Canvas"
          tabs={CANVASES.map((c, i) => ({ value: c, label: <><span aria-hidden className="font-ui-mono text-micro text-ui-hint">{i + 1}</span>{CANVAS_NAME[c]}</>, title: `${CANVAS_NAME[c]} (${i + 1})` }))}
          value={p.canvas}
          onChange={p.onCanvas}
          className="gap-0.5 rounded-ui-md border border-ui-strong bg-ui-raised p-0.5"
          tabClassName="mb-0 h-6.5 rounded-ui-sm px-2.5 text-caption aria-selected:bg-ui-active"
        />
        )}
      </div>
      <Segmented label="Data" options={QA_DATA.map((d) => ({ value: d, label: DATA_NAME[d], title: DATA_TIP[d] }))} value={p.data} onChange={p.onData} />
      <div className="flex shrink-0 items-center gap-1.5">
        <CopyMenu onCopyWidget={p.onCopy} onCopyAll={p.onCopyAll} hasAll={p.total > 0} openOnStart={p.copyOpen} />
        <Button icon={<Send strokeWidth={1.5} />} data-qa2-send-open="" title="Send what this page shows to the agent, with a message (Shift+C)" onClick={p.onSend}>
          Send to agent
        </Button>
        <Button
          variant="primary"
          disabled={!p.ready && !p.job}
          data-qa2-check-all={p.job ? "running" : "idle"}
          data-qa2-total={p.total}
          title={p.job ? "Cancel the check (c)" : p.canvas === "surfaces" ? "Check the app's surfaces, in the background (c)" : p.listed === undefined ? "Check every widget at its sizes, in the background (c)" : `Check the ${p.listed} widgets the search lists at their sizes, in the background (c)`}
          className="hover:bg-ui-strong-text"
          onClick={p.onCheckAll}
        >
          {p.job ? (
            <>
              Cancel
              <span aria-hidden className="inline-block h-1 w-14 overflow-hidden rounded-full bg-ui-inverse-fg/25">
                <span className="block h-full bg-ui-ok" style={{ width: `${pct}%` }} />
              </span>
              <span className="font-ui-mono text-micro">{pct}%</span>
            </>
          ) : p.canvas === "surfaces" ? (
            "Check surfaces"
          ) : p.listed === undefined ? (
            "Check all"
          ) : (
            `Check ${p.listed} listed`
          )}
        </Button>
        {p.menu}
      </div>
    </header>
  );
}
