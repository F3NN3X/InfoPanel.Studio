import { createContext, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { FIELD_BOX } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { SCREEN_LAYOUTS, type Canvas } from "@/qa/engine";
import { CanvasTools, type CanvasToolsProps } from "./CanvasTools";
import type { ListTally } from "./filters";
import { StatusShape } from "./StatusShape";
import { ZoomHandleContext, type ZoomHandle } from "./stage-control";
import { ToolLayer } from "./ToolLayer";

const SELECT = cn(FIELD_BOX, "h-7 cursor-pointer px-2 text-caption");

/** Where a canvas puts its zoom pill (bottom right of the stage): the element, once the stage has drawn it. */
export const ZoomSlot = createContext<HTMLElement | null>(null);

/** The faint dot grid on the stage well. */
const GRID = { backgroundImage: "radial-gradient(rgb(255 255 255 / 0.07) 1px, transparent 1px)", backgroundSize: "20px 20px" };

interface StageProps {
  canvas: Canvas;
  /** How many widgets are checked, with issues, flags and not checked yet: the progress line. */
  tally: ListTally;
  /** What is drawn, as a line beside the layout and page. */
  context: string;
  /** Sizes: the rule that picked the sizes and the Classic switch, in the header. */
  header?: ReactNode;
  /** Screen: the layout and its pages. */
  screen?: { layout: string; onLayout: (layout: string) => void; page: number; pages: readonly string[]; onPage: (page: number) => void };
  /** The Panel as the canvas header reads it (`1920×1080 · 12×6 → 156×176`: size, grid, one cell). */
  readout?: string;
  /** The Variant of the Look worn, as the chip names it; unset: the Look has none to choose. */
  variant?: string;
  /** The breadcrumb chip, top left: the widget, the canvas and the selected frame. */
  crumb: readonly string[];
  tools: CanvasToolsProps;
  /** A worn pack draws the page's ground (its stage), which shows through as on a kiosk. */
  bare: boolean;
  /** The Configure button, beside the cell readout in the header, and its popover over the canvas. */
  configure?: ReactNode;
  popover?: ReactNode;
  children: ReactNode;
}

/** The progress line: what Check all has covered, in mono, over a thin bar by status (clean, issues, flags, notes; the rest not checked). */
function Progress({ tally }: { tally: ListTally }) {
  const share = (n: number) => (tally.total ? `${(n / tally.total) * 100}%` : "0%");
  return (
    <div data-qa2-progress="" className="flex items-center gap-4 border-b border-ui-subtle px-4 py-2">
      <span className="font-ui-mono text-micro text-ui-2">
        <b className="font-medium text-ui-1">{tally.checked}</b> checked · <b className="font-medium text-ui-danger-text">{tally.error}</b> with issues · <b className="font-medium text-ui-1">{tally.unchecked}</b> not checked
      </span>
      <span aria-hidden className="ml-auto flex h-1.5 w-56 overflow-hidden rounded-full bg-ui-active">
        <i className="bg-ui-ok" style={{ width: share(tally.ok) }} />
        <i className="bg-ui-danger" style={{ width: share(tally.error) }} />
        <i className="bg-ui-warn" style={{ width: share(tally.warn) }} />
        <i data-qa2-progress-notes={tally.note} className="bg-ui-accent" style={{ width: share(Math.min(tally.note, Math.max(0, tally.total - tally.ok - tally.error - tally.warn))) }} />
      </span>
    </div>
  );
}

/** The severity legend, bottom left: the status shapes the list and the cards wear. */
function Legend() {
  return (
    <ul aria-label="Severity" data-qa2-legend="" className="absolute bottom-3 left-3 z-10 flex items-center gap-3 rounded-ui-lg border border-ui-strong bg-ui-chrome px-3 py-1.5 text-micro text-ui-2 shadow-ui-modal">
      {([["error", "issue"], ["warn", "flag"], ["note", "note"], ["unchecked", "not checked"]] as const).map(([status, name]) => (
        <li key={name} className="flex items-center gap-1.5">
          <StatusShape status={status} />
          {name}
        </li>
      ))}
    </ul>
  );
}

/**
 * The stage card: the progress line, a header (the Sizes rule and Classic switch; Screen's layout and page; a line saying what is drawn),
 * then the canvas on a screen's dark ground (a worn pack's own) with a dot grid, and over it the breadcrumb chip, the tool rail, the legend
 * and the zoom pill. The canvas tabs are the top bar's.
 */
export function Stage({ canvas, tally, context, readout, variant, header, screen, crumb, tools, bare, configure, popover, children }: StageProps) {
  const [zoom, setZoom] = useState<HTMLElement | null>(null);
  const handle = useRef<ZoomHandle | null>(null);
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-ui-subtle bg-ui-panel">
      <Progress tally={tally} />
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1 border-b border-ui-subtle px-4 py-1">
        {screen && (
          <span className="flex items-center gap-2">
            <select aria-label="Layout" className={SELECT} value={screen.layout} onChange={(e) => screen.onLayout(e.target.value)}>
              {SCREEN_LAYOUTS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <select aria-label="Page" className={SELECT} value={screen.page} disabled={!screen.pages.length} onChange={(e) => screen.onPage(Number(e.target.value))}>
              {screen.pages.map((name, i) => (
                <option key={i} value={i + 1}>{`${i + 1} · ${name}`}</option>
              ))}
            </select>
          </span>
        )}
        {header}
        {/* takes the room left and gives it up first (the context truncates), so Configure stays on the header's line */}
        <span className="ml-auto flex min-w-0 flex-1 basis-0 items-center justify-end gap-2 overflow-hidden">
          {variant && (
            <span data-qa2-variant-chip="" title="The Look's variant (top bar)" className="shrink-0 rounded-full border border-ui-subtle px-2 py-0.5 text-micro text-ui-2">
              Variant <b className="font-medium text-ui-1">{variant}</b>
            </span>
          )}
          {readout && (
            <span data-qa2-panel-readout="" title="The Panel: its size, its grid, and one cell" className="shrink-0 rounded-full border border-ui-subtle px-2 py-0.5 font-ui-mono text-micro text-ui-2">
              {readout}
            </span>
          )}
          <span data-qa2-context="" className="min-w-0 truncate font-ui-mono text-micro text-ui-3">{context}</span>
        </span>
        {configure}
      </div>
      <div className="relative min-h-0 flex-1">
        <div data-qa2-canvas={canvas} className={cn("absolute inset-0 overflow-auto pb-20 pl-16 pr-6 pt-14 text-zinc-100", !bare && "bg-zinc-950")} style={bare ? undefined : GRID}>
          <ZoomHandleContext.Provider value={handle}>
            <ZoomSlot.Provider value={zoom}>{children}</ZoomSlot.Provider>
          </ZoomHandleContext.Provider>
        </div>
        <nav aria-label="Where" data-qa2-crumb="" className="pointer-events-none absolute left-3 top-3 z-10 flex max-w-[calc(100%-2rem)] items-center gap-1.5 rounded-ui-lg border border-ui-strong bg-ui-chrome px-3 py-1.5 text-caption text-ui-2 shadow-ui-modal">
          {crumb.map((part, i) => (
            <span key={`${i}-${part}`} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && <ChevronRight aria-hidden className="h-3 w-3 shrink-0 text-ui-3" strokeWidth={1.5} />}
              <span className={cn("truncate", i === crumb.length - 1 ? "font-ui-mono font-medium text-ui-1" : "")}>{part}</span>
            </span>
          ))}
        </nav>
        {(tools.active === "hand" || tools.active === "zoom" || tools.active === "measure") && <ToolLayer key={tools.active} tool={tools.active} zoom={handle} />}
        <CanvasTools {...tools} />
        <Legend />
        <div ref={setZoom} className="absolute bottom-3 right-3 z-10" />
        {popover}
      </div>
    </main>
  );
}
