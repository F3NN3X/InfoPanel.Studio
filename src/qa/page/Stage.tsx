import type { ReactNode } from "react";
import { FIELD_BOX } from "@/components/ui/field";
import { Tabs } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { CANVASES, SCREEN_LAYOUTS, type Canvas } from "@/qa/engine";

const CANVAS_NAME: Readonly<Record<Canvas, string>> = { sizes: "Sizes", screen: "Screen", free: "Free", surfaces: "Surfaces" };
const SELECT = cn(FIELD_BOX, "h-7 cursor-pointer px-2 text-caption");

interface StageProps {
  canvas: Canvas;
  onCanvas: (canvas: Canvas) => void;
  /** What is drawn, as a line beside the tabs. */
  context: string;
  /** Screen: the layout and its pages. */
  screen?: { layout: string; onLayout: (layout: string) => void; page: number; pages: readonly string[]; onPage: (page: number) => void };
  /** A worn pack draws the page's ground (its stage), which shows through as on a kiosk. */
  bare: boolean;
  children: ReactNode;
}

/** The stage: the canvas tabs (1/2/3/4), a line saying what is drawn, Screen's layout and page, then the canvas on a screen's dark ground (a worn pack's own). */
export function Stage({ canvas, onCanvas, context, screen, bare, children }: StageProps) {
  return (
    <main className="flex min-h-0 min-w-0 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-ui-subtle bg-ui-chrome px-4">
        <Tabs label="Canvas" tabs={CANVASES.map((c, i) => ({ value: c, label: `${CANVAS_NAME[c]}`, title: `${CANVAS_NAME[c]} (${i + 1})` }))} value={canvas} onChange={onCanvas} className="border-b-0" />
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
        <span className="font-ui-mono text-micro text-ui-3">{context}</span>
      </div>
      <div data-qa2-canvas={canvas} className={cn("relative min-h-0 flex-1 overflow-auto p-6 text-zinc-100", !bare && "bg-zinc-950")}>
        {children}
      </div>
    </main>
  );
}
