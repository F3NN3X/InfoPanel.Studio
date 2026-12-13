import type { ReactNode } from "react";
import { FIELD_BOX } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { SCREEN_LAYOUTS, type Canvas } from "@/qa/engine";
import type { ListTally } from "./filters";

const SELECT = cn(FIELD_BOX, "h-7 cursor-pointer px-2 text-caption");

interface StageProps {
  canvas: Canvas;
  /** How many widgets are checked, with issues, flags and not checked yet: the progress line. */
  tally: ListTally;
  /** What is drawn, as a line beside the layout and page. */
  context: string;
  /** Screen: the layout and its pages. */
  screen?: { layout: string; onLayout: (layout: string) => void; page: number; pages: readonly string[]; onPage: (page: number) => void };
  /** A worn pack draws the page's ground (its stage), which shows through as on a kiosk. */
  bare: boolean;
  children: ReactNode;
}

/** The progress line: what Check all has covered, in mono, over a thin bar by status (clean, issues, flags; the rest not checked). */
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
      </span>
    </div>
  );
}

/** The stage card: the progress line, Screen's layout and page beside a line saying what is drawn, then the canvas on a screen's dark ground (a worn pack's own). The canvas tabs are the top bar's. */
export function Stage({ canvas, tally, context, screen, bare, children }: StageProps) {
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
        <span className="font-ui-mono text-micro text-ui-3">{context}</span>
      </div>
      <div data-qa2-canvas={canvas} className={cn("relative min-h-0 flex-1 overflow-auto p-6 text-zinc-100", !bare && "bg-zinc-950")}>
        {children}
      </div>
    </main>
  );
}
